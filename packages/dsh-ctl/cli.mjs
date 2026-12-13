#!/usr/bin/env node
// @dreamariner/dsh-ctl :: cli.mjs — DSH 插件仓标准工具 CLI：实例管理（状态 / 启动 / 重启 /
// 停止 / 装载探针）+ 工具面子命令（profile-add / dev-hmr / sync-pack-docs，0.6.0 起并入，
// 各自实现住同目录同名 .mjs，main() 导出经此路由）。
//
// ## 为什么需要它（机制借自早期插件仓的实测教训）
//
// **教训 1 · 停止不能走信号。** DSH 的 Electron 主进程在 `before-quit` 里总是
// `event.preventDefault()`，随后检查在飞任务，任一为真就弹原生模态确认框等人点。
// 脚本发的 quit 没人点 → 应用不退；macOS 上 SIGTERM 走同一条路径同样被拦。
// → stop 走**主进程 inspector**：把 `dialog.showMessageBox` 覆盖成自动应答，再
//   `app.quit()`，走正常退出路径。
//
// **教训 2 · 判活不能看日志。** 日志 append-only 跨重启累积（末条 URL 可能属于死
// 实例），前台启动时 URL 根本不进日志，端口又是 OS 分配 → 判据失效时不是报错而是
// **静默双开**。→ 判活用**主进程 inspector 端口是否应答**（默认 9229，同一时刻只可能
//   有一个实例绑着它）；打包版二进制要带 `--inspect=127.0.0.1:9229` 启动才有该端口。
//
// **教训 3 · 兜底强杀只能杀自己的实例。** 宽模式（命令行含 Harness 就算）会误杀机器上
// 别的 DSH 实例。→ 兜底按**属主圈定**：host 进程命令行带本实例 profile 路径 +
// `dsh-desktop-host`，Electron 主进程由 host 的 ppid 反推（/Harness/i 兼容官方打包版
// 与 dev 形态两种宿主命令行）。进程表与杀进程按平台收口：POSIX 用 `ps` + SIGKILL，
// Windows 用 `Get-CimInstance` + `taskkill /T /F`（见 platform.mjs）。
//
// **教训 4 · 该重建时构建失败必须阻断。** lib/ 出库后没有旧产物可跑：该重建而没重建
// （或重建失败继续启动）= 插件按包名解析 lib/index.js 失败 = 插件凭空消失
// （loader 吞异常，无日志）。
//
// **教训 5 · 重启不能走 app.relaunch()。** relauncher 重建主进程时把 stdio 丢弃
// （/dev/null），新实例的访问地址不再落日志 → URL/token 发现链断裂（状态文件陈旧、
// 日志兜底读到死地址，实测 ECONNREFUSED）。→ restart 保持「停（inspector 优雅退）→
// 起（本脚本 spawn，stdio 接实例日志）」；agent 要自重启走 --detached 委托（见下节）。
//
// ## 包形态（0.6.0 起以 @dreamariner/dsh-ctl 独立发行）
//
//   isMain 双形态：CLI 直跑 + API 可 import（护栏测试）。仓库侧只留 devDependency +
//   package.json scripts（`dsh-ctl <子命令>`，pnpm 自动链 bin），不再有本地副本。
//
//   **依赖纪律**（0.7.0 起；0.6.0 误写的「零依赖」红线已撤回）：运行期依赖只允许
//   execa（跨平台启动外部工具，见 run-tool.mjs）与 js-yaml（bundle patch / home
//   patch 解析）；Node ^24.22.3 || >=26.13.1（对齐 DSH 宿主；execa 10 自身要求 ≥22）。
//
//   **平台支持（0.7.0 起）**：macOS 与 Windows 一等公民，平台差异全部收口在
//   platform.mjs（应用默认路径 / 版本来源 / 进程表 / 杀进程树）。Linux 没有 DSH
//   Desktop 发行版，实例管理显式报错，工具面子命令（profile-add / dev / dev-hmr /
//   sync-pack-docs）不受影响。
//
//   两件原本由脚手架模板占位符决定的事改为**运行时发现**：
//   · 仓库根：`--root` > `DSH_ROOT` > 从 cwd 向上找带 `dshVersion` / `dsh` 字段的 manifest
//     （pnpm scripts 固定在 manifest 目录执行，主路径 cwd 即根）；仓根 .env 语义不变
//     （真实环境变量 > .env > 默认值）。
//   · 探针目标（本仓插件包名）：`--plugin`（可重复）> `DSH_PLUGIN_NAME`（逗号分隔）> 根
//     manifest 显式 `dsh.probeTargets` > 按 `dsh.bundle` 持有者自动派生（single = 根；
//     workspace = 带 dsh.bundle 的插件包，protocol 这类 vendor 无 bundle 自然排除）。
//
// ## restart 的五步
//
//   ① 在飞回合守卫（默认开，DSH_INFLIGHT_GUARD=0 显式关；DSH_FORCE_STOP=1 越过）：
//      **问运行时**：实例 Web API session/list 的 running 标志（含子代理）；RPC 不可达
//      （地址陈旧 / 实例非本脚本启动）回退转录本扫描（$DSH_HOME/sessions/ 下 2 小时内
//      活跃会话的未配对 turn）；实例没在跑直接放行。有在飞回合 = 重启会切断它的现场。
//      --wait-quiet N（或 DSH_WAIT_QUIET）把拦改等：每 3 秒复评直到安静或超时（超时拦下）。
//   ② 优雅停止：inspector 覆盖确认框 + app.quit()（教训 1），兜底属主圈定杀进程树（教训 3）。
//   ③ 构建门（新鲜度驱动）：产物 lib/index.js 缺失或比 src/ 最新 mtime 旧才 build
//      （只核有 build 脚本的包；protocol 这类 ./src/* 源码透传 vendor 没有 lib，不参与。
//      pnpm dev 的 watch 重建会刷新产物 mtime，watch 常驻时天然跳过）；构建失败阻断
//      （教训 4）。已知边界：删除源文件不被 mtime 捕获（残留与齐备核对在提交前
//      check:lib 兜底）。
//   ④ 启动：官方打包版带 --inspect（教训 2），detached + stdio 接实例日志。
//   ⑤ 就绪装载探针：URL 可达后继续查 pluginInventory/list 直到探针目标全部 active
//      （DSH_SKIP_PROBE=1 跳过）；未装载 / 非 active 按退出码 5/4 失败并给指引。
//
// ## agent 委托重启（回合外，--detached）
//
//   agent 在回合内直接跑 restart 是自杀：它自己就活在宿主进程树里，stop 杀宿主时
//   DSH 的退出清理按进程组收割工具子进程，start 轮不到执行（实例停了却没人拉起）。
//   → `dsh-ctl restart --detached`：外层把重启 re-exec 到**新会话的托管进程**（detached =
//     setsid，宿主的组级清理信号够不着它），外层打印托管 pid 后立刻返回；托管进程
//     等安静（默认 120 秒，DSH_WAIT_QUIET / --wait-quiet 可改）后走完整五步，全程
//     日志落 $DSH_HOME/logs/dsh-ctl-restart.log。超时托管进程放弃并在日志留名单。
//
// ## 命令（bin：dsh-ctl <子命令>；脚手架生成仓经 pnpm dsh:<同名> 调用）
//
//   全部子命令支持 --plugin <包名>（可重复，覆盖探针目标）与 --root <目录>（覆盖仓库根）。
//
//   dsh-ctl status [--json]
//                         实例状态（在跑 / 访问地址 / 主进程 pid / 探针目标；--json 供 automation）
//   dsh-ctl url           打印访问地址（含 launch token；重启后旧地址失效）
//   dsh-ctl start [前台|后台]
//                         启动实例（默认前台；后台 = detached + 等就绪 + 装载探针；过 ②③ 门）
//   dsh-ctl restart [前台|后台] [--wait-quiet N]
//                         停止后重启（默认后台；过 ①②③ 门）
//   dsh-ctl restart --detached
//                         agent 委托重启（回合外托管，等安静默认 120 秒；见上节）
//   dsh-ctl stop [--wait-quiet N]
//                         优雅停止（inspector → 兜底属主圈定杀进程树；过 ① 门）
//   dsh-ctl probe [--all] 连接实例并验证探针目标全部装载（pluginInventory/list → fiberPhase）
//   dsh-ctl record --pid N --url URL --mode M
//                         外部注入启动状态（wrapper 型启动脚本用：shell 层自己 spawn
//                         时，就绪后把 pid / 地址记进状态文件，供 status / url 读取）
//
// ## 环境变量
//
//   DSH_HOME                        实例 home（默认 ~/.dsh）
//   DSH_PROFILE                     实例 profile 名（默认 desktop；属主圈定与探针用）
//   DSH_PNPM                        pnpm 可执行文件覆盖（默认 PATH 上的 pnpm；构建门与 profile-add 用）
//   DSH_LOG                         实例日志（默认 $DSH_HOME/logs/dsh-desktop.log）
//   DSH_ROOT                        仓库根（默认从 cwd 向上发现；--root 可覆盖）
//   DSH_PLUGIN_NAME                 探针目标（逗号分隔；--plugin 可重复参数优先）
//   DSH_DESKTOP_MAIN_INSPECT_PORT   主进程 inspector 端口（默认 9229）
//   DSH_DESKTOP_APP                 官方打包版路径（macOS 默认 /Applications/DeepSeek Harness.app；
//                                   Windows 默认 %LOCALAPPDATA%\Programs\DeepSeek Harness\DeepSeek Harness.exe）
//   DSH_DESKTOP_FORM                official（默认）| dev（DSH_CHECKOUT 源码形态）
//   DSH_CHECKOUT                    dev 形态的 DSH 源码 checkout 路径（显式指定，无默认推导）
//   DSH_SKIP_BUILD=1                跳过构建门（产物新鲜度自负；dev 形态另兼作跳过 DSH 全量构建，
//                                   要求 .desktop-build 已存在）
//   DSH_SKIP_PROBE=1                跳过启动就绪后的装载探针（⑤）
//   DSH_ALLOW_VERSION_MISMATCH=1    越过版本门 ③
//   DSH_INFLIGHT_GUARD=0            关闭在飞回合守卫 ①（默认开）
//   DSH_WAIT_QUIET=<秒>             在飞守卫把拦改等：等安静秒数（默认 0 = 立即拦下；
//                                   --detached 托管默认 120）
//   DSH_FORCE_STOP=1                越过在飞回合守卫 ①
//
// ## 退出码
//
//   0 = 成功；1 = 用法错 / 操作失败 / 门拦下（守卫与等安静超时含在内）；3 = status 时实例没在跑；
//   4 = 插件已装载但非 active；5 = 插件未出现在实例的插件清单里。
//
// ⚠ 纪律：实例必须固定经本工具（dsh-ctl start）启动。Dock / 开始菜单直启的实例没有
//   inspector，stop / restart / 双开守卫都管不了它。agent 重启一律走 `restart --detached`
//   （回合内直接 restart 会自杀，见上节）。
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, relative, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import yamlModule from 'js-yaml'
import { pnpmCommand, runTool, runToolSync } from './run-tool.mjs'
import { appVersion, desktopApp as resolveDesktopApp, killTree, launchCommand, listProcesses } from './platform.mjs'
// 工具面子命令实现（环形导入安全：三个文件对本模块只引函数声明，提升语义保证
// cli.mjs 体执行时绑定已就绪；三个文件的顶层只留声明，副作用全在 main() 里，
// import 不会误执行）。
import { main as profileAddMain } from './profile-add.mjs'
import { main as devHmrMain } from './dev-hmr.mjs'
import { main as syncPackDocsMain } from './sync-pack-docs.mjs'
import { main as devMain } from './dev.mjs'

