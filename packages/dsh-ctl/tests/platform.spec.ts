/**
 * platform.mjs 护栏测试：平台差异（应用路径 / 版本来源 / 进程表 / 杀进程树）必须是
 * 纯函数可测的，否则「跨平台」只能靠真机手工验，回归一次就漏一次。
 *
 * 口径：全部注入 platform / env / run，不依赖当前机器的真实平台，也不碰真实 DSH 安装。
 * 唯一的真实读取是 macOS 的 PlistBuddy 分支之外的 asar 解析，用临时文件造一个最小归档。
 */
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import {
  appVersion,
  desktopApp,
  executableExtensions,
  killTree,
  launchCommand,
  parsePosixProcessTable,
  parseWindowsProcessTable,
  readAsarPackageVersion,
} from '../platform.mjs'

const dirs: string[] = []
function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  dirs.push(dir)
  return dir
}
afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }) })

/** 造一个最小 asar（头部 pickle + 一个 package.json 条目），布局与 Electron asar 一致。 */
function writeSyntheticAsar(dir: string, manifest: Record<string, unknown>): string {
  const body = Buffer.from(JSON.stringify(manifest), 'utf8')
  const header = Buffer.from(JSON.stringify({
    files: { 'package.json': { offset: '0', size: String(body.length) } },
  }), 'utf8')
  const headerLength = header.length
  const padding = (4 - ((16 + headerLength) % 4)) % 4
  const size = 8 + headerLength + padding
  const head = Buffer.alloc(16)
  head.writeUInt32LE(4, 0)
  head.writeUInt32LE(size, 4)
  head.writeUInt32LE(size - 4, 8)
  head.writeUInt32LE(headerLength, 12)
  const asar = join(dir, 'app.asar')
  writeFileSync(asar, Buffer.concat([head, header, Buffer.alloc(padding), body]))
  return asar
}

