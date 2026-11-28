#!/usr/bin/env node
// @dreamariner/dsh-ctl :: dev.mjs — 工具面子命令：dev 编排（watch lanes + types watch + 陈旧产物清理）
//
// ## 为什么存在（full 形态的 watch 缺口，机制源自聚合仓的实测沉淀）
//
// 两条模板事实叠加出两个缺口：
//   ① tsdown 配置全 `clean: false`（host 与 client 共用 lib/，谁 clean 谁删对方产物），
//      而 tsc 从不清 outDir → 删掉源文件必留陈旧产物（旧 .d.ts 与内容哈希 chunk），
//      会跟着提交进仓，破坏「lib/ = 最后一次成功构建的干净产物」不变式；
//   ② dev 的组合配置只 watch tsdown 两段，types 段（tsconfig.types.json，独立 tsc
//      工程）没人 watch → watch 期 lib/types 过期，而 client 的类型解析链
//      （client src → './remote' 自引用 → typert.remote-client.d.ts → ./types）
//      消费它，过期类型静默进 IDE 与 typecheck。
//
// 形态：
//   dsh-ctl dev                    # 发现全部可 watch 的包，起 lanes（Ctrl-C 全停）
//   dsh-ctl dev --only <名字>      # 只跑目录名 / 包名匹配的包
//   dsh-ctl dev --typecheck        # 额外起根 typecheck lane（tsc --noEmit --watch）
//   dsh-ctl dev --no-prune         # 关闭删除检测与清理
//
// lanes 发现（每包，workspace 扫 packages/*，single 即根）：
//   · tsdown.config.ts 存在 → tsdown --watch（组合配置：host + client 两段一起）
//   · 无组合配置但有 tsdown.host.config.ts → tsdown --watch --config tsdown.host.config.ts
//   · tsconfig.types.json 存在 → tsc --watch -p tsconfig.types.json
//
// ## 删除检测为什么轮询而不是 fs.watch
//
// fs.watch 在部分环境（含沙箱）kqueue/FSEvents 不可用时会**异步报** EMFILE（不是抛
// 异常，极易被忽略）。轮询成本可忽略（src/ 文件量级几百，2 秒一扫），代价是删除感知
// 延迟一个周期，对「我刚删了个文件」完全够用。（0.6.0 当时把这条归因于「零依赖
// 红线排除 chokidar」，那条红线并不存在；真正的理由就是上面这个。）
//
// ## 清理语义（「没被重写即陈旧」）
//
// 检测到删除 → 跑该包完整构建（按 build 脚本段序：host → client → types），然后删掉
// lib/ 里 mtime 早于构建开始的文件。完整构建会重写全部需要的产物 → 「没被重写」=
// 「真的没人要了」= 可安全删除（chunk 名带内容哈希，按源文件名猜会误伤同名模块）。
// 构建失败什么都不删：宁留旧产物，不要在没有产物的情况下删产物。
// 0.6.0 起并入 dsh-ctl 子命令（机制移植自聚合仓 dev-watch 的实测版本）。
import { existsSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { join, sep } from 'node:path'
import { repoRoot, isMainEntry } from './cli.mjs'
import { executableExtensions } from './platform.mjs'
import { runTool, runToolSync } from './run-tool.mjs'

/** 递归列出目录下的所有文件（返回相对 libDir 的路径，分隔符统一为 /）。
 *  统一分隔符是为了日志与断言跨平台稳定：Windows 的 `join` 产出 `\`，直接暴露出去
 *  会让「陈旧产物清单」在不同平台长得不一样。 */
export function listFiles(dir, base = dir) {
  const out = []
  let entries
  try { entries = readdirSync(dir, { withFileTypes: true }) } catch { return out }
  for (const entry of entries) {
    const p = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...listFiles(p, base))
    else if (entry.isFile()) out.push(p.slice(base.length + 1).split(sep).join('/'))
  }
  return out
}

/** 删掉空目录（删了 lib/types/foo.d.ts 之后 lib/types/foo/ 可能空了）。 */
export function pruneEmptyDirs(dir) {
  let entries
  try { entries = readdirSync(dir, { withFileTypes: true }) } catch { return }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const p = join(dir, entry.name)
    pruneEmptyDirs(p)
    try { if (readdirSync(p).length === 0) rmSync(p, { recursive: true, force: true }) } catch { /* noop */ }
  }
}