const argv = process.argv.slice(2)
const cmd = argv[0]
const rest = argv.slice(1)
const argOf = (name, dflt) => { const i = rest.indexOf(name); return i >= 0 && rest[i + 1] !== undefined ? rest[i + 1] : dflt }
/** 收集可重复参数的全部取值（--plugin a --plugin b → ['a','b']）。 */
const collectArgs = (name) => { const out = []; for (let i = 0; i < rest.length; i++) { if (rest[i] === name && rest[i + 1] !== undefined) { out.push(rest[i + 1]); i++ } } return out }
/** --wait-quiet N > DSH_WAIT_QUIET > dflt；NaN/负数归 0（立即拦下）。 */
const waitQuietOf = (dflt) => Math.max(0, Number(argOf('--wait-quiet', undefined) ?? process.env.DSH_WAIT_QUIET ?? dflt) || 0)
/** 统一退出：**不直接调用 process.exit**。
 *  Windows 上，fetch 之后立刻 process.exit 会在套接字句柄尚未关闭时撞 libuv 断言
 *  （0xC0000409 STATUS_STACK_BUFFER_OVERRUN，实测 3 个以上请求必现；fetch 的 body
 *  不取消也一样）。改成抛哨兵、顶层设 process.exitCode，让事件循环自然排空
 *  （实测 200ms 内退出，退出码正确）。工具面子命令（无网络）仍可直接 exit。 */
class CliExit extends Error {
  constructor(code) { super(`cli exit ${code}`); this.code = code }
}
const exit = (code) => { throw new CliExit(code) }
const fail = (msg) => { console.error(`[dsh-ctl] ✗ ${msg}`); exit(1) }
const usage = () => fail(`未知命令：${cmd ?? '（缺）'}。可用：status [--json] | url | start [前台|后台] | restart [前台|后台] [--detached] [--wait-quiet N] | stop [--wait-quiet N] | probe [--all] | record --pid N --url URL --mode M | profile-add [profile目录] [--npm] [--remove] [--pnpm 路径] | dev-hmr [--remove] | sync-pack-docs [包目录] | dev [--only 名字] [--typecheck] [--no-prune]；全部子命令支持 --plugin <包名> 与 --root <目录>`)

