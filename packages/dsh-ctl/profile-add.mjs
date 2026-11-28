#!/usr/bin/env node
// @dreamariner/dsh-ctl :: profile-add.mjs — 工具面子命令：把本仓的插件包装进 DSH profile：构建 + 装包 + 登记 + 自检
//
// ## 背景（机制说明）
//
// desktop profile 由 Electron 应用专属管理，`dsh plugin add` 的官方 reconcile
// 触达不到（CLI 对 desktop profile 直接拒绝）；裸 `pnpm add` 又只装包不登记：DSH 的
// profile 只认 package.json 里的 `dsh.profile.bundles` 名单（loadProfileDirectory 不扫
// dependencies），装完不登记 = 插件静默不挂载。本工具把安装收拢成一条命令：
//
//   dsh-ctl profile-add [profile目录]     # 缺省 ~/.dsh/profiles/desktop，link: 本仓
//   dsh-ctl profile-add --npm [...]       # 从 npm 装
//   dsh-ctl profile-add --remove [...]    # 反向卸载（含名单清理）
//   全部子参数支持 --plugin <包名>（可重复，缺省 = 本仓全部 dsh.bundle 持有者）、
//   --root <目录> 与 --pnpm <路径>（覆盖 pnpm 可执行文件；缺省 DSH_PNPM > PATH）
//
// 动作（link 态）：
//   ⓪ 装前构建：node_modules 缺失先 pnpm install；随后构建目标包（single 布局
//     `pnpm build`；workspace 布局按目标包逐个 `pnpm --filter <包名>... build` 含依赖链）。
//     lib/ 是构建产物不入库（gitignore），link: 安装也不触发 pnpm lifecycle，构建只能在此做
//   ① pnpm add <specs> --dir <profile>
//   ② 幂等追加全部目标包名进 dsh.profile.bundles，并钉 packageManager
//     （profile 的 node_modules 布局跟 pnpm 大版本绑定，钉版防嵌套 pnpm 劫持）
//   ③ 自检：realpath 后验目标 manifest 带 dsh.bundle 且包名一致、main 入口产物存在，
//     把「静默失效」变成显式报错
//   ④ 提示重启实例生效
// --npm 态跳过 ⓪（tarball 自带构建产物）；--remove 只走 ①②
//
// ## 探针/安装目标的运行时发现（含聚合拓扑）
//
// 安装目标 = **bundle 持有者 ∪ bundle patch insert 行挂载的插件包**。
// 常规形态（bundle 即插件）：bundle 持有者（single = 根；workspace = packages/ 里带
// dsh.bundle 的包；protocol 这类 vendor 无 bundle 自然排除）。
// 聚合形态（一个 bundle 挂多个插件）：插件**故意没有 dsh.bundle**，由 bundle 的 patch
// 以 `- insert:` 行挂载（行内 `name:` = 插件包名）。patch 是 DSH 原生真源：加插件 =
// patch 加一行 insert，本工具与探针派生同步跟进，零新 manifest 字段。安装时插件与
// bundle 一起 link 进 profile，但**只有 bundle 进 dsh.profile.bundles 名单**（插件进
// 名单 = 双重挂载）；自检按角色分叉：bundle 查声明与入口产物（纯配置 bundle 无 main
// 则跳过），insert 插件查 exports["."] 与 exports["./client"] 的产物存在。
// 探针目标可被根 manifest `dsh.probeTargets` 显式覆盖；派生兜底 = 运行时能力的 bundle
// ∪ insert 插件（纯配置 bundle 不进 pluginInventory，探了必假失败）。
// 0.6.0 起经 `dsh-ctl profile-add` 路由；本文件保留直跑能力（isMainEntry 守卫）。
import { existsSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, relative, resolve, sep } from 'node:path'
import { repoRoot, isMainEntry, bundleHolders, insertPluginNames } from './cli.mjs'
import { pnpmCommand, runToolSync } from './run-tool.mjs'

