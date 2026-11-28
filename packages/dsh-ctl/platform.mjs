#!/usr/bin/env node
// @dreamariner/dsh-ctl :: platform.mjs — 平台差异的唯一收口处
//
// 0.6.0 之前，这些差异散在 cli.mjs 里，而且全部是 macOS 的假设：`/Applications` 默认
// 路径、PlistBuddy 读版本、`ps -eo` 列进程、`SIGKILL` 杀进程。Windows 上于是出现
// 「status / start / stop / restart 全线不可用」，而报错指向的是别的现象。
//
// 这里把四件事按平台收口，别处不再写 process.platform 分支：
//   · 应用默认路径：macOS = /Applications/DeepSeek Harness.app
//                    Windows = %LOCALAPPDATA%\Programs\DeepSeek Harness\DeepSeek Harness.exe
//                    Linux = 无桌面发行版（返回 undefined，由调用方显式报错）
//   · 版本来源：macOS = PlistBuddy 读 CFBundleShortVersionString
//               Windows = 读 <app>\resources\app.asar 里的 package.json
//   · 进程表：POSIX = `ps -eo pid=,ppid=,command=`
//             Windows = `Get-CimInstance Win32_Process`（JSON）
//   · 杀进程树：POSIX = SIGKILL（单一进程）
//               Windows = `taskkill /PID <pid> /T /F`（没有进程组，只能按树杀）
//
// ⚠ 为什么 Windows 版本要自己解析 asar：`resources\app.asar` 是归档，Node 读不进去；
// 装 @electron/asar 只为一个字段不值。asar 头部是「目录 JSON」，文件体在数据段，
// 这里只按偏移取 package.json 这一个条目（格式见下方 readAsarPackageVersion）。
import { spawnSync } from 'node:child_process'
import { closeSync, existsSync, openSync, readSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { homedir } from 'node:os'

export const isWindows = process.platform === 'win32'
export const isMac = process.platform === 'darwin'

/** 官方打包版默认路径（DSH_DESKTOP_APP 覆盖）。Linux 没有 DSH Desktop → undefined。 */
export function desktopApp({ env = process.env, platform = process.platform } = {}) {
  if (env.DSH_DESKTOP_APP) return env.DSH_DESKTOP_APP
  if (platform === 'darwin') return '/Applications/DeepSeek Harness.app'
  if (platform === 'win32') {
    const localAppData = env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local')
    return join(localAppData, 'Programs', 'DeepSeek Harness', 'DeepSeek Harness.exe')
  }
  return undefined
}

/** 应用根目录：macOS = .app 包；Windows = exe 所在目录（传入目录也接受）。 */
function appRoot(app, platform) {
  if (platform === 'win32') {
    try { return statSync(app).isDirectory() ? app : dirname(app) } catch { return dirname(app) }
  }
  return app
}

/**
 * 官方打包版版本号；读不到返回 undefined（由调用方给出带指引的失败）。
 * @param app 打包版路径（macOS .app / Windows exe）
 */
export function appVersion(app, { platform = process.platform, run = spawnSync } = {}) {
  if (typeof app !== 'string' || app === '') return undefined
  if (platform === 'darwin') {
    const r = run('/usr/libexec/PlistBuddy', ['-c', 'Print :CFBundleShortVersionString', join(app, 'Contents', 'Info.plist')], { encoding: 'utf8' })
    const version = (r.stdout ?? '').trim()
    return r.status === 0 && version !== '' ? version : undefined
  }
  if (platform === 'win32') {
    const asar = join(appRoot(app, platform), 'resources', 'app.asar')
    return readAsarPackageVersion(asar)?.version
  }
  return undefined
}

/**
 * 从 asar 归档里取 package.json（不依赖 @electron/asar）。
 *
 * 头部布局（Electron asar，小端 uint32）：
 *   [0]  = 4（pickle 尺寸字段本身的长度）
 *   [4]  = size，归档头部 pickle 的总长，数据段起点 = 8 + size
 *   [8]  = size - 4
 *   [12] = 头部 JSON 的字节长度
 *   [16] = 头部 JSON 起点（目录树：文件 → { offset, size }）
 * 文件体在「数据段起点 + offset」处。只读这一个条目，不扫全档。
 *
 * @returns {{ version?: string, name?: string } | undefined}
 */
export function readAsarPackageVersion(asarPath) {
  if (!existsSync(asarPath)) return undefined
  let fd
  try { fd = openSync(asarPath, 'r') } catch { return undefined }
  try {
    const head = Buffer.alloc(16)
    if (readSync(fd, head, 0, 16, 0) !== 16) return undefined
    if (head.readUInt32LE(0) !== 4) return undefined
    const headerSize = head.readUInt32LE(4)
    const headerLength = head.readUInt32LE(12)
    if (headerLength <= 0 || headerLength > 64 * 1024 * 1024) return undefined
    const headerBytes = Buffer.alloc(headerLength)
    if (readSync(fd, headerBytes, 0, headerLength, 16) !== headerLength) return undefined
    const header = JSON.parse(headerBytes.toString('utf8'))
    const entry = header?.files?.['package.json']
    // asar 头部的 offset / size 可能是字符串（@electron/asar 的历史写法），统一 Number 化
    const size = Number(entry?.size)
    const offset = Number(entry?.offset)
    if (!Number.isFinite(size) || size <= 0 || !Number.isFinite(offset)) return undefined
    const body = Buffer.alloc(size)
    const dataOffset = 8 + headerSize + offset
    if (readSync(fd, body, 0, size, dataOffset) !== size) return undefined
    return JSON.parse(body.toString('utf8'))
  } catch { return undefined } finally {
    try { closeSync(fd) } catch { /* noop */ }
  }
}

/**
 * 启动命令：macOS 是 .app 内的可执行文件，Windows 是 exe 本身。
 * 两边都带 `--inspect`（Electron 主进程级开关），stop / status 全靠它。
 * @returns {{ cmd: string, args: string[], cwd: string } | undefined} Linux 无桌面版 → undefined
 */
export function launchCommand(app, port, { platform = process.platform } = {}) {
  if (typeof app !== 'string' || app === '') return undefined
  const inspect = `--inspect=127.0.0.1:${port}`
  if (platform === 'darwin') {
    const bin = join(app, 'Contents', 'MacOS', app.split('/').pop().replace(/\.app$/, ''))
    return { cmd: bin, args: [inspect], cwd: homedir() }
  }
  if (platform === 'win32') return { cmd: app, args: [inspect], cwd: homedir() }
  return undefined
}

/** 可执行文件扩展名（bin 解析用）。Windows 的 `node_modules/.bin` 里同一个工具通常有三份：
 *  无扩展名的 sh 脚本、`.cmd`、`.ps1`；只有 `.exe` / `.cmd` 能被直接启动，按此优先级挑。
 *  POSIX 只有无扩展名一种。 */
export function executableExtensions(platform = process.platform) {
  return platform === 'win32' ? ['.exe', '.cmd', '.bat', ''] : ['']
}

/** POSIX `ps -eo pid=,ppid=,command=` 输出 → 进程行。 */
export function parsePosixProcessTable(text) {
  return String(text ?? '').split('\n').map((line) => {
    const m = line.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/)
    return m ? { pid: Number(m[1]), ppid: Number(m[2]), cmd: m[3] } : undefined
  }).filter(Boolean)
}