/** 仓库根发现：--root > DSH_ROOT > 从 cwd 向上找带 dshVersion / dsh 字段的 manifest
 *  （脚手架生成的两种布局根 manifest 都带 dshVersion；聚合仓同样钉了它）。
 *  找不到回退 cwd。pnpm scripts 固定在 manifest 目录执行，主路径 cwd 即根。 */
function repoRoot() {
  // --root 搜索全量 argv（slice(2)）：cli.mjs 自身的 flag 落在子命令之后的 rest 里，
  // 而 profile-add / dev-hmr 等无 subcommand 的 bin 里它落在 cmd 槽位上，rest 会漏掉。
  const all = process.argv.slice(2)
  const rootIdx = all.indexOf('--root')
  const flag = rootIdx >= 0 && all[rootIdx + 1] !== undefined ? all[rootIdx + 1] : undefined
  if (flag !== undefined) return resolve(flag)
  if (process.env.DSH_ROOT) return resolve(process.env.DSH_ROOT)
  let dir = resolve(process.cwd())
  for (let i = 0; i < 8; i++) {
    try {
      const m = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
      if (m.dshVersion !== undefined || m.dsh !== undefined) return dir
    } catch { /* 无 manifest，继续向上 */ }
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  return resolve(process.cwd())
}

const repo = repoRoot()

// ── 仓根 .env 加载（真实环境变量优先；.env 只补缺；缺失 = 静默 no-op）────────────
// KEY=VALUE / `export ` 前缀 / 成对单双引号取值；# 开头整行是注释，不支持行内注释。
function loadRepoEnv(root) {
  const file = join(root, '.env')
  if (!existsSync(file)) return
  let raw
  try { raw = readFileSync(file, 'utf8') } catch { return }
  for (const line0 of raw.split('\n')) {
    let line = line0.replace(/\r$/, '').trim()
    if (line === '' || line.startsWith('#') || !line.includes('=')) continue
    if (line.startsWith('export ')) line = line.slice(7)
    const eq = line.indexOf('=')
    const key = line.slice(0, eq).trim()
    let value = line.slice(eq + 1)
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue
    if (process.env[key] !== undefined) continue
    if ((value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
        (value.startsWith("'") && value.endsWith("'") && value.length >= 2)) value = value.slice(1, -1)
    process.env[key] = value
  }
}
loadRepoEnv(repo)

const dshHome = () => process.env.DSH_HOME || join(homedir(), '.dsh')
const profileName = () => process.env.DSH_PROFILE || 'desktop'
const logFile = () => process.env.DSH_LOG || join(dshHome(), 'logs', 'dsh-desktop.log')
const stateFile = () => join(dshHome(), 'dsh-instance.json')
const inspectPort = () => Number(process.env.DSH_DESKTOP_MAIN_INSPECT_PORT || 9229)
const desktopApp = () => resolveDesktopApp()
const restartLogFile = () => join(dshHome(), 'logs', 'dsh-ctl-restart.log')

/** 启动形态：official（打包版 + --inspect）| dev（DSH_CHECKOUT 源码）。 */
const form = () => process.env.DSH_DESKTOP_FORM || 'official'

/** 探针目标（本仓插件包名列表）三级解析（见头注释「包形态」）：
 *  ① --plugin（可重复）② DSH_PLUGIN_NAME（逗号分隔）③ 根 manifest：显式 dsh.probeTargets
 *  优先，其次按 dsh.bundle 持有者自动派生。 */
/** js-yaml（运行期依赖，0.7.0 起）：bundle patch 与 home patch 的解析方言都从这里取。
 *  0.6.0 从宿主仓「借」它，只是为了那条并不存在的零依赖红线；现在直接依赖，版本由
 *  dsh-ctl 自己钉（^4），不再受宿主仓装没装 js-yaml 4.x 影响。
 *  CJS/ESM 两种导入形态兼容：CJS 包的函数挂在 default 上。 */
const dshYaml = yamlModule?.default ?? yamlModule

/** DSH patch 方言 schema：`!!js <表达式>` 透传（读进来包成占位对象、写出去原样还原，
 *  标签与表达式逐字节保留）。⚠ 刻意不在本工具求值表达式：求值是 DSH 的职责
 *  （它才有 dshHomePath 的定义域），在这里求值等于执行配置里的任意 JS。
 *  （固有限制：js-yaml 的 round-trip 不保留注释，语义与标签不丢。） */
class JSExpression {
  constructor(source) {
    this.source = source
  }
}
function dshYamlSchema(yaml) {
  const jsTag = new yaml.Type('tag:yaml.org,2002:js', {
    kind: 'scalar',
    resolve: () => true,
    construct: (data) => new JSExpression(data),
    predicate: (obj) => obj instanceof JSExpression,
    represent: (obj) => obj.source,
  })
  return yaml.DEFAULT_SCHEMA.extend({ explicit: [jsTag] })
}

/** 本仓全部 dsh.bundle 持有者（single = 根；workspace = packages/ 里带 dsh.bundle 的
 *  包；protocol 这类 vendor 无 bundle 自然排除）。 */
function bundleHolders(repo) {
  const out = []
  try {
    const m = JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8'))
    if (m.name && m.dsh?.bundle) out.push({ name: m.name, dir: repo, manifest: m })
  } catch { /* 无根 manifest */ }
  try {
    for (const p of readdirSync(join(repo, 'packages'))) {
      if (p === 'node_modules' || p.startsWith('.')) continue
      try {
        const m = JSON.parse(readFileSync(join(repo, 'packages', p, 'package.json'), 'utf8'))
        if (m.name && m.dsh?.bundle) out.push({ name: m.name, dir: join(repo, 'packages', p), manifest: m })
      } catch { /* 跳过非包目录 */ }
    }
  } catch { /* 单包布局没有 packages/ */ }
  return out
}

/** 运行时插件判定：bundle 是否也是运行期插件（有 main / exports["."]）。纯配置
 *  bundle（聚合仓形态：bundle 只出配置树）不进 pluginInventory，不能当探针目标
 *  （探了必「未装载」，退出码 5 的假失败）。 */
const runtimeCapable = (manifest) =>
  typeof manifest.main === 'string' || manifest.exports?.['.'] !== undefined

/** 聚合拓扑派生（一个 bundle 挂多个插件的正常 DSH 形态）：每个 bundle 持有者 patch
 *  （manifest 的 dsh.bundle.patch 声明）里 `- insert:` 行的 name 集合 = 被该 bundle
 *  挂载的插件包，它们**故意没有 dsh.bundle**（进 bundles 名单 = 双重挂载）。
 *  DSH 原生真源 = patch 本身：加插件 = patch 加一行 insert，安装目标与探针目标同步
 *  派生，零新 manifest 字段。patch 文件缺失两态都告警跳过；patch 解析失败与缺
 *  js-yaml 在 strict（profile-add）下抛错（把静默失效变显式失败），lenient（探针等
 *  诊断面）告警 + 跳过。 */
function insertPluginNames(repo, { strict = false } = {}) {
  const holders = bundleHolders(repo)
  const patches = []
  for (const h of holders) {
    const patchRel = h.manifest.dsh?.bundle?.patch
    if (typeof patchRel !== 'string') continue
    const patchPath = join(h.dir, patchRel)
    if (!existsSync(patchPath)) {
      // 缺文件只告警跳过（派生不出 insert 而已，bundle 本体照常安装/探针），不问 strict
      console.warn(`[dsh-ctl] ⚠ bundle patch 不存在，跳过聚合派生：${patchPath}（${h.name}）`)
      continue
    }
    patches.push({ holder: h, patchPath })
  }
  if (patches.length === 0) return []
  const names = []
  for (const { holder, patchPath } of patches) {
    let rows
    try {
      rows = dshYaml.load(readFileSync(patchPath, 'utf8'), { schema: dshYamlSchema(dshYaml) })
    } catch (e) {
      if (strict) throw new Error(`bundle patch 解析失败：${patchPath}\n  ${e.message}`)
      console.warn(`[dsh-ctl] ⚠ bundle patch 解析失败，跳过聚合派生：${patchPath}（${e.message}）`)
      continue
    }
    if (!Array.isArray(rows)) continue
    for (const row of rows) {
      const children = Array.isArray(row?.insert) ? row.insert : (row?.insert && typeof row.insert === 'object' ? [row.insert] : [])
      for (const child of children) {
        if (child && typeof child.name === 'string' && child.name && !names.includes(child.name)) names.push(child.name)
      }
    }
  }
  return names
}

function resolvePluginTargets() {
  const flags = collectArgs('--plugin')
  if (flags.length > 0) return flags
  if (process.env.DSH_PLUGIN_NAME) return process.env.DSH_PLUGIN_NAME.split(',').map((s) => s.trim()).filter(Boolean)
  try {
    const rootManifest = JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8'))
    if (Array.isArray(rootManifest.dsh?.probeTargets) && rootManifest.dsh.probeTargets.length > 0) return rootManifest.dsh.probeTargets
    if (rootManifest.name && rootManifest.dsh?.bundle) return [rootManifest.name]
  } catch { /* 无根 manifest */ }
  // 派生兜底：运行时能力的 bundle 持有者（纯配置 bundle 不进 pluginInventory，探了
  // 必假失败）∪ bundle patch insert 行挂载的插件包（聚合拓扑：插件行可能被静默跳过，
  // 探针必须盯到它们才叫就绪）。
  const targets = []
  for (const h of bundleHolders(repo)) {
    if (runtimeCapable(h.manifest) && !targets.includes(h.name)) targets.push(h.name)
  }
  for (const n of insertPluginNames(repo)) {
    if (!targets.includes(n)) targets.push(n)
  }
  return targets
}

/** 从日志取最后一个访问地址（仅展示兜底：它可能是上一次实例的）。 */
function lastUrlFromLog() {
  const log = logFile()
  if (!existsSync(log)) return undefined
  try {
    const m = [...readFileSync(log, 'utf8').matchAll(/http:\/\/127\.0\.0\.1:(\d+)\/\?token=([A-Za-z0-9_-]+)/g)].pop()
    return m ? `http://127.0.0.1:${m[1]}/?token=${m[2]}` : undefined
  } catch { return undefined }
}

function readState() { try { return JSON.parse(readFileSync(stateFile(), 'utf8')) } catch { return undefined } }

/** 合并写入状态帧（start 路径用；整帧覆写请走 CLI record）。 */
function record(patch) {
  mkdirSync(dshHome(), { recursive: true })
  writeFileSync(stateFile(), `${JSON.stringify({ ...(readState() ?? {}), ...patch }, null, 2)}\n`)
}
const alive = (pid) => { if (!pid) return false; try { process.kill(pid, 0); return true } catch { return false } }

/** 主进程 inspector 是否应答（= Electron 主进程活着且可管理）。 */
async function inspectorUp() {
  try {
    const res = await fetch(`http://127.0.0.1:${inspectPort()}/json/list`, { signal: AbortSignal.timeout(1500) })
    if (!res.ok) return undefined
    const list = await res.json()
    return Array.isArray(list) && list.length > 0 ? list : undefined
  } catch { return undefined }
}

/** 在 inspector 目标（主进程）里求值一个表达式。 */
async function evaluate(target, expression) {
  const ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((res, rej) => {
    ws.addEventListener('open', res, { once: true })
    ws.addEventListener('error', () => rej(new Error('inspector websocket error')), { once: true })
  })
  try {
    return await new Promise((res) => {
      ws.addEventListener('message', function onMessage(event) {
        const msg = JSON.parse(event.data)
        if (msg.id === 1) { ws.removeEventListener('message', onMessage); res(msg.result?.result?.value) }
      })
      ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }))
    })
  } finally { ws.close() }
}