/** 跑完构建后，删掉 lib/ 里 mtime 早于构建开始（started, ms）的陈旧产物。
 *  @returns {string[]} 被清理的文件（相对 libDir） */
export function pruneStaleFiles(libDir, started) {
  const stale = []
  for (const rel of listFiles(libDir)) {
    const p = join(libDir, rel)
    try {
      if (statSync(p).mtimeMs < started) stale.push(rel)
    } catch { /* 文件刚被别的进程动了，跳过 */ }
  }
  for (const rel of stale) rmSync(join(libDir, rel), { force: true })
  pruneEmptyDirs(libDir)
  return stale
}

/**
 * 跑完构建步骤后清理陈旧产物（构建失败则什么都不删）。
 * @param {object} opts
 * @param {string} opts.libDir 产物输出目录
 * @param {Array<{label: string}>} opts.steps 构建步骤序列（与 build 脚本段序一致）
 * @param {(step: any) => boolean} opts.run 执行一步，返回是否成功
 * @returns {{stale: string[], failed: boolean}}
 */
export function rebuildAndPrune({ libDir, steps, run }) {
  const started = Date.now()
  for (const step of steps) {
    let ok = false
    try { ok = run(step) } catch { ok = false }
    if (!ok) return { stale: [], failed: true }
  }
  return { stale: pruneStaleFiles(libDir, started), failed: false }
}

/** 单个包的 watch/构建段位（从配置文件派生，与 build 脚本段序对应）。 */
function segmentsOf(pkgDir) {
  const hasCombined = existsSync(join(pkgDir, 'tsdown.config.ts'))
  const hasHostCfg = existsSync(join(pkgDir, 'tsdown.host.config.ts'))
  const hasClientCfg = existsSync(join(pkgDir, 'tsdown.client.config.ts'))
  const hasTypes = existsSync(join(pkgDir, 'tsconfig.types.json'))
  return { hasCombined, hasHostCfg, hasClientCfg, hasTypes, buildable: hasCombined || hasHostCfg || hasTypes }
}

/** 发现可 watch 的包与 lanes。
 *  workspace（有 pnpm-workspace.yaml）扫 packages/*，single 即根。包可 build =
 *  有 tsdown 配置或 types 工程（protocol 这类 vendor 自然排除）。
 *  @returns {Array<{label: string, cwd: string, cmd: string, args: string[], pkgDir: string}>} */
export function devLanes(repo, { only } = {}) {
  const dirs = []
  const packagesDir = join(repo, 'packages')
  if (existsSync(join(repo, 'pnpm-workspace.yaml'))) {
    for (const e of readdirSync(packagesDir, { withFileTypes: true })) {
      if (!e.isDirectory() || e.name === 'node_modules' || e.name.startsWith('.')) continue
      const d = join(packagesDir, e.name)
      if (existsSync(join(d, 'package.json'))) dirs.push(d)
    }
  } else {
    dirs.push(repo) // single 布局：根即包
  }
  const lanes = []
  for (const dir of dirs) {
    const seg = segmentsOf(dir)
    if (!seg.buildable) continue
    const base = dir.split(/[\\/]/).pop()
    let name = base
    try { name = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).name ?? base } catch { /* 无 manifest 按目录名 */ }
    if (only !== undefined && name !== only && base !== only) continue
    if (seg.hasCombined) {
      lanes.push({ label: `${base}:tsdown`, cwd: dir, cmd: 'tsdown', args: ['--watch'], pkgDir: dir })
    } else if (seg.hasHostCfg) {
      lanes.push({ label: `${base}:tsdown`, cwd: dir, cmd: 'tsdown', args: ['--watch', '--config', 'tsdown.host.config.ts'], pkgDir: dir })
    }
    if (seg.hasTypes) {
      lanes.push({ label: `${base}:types`, cwd: dir, cmd: 'tsc', args: ['--watch', '-p', 'tsconfig.types.json'], pkgDir: dir })
    }
  }
  return lanes
}

/** 单个包的完整构建步骤序列（与 build 脚本段序一致：host → client → types）。
 *  顺序对清理语义无影响（各段重写各自的产物），与交付 build 同序是纪律。 */