describe('应用路径与启动命令', () => {
  it('macOS 默认 .app，Windows 默认 %LOCALAPPDATA%\\Programs 下的 exe，Linux 无桌面版', () => {
    expect(desktopApp({ env: {}, platform: 'darwin' })).toBe('/Applications/DeepSeek Harness.app')
    expect(desktopApp({ env: { LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local' }, platform: 'win32' }))
      .toBe(join('C:\\Users\\me\\AppData\\Local', 'Programs', 'DeepSeek Harness', 'DeepSeek Harness.exe'))
    expect(desktopApp({ env: {}, platform: 'linux' })).toBeUndefined()
  })

  it('DSH_DESKTOP_APP 覆盖一切默认值', () => {
    expect(desktopApp({ env: { DSH_DESKTOP_APP: '/custom/app' }, platform: 'win32' })).toBe('/custom/app')
  })

  it('启动命令：macOS 取 .app 内二进制，Windows 直接跑 exe，两边都带 --inspect', () => {
    expect(launchCommand('/Applications/DeepSeek Harness.app', 9229, { platform: 'darwin' })).toEqual({
      cmd: join('/Applications/DeepSeek Harness.app', 'Contents', 'MacOS', 'DeepSeek Harness'),
      args: ['--inspect=127.0.0.1:9229'],
      cwd: expect.any(String),
    })
    expect(launchCommand('C:\\Programs\\DeepSeek Harness\\DeepSeek Harness.exe', 9333, { platform: 'win32' })).toEqual({
      cmd: 'C:\\Programs\\DeepSeek Harness\\DeepSeek Harness.exe',
      args: ['--inspect=127.0.0.1:9333'],
      cwd: expect.any(String),
    })
    expect(launchCommand('/usr/bin/dsh', 9229, { platform: 'linux' })).toBeUndefined()
  })
})

describe('版本来源', () => {
  it('Windows：从 resources\\app.asar 里取 package.json 的 version', () => {
    const appDir = tempDir('dsh-ctl-app-')
    mkdirSync(join(appDir, 'resources'), { recursive: true })
    writeSyntheticAsar(join(appDir, 'resources'), { name: '@deepseek-ai/dsh-desktop', version: '0.2.2-rc.5' })
    const exe = join(appDir, 'DeepSeek Harness.exe')
    writeFileSync(exe, '')
    expect(appVersion(exe, { platform: 'win32' })).toBe('0.2.2-rc.5')
  })

  it('macOS：PlistBuddy 读出即用，读不到返回 undefined', () => {
    const ok = appVersion('/Applications/DeepSeek Harness.app', {
      platform: 'darwin',
      run: () => ({ status: 0, stdout: '0.2.2-rc.5\n' }),
    })
    expect(ok).toBe('0.2.2-rc.5')
    const bad = appVersion('/Applications/DeepSeek Harness.app', {
      platform: 'darwin',
      run: () => ({ status: 1, stdout: '' }),
    })
    expect(bad).toBeUndefined()
  })

  it('路径不存在 / 归档损坏都返回 undefined（由调用方给带指引的失败）', () => {
    expect(appVersion('/nonexistent/NoSuch.exe', { platform: 'win32' })).toBeUndefined()
    const dir = tempDir('dsh-ctl-bad-asar-')
    writeFileSync(join(dir, 'app.asar'), 'not an asar')
    expect(readAsarPackageVersion(join(dir, 'app.asar'))).toBeUndefined()
  })
})

describe('进程表与杀进程树', () => {
  it('POSIX 解析 ps 输出', () => {
    const rows = parsePosixProcessTable('  10   1 node host.js\n  11  10 node child.js\nbad line\n')
    expect(rows).toEqual([
      { pid: 10, ppid: 1, cmd: 'node host.js' },
      { pid: 11, ppid: 10, cmd: 'node child.js' },
    ])
  })

  it('Windows 解析 CIM JSON（单条是对象、多条是数组、空输出是空表）', () => {
    expect(parseWindowsProcessTable('')).toEqual([])
    expect(parseWindowsProcessTable(JSON.stringify({ ProcessId: 7, ParentProcessId: 1, CommandLine: 'a.exe' })))
      .toEqual([{ pid: 7, ppid: 1, cmd: 'a.exe' }])
    expect(parseWindowsProcessTable(JSON.stringify([
      { ProcessId: 7, ParentProcessId: 1, CommandLine: 'a.exe' },
      { ProcessId: 8, ParentProcessId: 7, CommandLine: null },
    ]))).toEqual([{ pid: 7, ppid: 1, cmd: 'a.exe' }, { pid: 8, ppid: 7, cmd: '' }])
  })

  it('Windows 杀进程走 taskkill /T /F（进程树），POSIX 走 SIGKILL', () => {
    const calls: Array<{ command: string, args: string[] }> = []
    const run = (command: string, args: string[]) => { calls.push({ command, args }); return { status: 0 } }
    killTree([42, 43], { platform: 'win32', run: run as never })
    expect(calls).toEqual([
      { command: 'taskkill', args: ['/PID', '42', '/T', '/F'] },
      { command: 'taskkill', args: ['/PID', '43', '/T', '/F'] },
    ])
    // POSIX 分支：不存在的 pid 不该抛（内部已 try/catch）
    expect(() => killTree([999999], { platform: 'linux' })).not.toThrow()
  })

  it('bin 扩展名：Windows 只认 .exe / .cmd（不落到 sh 脚本），POSIX 无扩展名', () => {
    expect(executableExtensions('win32')).toEqual(['.exe', '.cmd', '.bat', ''])
    expect(executableExtensions('darwin')).toEqual([''])
  })

  it('平台分支收口：业务文件不得自己写 process.platform', () => {
    for (const file of ['../cli.mjs', '../profile-add.mjs', '../dev-hmr.mjs', '../sync-pack-docs.mjs', '../dev.mjs']) {
      const src = readFileSync(new URL(file, import.meta.url), 'utf8')
      expect(src.includes('process.platform'), `${file} 不应写平台分支（收口在 platform.mjs）`).toBe(false)
    }
  })
})