/** 探测地址 origin 是否可达（实例活着时 `/` 会 401，但连接是通的）。
 *  ⚠ 响应体必须显式取消：不读也不 cancel 的 body 会留一个未关闭的 undici 句柄，
 *  在 Windows 上随后 `process.exit()` 会撞 libuv 断言（0xC0000409，实测）。 */
async function originUp(url) {
  try {
    const res = await fetch(new URL(url).origin + '/', { signal: AbortSignal.timeout(1500) })
    await res.body?.cancel()
    return true
  } catch { return false }
}

/** 候选地址：状态文件优先（本次启动的可靠记录），日志兜底（append-only，可能是旧的）。
 *  实例不经 dsh-ctl start 重启（Dock 直启 / 手工拉起）时状态文件会陈旧 → 由调用方逐个试连。 */
function urlCandidates() {
  const state = readState()
  return [...new Set([state?.url, lastUrlFromLog()].filter(Boolean))]
}

/** 会话级 RPC 客户端（守卫与探针共用）：token 换 cookie 后 POST /api/<method>。
 *  返回 { origin, call }；url 可省略（从状态文件 / 日志候选逐个试连）；不可达返回
 *  undefined，由调用方兜底。 */
async function rpcClient(url) {
  if (!url) {
    for (const c of urlCandidates()) { if (await originUp(c)) { url = c; break } }
  }
  if (!url) return undefined
  const origin = new URL(url).origin
  const res = await fetch(`${origin}/?token=${new URL(url).searchParams.get('token')}`, { redirect: 'manual', signal: AbortSignal.timeout(5000) })
  const cookie = res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ')
  // 同上：只取 Set-Cookie 头，body 必须取消，否则 Windows 上退出时撞 libuv 断言。
  await res.body?.cancel()
  const call = async (method, argsObj = {}) => {
    const r = await fetch(`${origin}/api/${method}`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'client-request', rpcId: 'dsh-ctl-' + Date.now(), method, payload: { args: argsObj } }),
      signal: AbortSignal.timeout(20000),
    })
    const j = await r.json()
    if (!j.result?.ok) throw new Error(`${method}: ${j.result?.error?.code ?? ''} ${j.result?.error?.message ?? r.status}`)
    return j.result.value
  }
  return { origin, call }
}