/** @param argv 路由态 = 子命令之后的 rest；直跑态缺省 = process.argv.slice(2)。 */
export function main(argv = process.argv.slice(2)) {
  const repo = repoRoot()
  const remove = argv.includes('--remove')
  const fromNpm = argv.includes('--npm')
  // 带值参数（--plugin / --root / --pnpm）与其值跳过，剩下的第一个位置参数 = profile 目录。
  // 否则 --root 的值会被误认成 profile 路径。
  const positional = []
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--plugin' || argv[i] === '--root' || argv[i] === '--pnpm') { i++; continue }
    if (!argv[i].startsWith('--')) positional.push(argv[i])
  }
  const pnpmFlagIndex = argv.indexOf('--pnpm')
  const pnpm = pnpmCommand(pnpmFlagIndex >= 0 ? argv[pnpmFlagIndex + 1] : undefined)
  const profileArg = positional[0]
  const profileDir = resolve(profileArg ?? join(homedir(), '.dsh', 'profiles', 'desktop'))
  const pkgPath = join(profileDir, 'package.json')
  const fail = (msg) => {
    console.error(`[profile-add] ✗ ${msg}`)
    process.exit(1)
  }
  if (!existsSync(pkgPath)) fail(`profile 目录不存在或没有 package.json：${profileDir}`)

  /** 安装目标：bundle 持有者 ∪ bundle patch insert 行挂载的插件包（聚合拓扑，见
   *  头注释）；--plugin 可选子集按包名过滤。link 顺序 = bundle 在前（先装被依赖的）。 */
  function installTargets() {
    const rel = (dir) => (dir === repo ? '（根）' : relative(repo, dir))
    // bundle 持有者（role = bundle）：进 dsh.profile.bundles 名单的角色
    const bundles = bundleHolders(repo).map((h) => ({ name: h.name, dir: h.dir, label: rel(h.dir), role: 'bundle' }))
    // insert 插件（role = plugin）：bundle patch 的 `- insert:` 行声明（DSH 原生真源），
    // 它们**故意没有 dsh.bundle**（进 bundles 名单 = 双重挂载）。patch 引用本仓之外的
    // 包名时告警不装：可能是发布件由其他途径装载，但更要紧的是把「patch 引用了不存在
    // 的包」这个静默消失形态摆到台面上。
    let insertNames
    try {
      insertNames = insertPluginNames(repo, { strict: true })
    } catch (e) {
      fail(e.message)
    }
    const packageByName = []
    try {
      for (const p of readdirSync(join(repo, 'packages'))) {
        if (p === 'node_modules' || p.startsWith('.')) continue
        try {
          const m = JSON.parse(readFileSync(join(repo, 'packages', p, 'package.json'), 'utf8'))
          if (m.name) packageByName.push({ name: m.name, dir: join(repo, 'packages', p) })
        } catch { /* 跳过非包目录 */ }
      }
    } catch { /* 单包布局没有 packages/ */ }
    const plugins = []
    for (const n of insertNames) {
      if (bundles.some((b) => b.name === n)) continue // bundle 自挂载等重叠形态：bundle 角色优先
      const hit = packageByName.find((p) => p.name === n)
      if (hit) plugins.push({ name: n, dir: hit.dir, label: rel(hit.dir), role: 'plugin' })
      else console.warn(`[profile-add] ⚠ bundle patch insert 引用了本仓之外的包（${n}）：不在本仓安装面内，`
        + '确认它由其他途径装载，否则实例会静默跳过该行')
    }
    const out = [...bundles, ...plugins]
    const picked = argv.reduce((acc, a, i) => (a === '--plugin' && argv[i + 1] !== undefined ? [...acc, argv[i + 1]] : acc), [])
    const targets = picked.length > 0 ? out.filter((t) => picked.includes(t.name)) : out
    if (targets.length === 0) {
      fail('安装目标为空：没有 dsh.bundle 持有者，bundle patch 里也没有 insert 行。'
        + '确认这是插件仓，或用 --plugin <包名> 指定')
    }
    return targets
  }

  const targets = installTargets()
  const names = targets.map((t) => t.name)

  // packageManager 钉版来源：根 manifest（脚手架生成时钉 pnpm@11.7.0）
  let pm
  try { pm = JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8')).packageManager } catch { /* 无锚 */ }

  // ── 安装来源 ────────────────────────────────────────────────────────────────
  // link:（缺省）= 本仓 clone 的开发态；--npm = npm 上的发行版。
  const specs = remove || fromNpm ? names : targets.map((t) => `link:${t.dir}`)

  // ── ⓪ 装前构建（仅 link 态；--npm 的 tarball 自带产物，--remove 无需构建）────
  if (!remove && !fromNpm) {
    const run = (cmdArgs) => {
      console.log(`[profile-add] ${pnpm} ${cmdArgs.join(' ')}（cwd ${repo}）`)
      const b = runToolSync(pnpm, cmdArgs, { cwd: repo })
      if (!b.ok) fail(`pnpm ${cmdArgs.join(' ')} 失败（见上方输出），中止安装`)
    }
    if (!existsSync(join(repo, 'node_modules'))) run(['install'])
    const isWorkspace = targets.some((t) => t.dir !== repo)
    if (isWorkspace) {
      // 目标包 + 其依赖链逐个 filter（pnpm 支持多个 --filter）；没 build 脚本的包自然跳过
      run([...targets.flatMap((t) => ['--filter', `${t.name}...`]), 'build'])
    } else {
      run(['build'])
    }
  }

  // ── ① 装包 / 卸包 ───────────────────────────────────────────────────────────
  const verb = remove ? 'remove' : 'add'
  console.log(`[profile-add] ${pnpm} ${verb} ${specs.join(' ')} --dir ${profileDir}`)
  const r = runToolSync(pnpm, [verb, ...specs, '--dir', profileDir])
  if (!r.ok) {
    // remove 幂等：目标本就没装进 profile（部分安装 / 重装中断）不算失败，名单照清
    if (remove) console.warn('[profile-add] ⚠ pnpm remove 非零退出（目标可能本就未安装），继续清理名单')
    else fail(`pnpm ${verb} 失败（见上方输出）`)
  }

  // ── ② 登记 / 清名单 ─────────────────────────────────────────────────────────
  const manifest = JSON.parse(readFileSync(pkgPath, 'utf8'))
  manifest.dsh ??= {}
  manifest.dsh.profile ??= {}
  const bundles = (manifest.dsh.profile.bundles ??= [])
  // 只登记 bundle 角色：insert 插件由 bundle 的 patch 挂载，进 bundles 名单 = 双重挂载
  const bundleNames = targets.filter((t) => t.role === 'bundle').map((t) => t.name)
  if (remove) {
    manifest.dsh.profile.bundles = bundles.filter((b) => !bundleNames.includes(b))
  } else {
    for (const name of bundleNames) if (!bundles.includes(name)) bundles.push(name)
    // packageManager 钉版：任何入口进到 profile 都自切换到同一 pnpm 大版本
    if (pm && !manifest.packageManager) manifest.packageManager = pm
  }
  writeFileSync(pkgPath, `${JSON.stringify(manifest, null, 2)}\n`)

  // ── ③ 自检（卸载方向只报结果）───────────────────────────────────────────────
  if (remove) {
    console.log(`[profile-add] 已卸载并清理名单（bundles 现为：${manifest.dsh.profile.bundles.join(', ') || '(空)'}）`)
    console.log('[profile-add] 重启实例一次生效')
    return
  }
  for (const t of targets) {
    const selfAbs = join(profileDir, 'node_modules', t.name)
    if (!existsSync(selfAbs)) fail(`node_modules 里没有 ${t.name}（pnpm add 输出见上）`)
    let real
    try { real = realpathSync(selfAbs) } catch { fail(`${selfAbs} 是断链（安装源不存在？）`) }
    const target = JSON.parse(readFileSync(join(real, 'package.json'), 'utf8'))
    if (target.name !== t.name) fail(`包名不一致：期望 ${t.name}，实际 ${target.name}（${real}）`)
    if (t.role === 'bundle') {
      if (target.dsh?.bundle === undefined) {
        fail(`bundle 目标的 manifest 没有 dsh.bundle：${real}`)
      }
      // 产物存在性：lib 出库后，漏构建会在这里显式报错（而不是等 boot 时的 plugin.log）。
      // 纯配置 bundle（聚合形态，无 main）走 '.' 目录判定 = 形同虚设但无害。
      const mainFile = typeof target.main === 'string' ? target.main : '.'
      if (!existsSync(join(real, mainFile))) fail(`入口产物缺失：${join(real, mainFile)}\n  构建没跑成？在本仓 pnpm build 后重试`)
    } else {
      // insert 插件：故意没有 dsh.bundle（bundle patch 挂载），查真正被 import 的入口
      // 产物（exports["."] 与 exports["./client"]），把「静默消失」变成显式报错
      if (target.dsh?.bundle !== undefined) {
        fail(`insert 插件目标却声明了 dsh.bundle（进 bundles 名单会双重挂载）：${real}\n  要么删掉 dsh.bundle 走 patch insert，要么把它当 bundle 目标管理`)
      }
      const entryOf = (e) => (typeof e === 'string' ? e : e?.default)
      const dotFile = entryOf(target.exports?.['.'])
      if (!dotFile) fail(`insert 插件缺 exports["."]（运行时入口）：${real}`)
      if (!existsSync(join(real, dotFile))) fail(`入口产物缺失：${join(real, dotFile)}\n  构建没跑成？在本仓 pnpm build 后重试`)
      const clientFile = entryOf(target.exports?.['./client'])
      if (clientFile && !existsSync(join(real, clientFile))) fail(`client 入口产物缺失：${join(real, clientFile)}（构建不完整？）`)
    }
    const typert = target.exports?.['./typert']
    if (typert) {
      const typertFile = typeof typert === 'string' ? typert : typert.default
      if (!existsSync(join(real, typertFile))) fail(`typert 产物缺失：${join(real, typertFile)}（构建不完整？）`)
    }
    // 公开类型子路径（full 形态）：typert.remote-client.d.ts 从 ./types import 边界
    // 类型，产物缺失 = remote-client 契约的类型链断裂（build 的 tsc 段没跑成）
    const types = target.exports?.['./types']
    if (types) {
      const typesFile = typeof types === 'string' ? types : types.types
      if (typesFile && !existsSync(join(real, typesFile))) fail(`公开类型子路径产物缺失：${join(real, typesFile)}（build 的 tsc 段没跑成？）`)
    }
    console.log(t.role === 'bundle'
      ? `[profile-add] ✓ 已安装并登记：${t.name} → ${real}（${t.label}）`
      : `[profile-add] ✓ 已安装（insert 插件，不进 bundles 名单）：${t.name} → ${real}（${t.label}）`)
  }
  console.log(`[profile-add]   bundles = ${manifest.dsh.profile.bundles.join(', ') || '(空)'}`)
  console.log('[profile-add] 重启实例一次生效；plugin.log / 装载排查见插件 README')
}

if (isMainEntry(import.meta.url)) main()