function buildStepsOf(pkgDir) {
  const seg = segmentsOf(pkgDir)
  const steps = []
  if (seg.hasHostCfg) steps.push({ label: 'host', cmd: 'tsdown', args: ['--config', 'tsdown.host.config.ts'] })
  else if (seg.hasCombined) steps.push({ label: 'host', cmd: 'tsdown', args: [] })
  if (seg.hasClientCfg) steps.push({ label: 'client', cmd: 'tsdown', args: ['--config', 'tsdown.client.config.ts'] })
  if (seg.hasTypes) steps.push({ label: 'types', cmd: 'tsc', args: ['-p', 'tsconfig.types.json'] })
  return steps.map((s) => ({ ...s, cwd: pkgDir }))
}

/** bin 解析：包级 .bin → 仓根 .bin → 裸名（PATH）。找不到返回 null。
 *  Windows 的 .bin 里同时有 `tsdown`（无扩展名，sh 脚本）、`tsdown.CMD`、`tsdown.ps1`：
 *  只有 .exe / .cmd 能被正确启动，优先挑可执行形态，别落到 sh 脚本上（落了必 ENOENT）。 */
function resolveBin(cmd, pkgDir, repo) {
  const exts = executableExtensions()
  for (const base of [join(pkgDir, 'node_modules', '.bin'), join(repo, 'node_modules', '.bin')]) {
    for (const ext of exts) {
      const p = join(base, cmd + ext)
      if (existsSync(p)) return p
    }
  }
  return null
}

/** 轮询一棵目录树，报告「被删除的路径」（一次可多个）。
 *  为什么轮询不用 fs.watch：见文件头注释（沙箱下 EMFILE 异步报，极易漏）。
 *  @returns {() => void} 停止轮询 */
function pollDeletions(root, onDelete, interval = 2000) {
  const snapshot = () => {
    const files = new Set()
    const walk = (dir) => {
      let entries
      try { entries = readdirSync(dir, { withFileTypes: true }) } catch { return }
      for (const entry of entries) {
        const p = join(dir, entry.name)
        if (entry.isDirectory()) walk(p)
        else if (entry.isFile()) files.add(p)
      }
    }
    walk(root)
    return files
  }
  let previous = snapshot()
  const timer = setInterval(() => {
    const current = snapshot()
    const deleted = [...previous].filter((p) => !current.has(p))
    previous = current
    if (deleted.length > 0) onDelete(deleted)
  }, interval)
  return () => clearInterval(timer)
}