/** 属主圈定：只找属于本 DSH_HOME + profile 的实例进程（host 带 profile 路径，主进程按 ppid 反推）。
 *  进程表按平台取（POSIX = ps，Windows = Get-CimInstance），字段已归一。 */
function findOurInstancePids() {
  const marker = join(dshHome(), 'profiles', profileName())
  const rows = listProcesses()
  const out = new Set()
  for (const row of rows) {
    if (row.pid === process.pid) continue
    if (!row.cmd.includes(marker) || !row.cmd.includes('dsh-desktop-host')) continue
    out.add(row.pid)
    const parent = rows.find((r) => r.pid === row.ppid)
    if (parent && /Harness/i.test(parent.cmd)) out.add(parent.pid)
  }
  return [...out]
}

async function waitGone(pids, timeoutMs) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (pids.every((p) => !alive(p))) return true
    await new Promise((r) => setTimeout(r, 200))
  }
  return pids.every((p) => !alive(p))
}

async function status() {
  if (typeof WebSocket === 'undefined') fail('本 Node 没有全局 WebSocket（需 node ≥ 22），inspector 通道不可用')
  const targets = await inspectorUp()
  let mainPid
  if (targets) { try { mainPid = await evaluate(targets[0], 'process.pid') } catch { /* 忽略 */ } }
  const state = readState()
  // 地址取「第一个可达的候选」；全部不可达时仍回报第一个候选（附 urlFromStateFile 标注来源）
  let url
  let urlReachable = false
  for (const c of urlCandidates()) {
    if (await originUp(c)) { url = c; urlReachable = true; break }
    url ??= c
  }
  const running = Boolean(targets) || urlReachable
  return {
    running,
    mainPid: typeof mainPid === 'number' ? mainPid : state?.mainPid,
    url,
    urlFromStateFile: url !== undefined && url === state?.url,
    startedAt: state?.startedAt,
    inspectorPort: inspectPort(),
    form: form(),
    pluginTargets: resolvePluginTargets(),
  }
}

async function stop() {
  if (typeof WebSocket === 'undefined') fail('本 Node 没有全局 WebSocket（需 node ≥ 22），inspector 通道不可用')
  const targets = await inspectorUp()
  if (!targets) {
    // 无 inspector：没在跑，或实例不是经本工具启动的（打包版 Dock 直启）。只能属主圈定强杀。
    const pids = findOurInstancePids()
    if (pids.length === 0) return { stopped: false, via: 'not-running' }
    killTree(pids)
    await waitGone(pids, 5000)
    return { stopped: true, via: 'killed(no-inspector)', pid: pids[0] }
  }
  let pid
  try { pid = await evaluate(targets[0], 'process.pid') } catch { /* 忽略 */ }
  // 覆盖原生确认框为自动应答，再走 app.quit() 的正常退出路径（before-quit 模态不再拦人）。
  try {
    await evaluate(targets[0], `(() => {
      const electron = process.mainModule.require('electron');
      electron.dialog.showMessageBox = async () => ({ response: 0, checkboxChecked: false });
      setTimeout(() => electron.app.quit(), 50);
      return 'armed';
    })()`)
  } catch { /* 求值失败退到兜底强杀 */ }
  if (typeof pid === 'number' && (await waitGone([pid], 8000))) return { stopped: true, via: 'inspector(app.quit)', pid }
  const pids = typeof pid === 'number' ? [pid, ...findOurInstancePids().filter((p) => p !== pid)] : findOurInstancePids()
  killTree(pids)
  await waitGone(pids, 5000)
  return { stopped: true, via: 'killed(fallback)', pid: pids[0] ?? pid }
}

// ── 构建门（教训 4 + 新鲜度驱动）───────────────────────────────────────────────

/** 目录内最新 mtime（递归）。 */
function newestMtime(dir) {
  let newest = 0
  const walk = (d) => {
    let entries
    try { entries = readdirSync(d, { withFileTypes: true }) } catch { return }
    for (const e of entries) {
      const p = join(d, e.name)
      if (e.isDirectory()) walk(p)
      else { try { newest = Math.max(newest, statSync(p).mtimeMs) } catch { /* noop */ } }
    }
  }
  walk(dir)
  return newest
}

/** 新鲜度扫描：收集「有 src/ + package.json + build 脚本」的包 scope（根 + packages/*）。
 *  只核有 build 脚本的包：产物由 build 产出；没 build 脚本的包（如 protocol vendor，
 *  消费走 ./src/* 源码透传）永远不会有 lib/，判缺失只会造成每次启动白重建。
 *  边界：删除源文件不被 mtime 捕获（tsdown clean:false + tsc 不清 outDir，残留留 lib/），
 *  残留与齐备核对在提交前 check:lib 兜底；这里只回答「启动前要不要重建」。 */
function libFresh() {
  const roots = [repo]
  try {
    for (const p of readdirSync(join(repo, 'packages'))) {
      if (p === 'node_modules' || p.startsWith('.')) continue
      const d = join(repo, 'packages', p)
      if (existsSync(join(d, 'package.json'))) roots.push(d)
    }
  } catch { /* 单包布局没有 packages/ */ }
  const scopes = []
  for (const dir of roots) {
    if (!existsSync(join(dir, 'src'))) continue
    let hasBuild = false
    try { hasBuild = Boolean(JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))?.scripts?.build) } catch { /* 无 manifest */ }
    if (!hasBuild) continue
    let artifactTime = 0
    try { artifactTime = statSync(join(dir, 'lib', 'index.js')).mtimeMs } catch { /* 产物缺失 */ }
    scopes.push({ dir, label: dir === repo ? '根包' : relative(repo, dir), missing: artifactTime === 0, artifactTime, srcNewest: newestMtime(join(dir, 'src')) })
  }
  return scopes
}

/** 启动前构建门：产物缺失或比源码旧才 build；全部新鲜跳过（watch 常驻时天然跳过）。
 *  DSH_SKIP_BUILD=1 强制跳过（产物新鲜度自负）。构建失败阻断启动（教训 4）。 */
function buildGate() {
  if (process.env.DSH_SKIP_BUILD === '1') { console.log('[dsh-ctl] DSH_SKIP_BUILD=1，跳过构建门（产物新鲜度自负）'); return }
  const scopes = libFresh()
  if (scopes.length === 0) { console.log('[dsh-ctl] 未发现 src/ scope，跳过构建门'); return }
  const stale = scopes.filter((s) => s.missing || s.srcNewest > s.artifactTime)
  if (stale.length === 0) { console.log('[dsh-ctl] 产物齐备且新鲜，跳过构建'); return }
  for (const s of stale) console.log(`[dsh-ctl] ${s.missing ? '产物缺失' : '产物比源码旧'}：${s.label}，启动前重建`)
  const r = runToolSync(pnpmCommand(), ['run', 'build'], { cwd: repo })
  if (!r.ok) fail('构建失败，已阻断启动（继续启动 = 插件凭空消失）')
}