/** Windows `Get-CimInstance ... | ConvertTo-Json -Compress` 输出 → 进程行（单条时是对象）。 */
export function parseWindowsProcessTable(text) {
  const raw = String(text ?? '').trim()
  if (raw === '') return []
  let parsed
  try { parsed = JSON.parse(raw) } catch { return [] }
  const rows = Array.isArray(parsed) ? parsed : [parsed]
  return rows
    .filter((r) => r && typeof r.ProcessId === 'number')
    .map((r) => ({ pid: r.ProcessId, ppid: typeof r.ParentProcessId === 'number' ? r.ParentProcessId : 0, cmd: r.CommandLine ?? '' }))
}

/**
 * 全量进程表（pid / ppid / 命令行）。Windows 走 PowerShell，命令内容固定，
 * 不拼任何用户输入。输出强制 UTF-8：Windows PowerShell 5.1 默认按控制台代码页
 * 输出，中文用户名或路径会变乱码，命令行匹配随之失配。
 */
export function listProcesses({ platform = process.platform, run = spawnSync } = {}) {
  if (platform === 'win32') {
    const script = '[Console]::OutputEncoding=[System.Text.UTF8Encoding]::new($false);'
      + ' Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,CommandLine | ConvertTo-Json -Compress'
    const r = run('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script], {
      encoding: 'utf8', windowsHide: true, maxBuffer: 32 * 1024 * 1024,
    })
    return parseWindowsProcessTable(r.stdout ?? '')
  }
  const r = run('ps', ['-eo', 'pid=,ppid=,command='], { encoding: 'utf8' })
  return parsePosixProcessTable(r.stdout ?? '')
}

/**
 * 杀掉给定进程（Windows 按其进程树杀）。
 * Windows 没有进程组，`process.kill` 只终止直接子进程，`.cmd` 后面的 node 会成孤儿，
 * 所以这里固定用 taskkill /T /F。
 */
export function killTree(pids, { platform = process.platform, run = spawnSync } = {}) {
  for (const pid of pids) {
    if (!Number.isInteger(pid) || pid <= 0) continue
    if (platform === 'win32') {
      run('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
    } else {
      try { process.kill(pid, 'SIGKILL') } catch { /* 已经退出 */ }
    }
  }
}