/** @param argv 路由态 = 子命令之后的 rest；直跑态缺省 = process.argv.slice(2)。 */
export function main(argv = process.argv.slice(2)) {
  const fail = (msg) => { console.error(`[dsh-ctl] ✗ ${msg}`); process.exit(1) }
  const argOf = (name, dflt) => { const i = argv.indexOf(name); return i >= 0 && argv[i + 1] !== undefined ? argv[i + 1] : dflt }
  const only = argOf('--only', undefined)
  const typecheck = argv.includes('--typecheck')
  const noPrune = argv.includes('--no-prune')
  const repo = repoRoot()

  const lanes = devLanes(repo, { only })
  if (only !== undefined && lanes.length === 0) {
    fail(`--only ${only} 未匹配任何可 watch 的包（包名或目录名须一致；确认该包有 tsdown 配置或 tsconfig.types.json）`)
  }
  if (lanes.length === 0) fail('没有可 watch 的包：没有找到 tsdown 配置或 tsconfig.types.json（先 pnpm install？）')

  // types lane 若因缺配置不存在而包有 types 工程，被 devLanes 覆盖；这里只补根 typecheck
  if (typecheck && existsSync(join(repo, 'tsconfig.json'))) {
    lanes.push({ label: 'root:typecheck', cwd: repo, cmd: 'tsc', args: ['--noEmit', '--watch', '-p', 'tsconfig.json'], pkgDir: repo })
  }

  // bin 解析（包级 .bin → 仓根 .bin → PATH）；解析不到 fail fast
  for (const lane of lanes) {
    const resolved = resolveBin(lane.cmd, lane.pkgDir, repo)
    if (resolved === null && !existsSync(join(lane.pkgDir, 'node_modules'))) {
      fail(`${lane.label}：找不到 ${lane.cmd}，先跑 pnpm install`)
    }
    lane.cmd = resolved ?? lane.cmd
  }

  const width = Math.max(...lanes.map((l) => l.label.length))
  console.log(`[dsh-ctl dev] 启动 ${lanes.length} 个 watcher（Ctrl-C 全部停止）`)
  for (const l of lanes) console.log(`  ${l.label.padEnd(width)}  ${l.cwd.replace(repo, '.')}`)

  const children = []
  const stopTimers = []
  let shuttingDown = false

  function stopAll(code) {
    if (shuttingDown) return
    shuttingDown = true
    for (const stop of stopTimers) stop()
    // execa 的 kill 带 killDescendants（Windows = taskkill /T /F，POSIX = 进程组），
    // 否则经 cmd.exe 起的 tsdown / tsc 会成孤儿。
    for (const child of children) {
      try { child.kill('SIGTERM') } catch { /* 已经退出 */ }
    }
    // 给子进程一点时间落盘，再退出；1.5s 后仍未走的强杀。
    setTimeout(() => {
      for (const child of children) {
        try { child.kill('SIGKILL') } catch { /* 已经退出 */ }
      }
      // 不直接 process.exit：Windows 上句柄尚在关闭时会撞 libuv 断言（0xC0000409）。
      // 先设退出码让事件循环排空；2 秒后仍未退出才强制。
      process.exitCode = code
      setTimeout(() => process.exit(code), 2000).unref()
    }, 1500)
  }

  for (const lane of lanes) {
    const child = runTool(lane.cmd, lane.args, {
      cwd: lane.cwd,
      localDir: lane.pkgDir,
      stdio: ['ignore', 'pipe', 'pipe'],
      killDescendants: true,
    })
    children.push(child)
    const write = (stream, chunk) => {
      for (const line of chunk.toString().split('\n')) {
        if (line.trim() !== '') stream.write(`[${lane.label.padEnd(width)}] ${line}\n`)
      }
    }
    child.stdout?.on('data', (c) => write(process.stdout, c))
    child.stderr?.on('data', (c) => write(process.stderr, c))
    child.nodeChildProcess.on('exit', (code, signal) => {
      if (shuttingDown) return
      // 单个 watcher 挂掉就整体收手：产物停在半新半旧的状态比直接停更容易误导。
      console.error(`[dsh-ctl dev] ${lane.label} 退出（code=${code} signal=${signal}），停止全部 watcher`)
      stopAll(code ?? 1)
    })
  }

  // 删除检测 → 完整重建 + 清理（每包一个轮询器；构建失败不清理）
  if (!noPrune) {
    const pruned = new Set(lanes.map((l) => l.pkgDir))
    for (const pkgDir of pruned) {
      const srcDir = join(pkgDir, 'src')
      if (!existsSync(srcDir)) continue
      const base = pkgDir.split(/[\\/]/).pop()
      const stop = pollDeletions(srcDir, (deleted) => {
        console.log(`[dsh-ctl dev] [${base}:prune] 检测到删除（${deleted.length} 个文件），完整重建后清理陈旧产物`)
        const { stale, failed } = rebuildAndPrune({
          libDir: join(pkgDir, 'lib'),
          steps: buildStepsOf(pkgDir),
          run: (step) => {
            const bin = resolveBin(step.cmd, pkgDir, repo) ?? step.cmd
            const res = runToolSync(bin, step.args, { cwd: step.cwd, stdio: 'pipe' })
            if (!res.ok) {
              console.error(`[dsh-ctl dev] [${base}:prune] ${step.label} 重建失败，跳过清理（旧产物原样保留）`)
              if (res.stderr) console.error(res.stderr.trim().split('\n').slice(-8).join('\n'))
              return false
            }
            return true
          },
        })
        if (!failed && stale.length > 0) {
          console.log(`[dsh-ctl dev] [${base}:prune] 已清理 ${stale.length} 个陈旧产物：${stale.join(', ')}`)
        }
      })
      stopTimers.push(stop)
    }
  }

  process.on('SIGINT', () => {
    console.log('\n[dsh-ctl dev] 收到 SIGINT，停止全部 watcher')
    stopAll(0)
  })
  process.on('SIGTERM', () => stopAll(0))
}

if (isMainEntry(import.meta.url)) main()