/** 版本门：官方版版本号必须等于仓根 manifest 的 dshVersion。
 *  字段缺失 = 门不启用（向后兼容存量仓）；读不到官方版本号也拦（形态异常）。
 *  版本来源按平台取（macOS = PlistBuddy，Windows = app.asar 里的 package.json）。
 *  DSH_ALLOW_VERSION_MISMATCH=1 显式越过。 */
function assertHostVersion() {
  if (form() !== 'official') return
  if (process.env.DSH_ALLOW_VERSION_MISMATCH === '1') return
  let expected
  try { expected = JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8')).dshVersion } catch { /* 无锚 */ }
  if (!expected) return
  const app = desktopApp()
  if (!app) fail('当前平台没有 DSH Desktop 发行版（Linux）：用 DSH_DESKTOP_FORM=dev + DSH_CHECKOUT 走源码形态')
  const actual = appVersion(app)
  if (!actual) fail(`读不到官方打包版版本号（${app}）。确认 app 路径（DSH_DESKTOP_APP）或：DSH_ALLOW_VERSION_MISMATCH=1`)
  if (actual !== expected) {
    fail(`版本不一致：官方版 ${actual} vs 本仓 dshVersion ${expected}。插件的 @deepseek-ai/* 钉版跟着 dshVersion 走，` +
      `版本漂移会产生 loader 静默吞错类故障，先按升级流程对齐再启动；确要强行运行：DSH_ALLOW_VERSION_MISMATCH=1`)
  }
}

// ── 在飞回合守卫（教训：重启切断 agent 现场不可逆）────────────────────────────

/** 转录本兜底扫描：2 小时内活跃会话的未配对 turn（turn/start 之后没有配对 turn/end）。 */
function transcriptInflight() {
  const root = join(dshHome(), 'sessions')
  const cutoff = Date.now() - 2 * 3600 * 1000 // 只看 2 小时内活跃的会话
  const inflight = []
  let wsDirs = []
  try { wsDirs = readdirSync(root) } catch { return inflight }
  for (const ws of wsDirs) {
    let ses
    try { ses = readdirSync(join(root, ws)) } catch { continue }
    for (const s of ses) {
      const sdir = join(root, ws, s)
      let files
      try { files = readdirSync(sdir) } catch { continue }
      // 会话文件按版本演进（session.v4.jsonl …）：取版本号最大的那份判读
      const sessionFile = files.filter((f) => /^session\.v\d+\.jsonl$/.test(f)).sort().at(-1)
      if (!sessionFile) continue
      const p = join(sdir, sessionFile)
      let st
      try { st = statSync(p) } catch { continue }
      if (st.mtimeMs < cutoff) continue
      let lines
      try { lines = readFileSync(p, 'utf8').trim().split('\n') } catch { continue }
      let lastStart = -1, lastEnd = -1, turn = '?'
      for (let i = lines.length - 1; i >= 0 && (lastStart === -1 || lastEnd === -1); i--) {
        try {
          const e = JSON.parse(lines[i])
          if (e.type === 'turn/end' && lastEnd === -1) lastEnd = i
          if (e.type === 'turn/start' && lastStart === -1) { lastStart = i; turn = e.data?.turn ?? '?' }
        } catch { /* 跳过坏行 */ }
      }
      if (lastStart > lastEnd) {
        inflight.push(`${s} turn ${turn}（最后活动 ${Math.round((Date.now() - st.mtimeMs) / 60000)} 分钟前）`)
      }
    }
  }
  return inflight
}

/** 在飞回合判据（取第一个可用的来源）：
 *  1. not-running：inspector 无应答且属主圈定无进程 → 没有现场可保护，直接放行；
 *  2. runtime（首选）：实例 Web API session/list 的 running 标志（agents 的实时状态，含子代理）；
 *  3. transcript（兜底）：RPC 不可达（地址陈旧 / 实例非本脚本启动）时读转录本推断。 */
async function inflightTurns() {
  const targets = await inspectorUp()
  if (!targets && findOurInstancePids().length === 0) return { via: 'not-running', items: [] }
  try {
    const client = await rpcClient()
    if (client) {
      const list = await client.call('session/list', { _request: {} })
      const items = (list?.items ?? []).filter((i) => i.running)
        .map((i) => `${i.sessionId}${i.origin === 'subagent' ? '（子代理）' : ''}`)
      return { via: 'runtime', items }
    }
  } catch { /* 落到转录本兜底 */ }
  return { via: 'transcript', items: transcriptInflight() }
}

/** 等安静：每 3 秒复评在飞回合，直到安静或超时（超时按拦下处理，exit 1）。 */
async function waitForQuiet(seconds) {
  const deadline = Date.now() + Math.max(0, seconds) * 1000
  for (;;) {
    const { via, items } = await inflightTurns()
    if (items.length === 0) return
    if (Date.now() >= deadline) {
      console.error(`[dsh-ctl] ⛔ 等待安静超时（${seconds}s），仍有 agent 回合在执行中（判据：${via}）：`)
      for (const x of items) console.error('  - ' + x)
      console.error('  确要切断请 DSH_FORCE_STOP=1')
      exit(1)
    }
    console.log(`[dsh-ctl] 有 ${items.length} 个在飞回合（判据：${via}），等待安静…`)
    await new Promise((r) => setTimeout(r, 3000))
  }
}

/** 在飞回合守卫（默认开，DSH_INFLIGHT_GUARD=0 显式关；DSH_FORCE_STOP=1 越过）：
 *  有 agent 回合正在执行中时，stop / restart 会切断它的现场（工具输出留在转录本，
 *  但推进状态与待发结论全丢）。waitSeconds > 0 改拦为等（waitForQuiet）。 */
async function assertNoInflightTurns(waitSeconds = 0) {
  if (process.env.DSH_INFLIGHT_GUARD === '0') return
  if (process.env.DSH_FORCE_STOP === '1') return
  if (waitSeconds > 0) return waitForQuiet(waitSeconds)
  const { via, items } = await inflightTurns()
  if (items.length === 0) return
  console.error(`[dsh-ctl] ⛔ 有 agent 回合正在执行中（判据：${via}），stop / restart 会切断它的现场：`)
  for (const x of items) console.error('  - ' + x)
  console.error('  等它跑完再操作（--wait-quiet N 可改拦为等）；确要切断请 DSH_FORCE_STOP=1')
  exit(1)
}

function launchCmd() {
  if (form() === 'dev') {
    const checkout = process.env.DSH_CHECKOUT
    if (!checkout) fail('dev 形态需要显式指定 DSH_CHECKOUT（或用默认 official 形态）')
    if (!existsSync(checkout)) fail(`DSH_CHECKOUT 目录不存在：${checkout}`)
    const skip = process.env.DSH_SKIP_BUILD === '1' && existsSync(join(checkout, 'apps/desktop/.desktop-build'))
    return { cmd: 'pnpm', args: [skip ? 'start:desktop' : 'dev:desktop'], cwd: checkout }
  }
  const app = desktopApp()
  if (!app) fail('当前平台没有 DSH Desktop 发行版（Linux）：用 DSH_DESKTOP_FORM=dev + DSH_CHECKOUT 走源码形态')
  const launch = launchCommand(app, inspectPort())
  if (!launch) fail('当前平台没有 DSH Desktop 发行版（Linux）：用 DSH_DESKTOP_FORM=dev + DSH_CHECKOUT 走源码形态')
  if (!existsSync(launch.cmd)) fail(`官方打包版不存在或不可执行：${launch.cmd}（DSH_DESKTOP_APP 可指定路径）`)
  // 打包版自己不开 inspector；--inspect 是 Electron 主进程级开关，stop/status/双开守卫全靠它。
  return launch
}

/** 启动就绪后的装载探针（五步之 ⑤）：URL 可达后继续查 pluginInventory/list 直到探针
 *  目标全部 active。未装载 exit 5（指引 profile:add / bootstrap）、非 active exit 4；
 *  探针目标为空（manifest 无 dsh.bundle / dsh.probeTargets）warn + 跳过；
 *  DSH_SKIP_PROBE=1 跳过。探针失败时实例本身已在跑，status 仍可用。 */
async function probeAfterStart(url) {
  if (process.env.DSH_SKIP_PROBE === '1') { console.log('[dsh-ctl] DSH_SKIP_PROBE=1，跳过装载探针'); return }
  const targets = resolvePluginTargets()
  if (targets.length === 0) { console.error('[dsh-ctl] ⚠ 探针目标为空（根 manifest 无 dsh.bundle / dsh.probeTargets，可用 --plugin 指定），跳过装载探针'); return }
  const client = await rpcClient(url)
  if (!client) { console.error('[dsh-ctl] ⚠ 无法建立 RPC 通道，跳过装载探针（dsh-ctl probe 可手动验证）'); return }
  let missing = targets
  let lastState = ''
  for (let i = 0; i < 45; i++) { // 45 × 2s ≈ 90s：装载在实例启动期内完成，正常几秒即过
    try {
      const inv = await client.call('pluginInventory/list')
      const entries = inv.entries ?? []
      const present = entries.filter((e) => targets.includes(e.moduleName))
      missing = targets.filter((t) => !entries.some((e) => e.moduleName === t))
      if (missing.length === 0 && present.every((e) => e.fiberPhase === 'active')) {
        console.log('[dsh-ctl] ✓ 装载探针通过（探针目标全部 active）')
        return
      }
      lastState = missing.length > 0
        ? `未装载：${missing.join(', ')}`
        : `非 active（${present.filter((e) => e.fiberPhase !== 'active').map((e) => `${e.moduleName}=${e.fiberPhase ?? 'disabled'}`).join(', ')}）`
    } catch { lastState = 'RPC 暂不可达' }
    await new Promise((r) => setTimeout(r, 2000))
  }
  console.error(`[dsh-ctl] ✗ 实例已就绪但装载探针未通过（${lastState}）`)
  console.error('  未装载：先 pnpm profile:add / bootstrap 再重启；非 active：查实例日志与 plugin.log')
  console.error('  确认实例已起、暂不关心装载：DSH_SKIP_PROBE=1 重跑，或 dsh-ctl probe 单独验证')
  exit(missing.length > 0 ? 5 : 4)
}

/** agent 委托重启（--detached）：调用方可能正活在宿主进程树里（agent 的 shell 工具），
 *  直接 stop 会连带杀掉自己（DSH 退出清理按进程组收割），start 轮不到执行。
 *  → 把重启 re-exec 到新会话的托管进程（detached = setsid，宿主清理够不着它），
 *  外层打印托管 pid 后立刻返回；托管进程等安静后走完整五步，日志落 restartLogFile。 */
async function detachedRestart() {
  const self = fileURLToPath(import.meta.url)
  const args = [self, 'restart', '--detached-child']
  const wait = argOf('--wait-quiet', undefined)
  if (wait !== undefined) args.push('--wait-quiet', String(wait))
  for (const p of collectArgs('--plugin')) args.push('--plugin', p)
  const rootFlag = argOf('--root', undefined)
  if (rootFlag !== undefined) args.push('--root', rootFlag)
  const mode = rest.find((a) => a === '前台' || a === '后台')
  if (mode) args.push(mode)
  mkdirSync(dirname(restartLogFile()), { recursive: true })
  const out = openSync(restartLogFile(), 'a')
  const child = spawn(process.execPath, args, { detached: true, stdio: ['ignore', out, out] })
  child.unref()
  console.log(`[dsh-ctl] 重启已托管（PID ${child.pid}，回合外执行，等安静后五步重启；日志 ${restartLogFile()}）`)
}

async function start(modeDefault) {
  const mode = rest.find((a) => a === '前台' || a === '后台') ?? modeDefault
  assertHostVersion()
  buildGate()
  const st = await status()
  if (st.running) {
    console.log(`[dsh-ctl] 实例已在运行${st.url ? `：${st.url}` : ''}；如需重启用 dsh-ctl restart`)
    exit(0)
  }
  const { cmd: bin, args, cwd } = launchCmd()
  mkdirSync(dirname(logFile()), { recursive: true })
  if (mode === '后台') {
    const out = openSync(logFile(), 'a')
    // 经 run-tool 启动：official 形态是真 .exe（直跑），dev 形态是 pnpm（Windows 上是
    // pnpm.cmd，必须由 execa 包一层）。detached + 不回收 = 与本工具生命周期解耦。
    const child = runTool(bin, args, { cwd, detached: true, stdio: ['ignore', out, out] })
    child.nodeChildProcess?.unref()
    console.log(`[dsh-ctl] 已后台启动（PID ${child.pid}，形态 ${form()}：${bin} ${args.join(' ')}）`)
    for (let i = 0; i < 90; i++) {
      if (!alive(child.pid)) { console.error('[dsh-ctl] ✗ 进程已退出，日志末尾：'); console.error(readFileSync(logFile(), 'utf8').split('\n').slice(-12).join('\n')); exit(1) }
      const url = lastUrlFromLog()
      if (url && (await originUp(url))) {
        console.log(`[dsh-ctl] ✓ 就绪：${url}`)
        record({ mainPid: child.pid, url, startedAt: new Date().toISOString(), form: form(), mode })
        await probeAfterStart(url)
        exit(0)
      }
      await new Promise((r) => setTimeout(r, 2000))
    }
    console.log('[dsh-ctl] 仍在启动中，稍后用 dsh-ctl status 取地址')
    exit(0)
  }
  // 前台：URL 要等应用打印（不进日志），先记 pid 再顶替
  record({ mainPid: process.pid, mode: 'foreground', form: form() })
  const r = runToolSync(bin, args, { cwd })
  exit(r.exitCode)
}

/** 装载探针：连实例 Web API，验证探针目标全部在 pluginInventory 里且 active。 */
async function probe() {
  // 目标解析先于网络：配置缺失在这里显式报错，而不是报成「实例连不上」
  const targets = resolvePluginTargets()
  if (targets.length === 0) {
    fail('探针目标为空：根 manifest 未声明 dsh.bundle / dsh.probeTargets。'
      + '可用 --plugin <包名>（可重复）或 DSH_PLUGIN_NAME 指定，或在根 manifest 补 dsh.probeTargets')
  }
  // 地址候选逐个试连：状态文件可能陈旧（实例不经 dsh-ctl start 重启过），日志兜底
  const client = await rpcClient()
  if (!client) {
    fail('无法确定可达的实例地址（状态文件与日志里的地址都连不上）。'
      + '实例在跑但地址已换时，重启一次（dsh-ctl restart）即可刷新状态文件')
  }
  const inv = await client.call('pluginInventory/list')
  const entries = inv.entries ?? []
  const showAll = rest.includes('--all')
  if (showAll) for (const e of entries) console.log(`  ${e.fiberPhase ?? 'disabled'}  ${e.moduleName}  (entry ${e.entryId})`)
  const mine = entries.filter((e) => targets.includes(e.moduleName))
  const missing = targets.filter((t) => !entries.some((e) => e.moduleName === t))
  console.log(`实例 ${client.origin} · 插件条目 ${entries.length} 条 · 探针目标 ${targets.length} 个 · 命中 ${mine.length} 条`)
  for (const e of mine) console.log(`  ${e.fiberPhase ?? 'disabled'}  ${e.moduleName}  (entry ${e.entryId})`)
  if (mine.length === 0) { console.error(`[dsh-ctl] ✗ 探针目标全部未装载（未登记 / lib 缺失 / 装载报错，查实例日志与 plugin.log）`); exit(5) }
  if (missing.length > 0) { console.error(`[dsh-ctl] ✗ 部分探针目标未装载：${missing.join(', ')}`); exit(5) }
  const inactive = mine.filter((e) => e.fiberPhase !== 'active')
  if (inactive.length > 0) { console.error(`[dsh-ctl] ✗ 已装载但非 active（pending/failed，查装载日志）：${inactive.map((e) => e.moduleName).join(', ')}`); exit(4) }
  console.log('[dsh-ctl] ✓ 探针目标全部装载且 active')
}

/** 只有被直接执行时才走 CLI（作为模块 import 时不跑）：导出面供护栏测试用。
 *  ⚠ 两边都取 realpath：包安装（pnpm file:/link:）下 node_modules 的入口是符号链接，
 *  import.meta.url 会被 Node 解析到 .pnpm 真实路径，而 argv[1] 仍是链接路径，直接
 *  字符串比对恒 false → CLI 静默退出（实测踩过）。 */
/** 直跑判定：argv[1] 与给定模块 URL 的 realpath 比较（缺省 = 本文件；工具面文件各自传
 *  import.meta.url）。realpath 两侧归一：pnpm link:/file: 安装下 import.meta.url 会被
 *  解析到 .pnpm 真实路径，纯字符串比较恒假。 */
function isMainEntry(selfUrl = import.meta.url) {
  if (process.argv[1] === undefined) return false
  try { return realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(selfUrl)) } catch { return false }
}
const isMain = isMainEntry()

if (isMain) {
  try {
    switch (cmd) {
    case 'status': {
      const st = await status()
      if (rest.includes('--json')) {
        console.log(JSON.stringify(st, null, 2))
      } else {
        console.log(st.running
          ? `[dsh-ctl] 实例在跑${st.mainPid ? `（主进程 ${st.mainPid}）` : ''}${st.url ? `\n[dsh-ctl] 地址：${st.url}` : ''}`
          : '[dsh-ctl] 实例没在跑')
      }
      exit(st.running ? 0 : 3)
    }
    case 'url': {
      const st = await status()
      if (!st.url) fail('没有可用地址（实例没启动过？）')
      console.log(st.url)
      break
    }
    case 'stop': {
      await assertNoInflightTurns(waitQuietOf('0'))
      const r = await stop()
      console.log(r.stopped ? `[dsh-ctl] 已停止（${r.via}${r.pid ? `，pid ${r.pid}` : ''}）` : '[dsh-ctl] 实例本来就没在跑')
      break
    }
    case 'start': await start('前台'); break
    case 'restart': {
      if (rest.includes('--detached')) { await detachedRestart(); break }
      await assertNoInflightTurns(waitQuietOf(rest.includes('--detached-child') ? '120' : '0'))
      const r = await stop()
      console.log(r.stopped ? `[dsh-ctl] 已停止（${r.via}），重新启动…` : '[dsh-ctl] 实例本来就没在跑，直接启动…')
      await start('后台')
      break
    }
    case 'probe': await probe(); break
    // 工具面子命令：main 均为同步实现（内部走 run-tool 的同步版），rest = 子命令之后的参数
    case 'profile-add': profileAddMain(rest); break
    case 'dev-hmr': devHmrMain(rest); break
    case 'sync-pack-docs': syncPackDocsMain(rest); break
    case 'dev': devMain(rest); break
    case 'record': {
      // 外部注入启动状态（wrapper 型启动脚本用）：整帧覆写，语义 = 「最近一次启动」
      const pid = Number(argOf('--pid', ''))
      const url = argOf('--url', '')
      const mode = argOf('--mode', 'background')
      mkdirSync(dshHome(), { recursive: true })
      writeFileSync(stateFile(), `${JSON.stringify({
        ...(Number.isInteger(pid) && pid > 0 ? { mainPid: pid } : {}),
        ...(url ? { url } : {}),
        mode,
        startedAt: new Date().toISOString(),
        form: form(),
      }, null, 2)}\n`)
      console.log(`[dsh-ctl] 已记录本次启动：${readFileSync(stateFile(), 'utf8').trim().replace(/\n/g, ' ')}`)
      break
    }
    default: usage()
    }
  } catch (error) {
    // exit() 哨兵：设退出码后让事件循环自然排空（见文件头 CliExit 的说明）
    if (error instanceof CliExit) process.exitCode = error.code
    else { console.error(error?.stack ?? String(error)); process.exitCode = 1 }
  }
}

export { status, stop, probe, record, findOurInstancePids, inspectorUp, evaluate, lastUrlFromLog, readState, assertHostVersion, assertNoInflightTurns, inflightTurns, waitForQuiet, transcriptInflight, libFresh, rpcClient, resolvePluginTargets, repoRoot, dshHome, profileName, logFile, stateFile, inspectPort, form, isMainEntry, bundleHolders, insertPluginNames, dshYaml, dshYamlSchema }
