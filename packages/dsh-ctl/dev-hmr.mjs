#!/usr/bin/env node
// @dreamariner/dsh-ctl :: dev-hmr.mjs — 工具面子命令：项目级 hmr 接线，把本仓的 lib/ 注册进本机 DSH 的 hmr watch 根
//
// 用途：开发时「保存 → pnpm dev 重建 → 实例内热重载（免重启、PID 不变）」。
//   dsh-ctl dev-hmr            注册本仓的 lib 目录（幂等；add 新插件后重跑一次即可）
//   dsh-ctl dev-hmr --remove   注销本仓的全部注册
//
// 布局自适应：workspace 布局注册 packages/*/lib；单包布局（根即插件包）注册根 lib/，
// 并同时认旧布局的 packages/*/lib 条目（历史注册重跑一次即清）。仓库根从 cwd 向上
// 发现（锚：带 dshVersion / dsh 字段的 manifest，与 dsh-ctl 同一约定；--root 可覆盖）。
//
// 机制：DSH 的 hmr 行住在本机 home patch（$DSH_HOME/cordis.patch.yml，机器本地产物，
// 不进任何 git）。本工具只往该行 config.root 数组里增删**本仓**的 lib 绝对路径，
// 不触碰 root 里的其它行（各家脚本互不干扰、各自管理自己的行）。
// 变更 watch 根需重启实例一次生效；之后的改动随 pnpm dev 重建即时热重载。
//
// 固有限制（DSH hmr 机制）：只认 change 事件（删除文件不触发 reload）、实例启动
// 窗口内的改动被丢弃、macOS FSEvents 注册窗口。client 半边不用注册：DSH 的
// client-hmr 自动盯着 lib/client.js（若存在），重建即热替换。
//
// js-yaml 借用：零依赖红线（dependencies 恒空），本工具从**宿主仓**借 js-yaml
// （单包布局它就是根 devDep；workspace 布局根壳没有它，回落扫各插件包，脚手架
// 生成的仓两者必有其一）。解析成功 ≠ 可用（js-yaml 5 没有 Type 构造器），按能力
// 校验挑选。缺了显式报错指路，绝不自己带依赖。
// 0.6.0 起经 `dsh-ctl dev-hmr` 路由；本文件保留直跑能力（isMainEntry 守卫）。
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, sep } from 'node:path'
import { homedir } from 'node:os'
import { repoRoot, isMainEntry, hostYaml, dshYamlSchema } from './cli.mjs'

/** @param argv 路由态 = 子命令之后的 rest；直跑态缺省 = process.argv.slice(2)。 */
export function main(argv = process.argv.slice(2)) {
  const repo = repoRoot()
  const packagesDir = join(repo, 'packages')
  const remove = argv.includes('--remove')
  const dshHome = process.env.DSH_HOME || join(homedir(), '.dsh')
  const homePatch = join(dshHome, 'cordis.patch.yml')

  const packageDirs = existsSync(packagesDir)
    ? readdirSync(packagesDir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => join(packagesDir, e.name))
    : []
  // 本仓的 lib 目录集合（存在的才算：没构建的包注册了也没有产物可热重载）。
  // workspace 布局扫 packages/*/lib；单包布局（根即插件包，无 packages/）用根 lib/。
  const libDirs = existsSync(packagesDir)
    ? packageDirs.filter((d) => existsSync(join(d, 'lib'))).map((d) => join(d, 'lib'))
    : existsSync(join(repo, 'lib'))
      ? [join(repo, 'lib')]
      : []

  if (!remove && libDirs.length === 0) {
    console.error('[dev-hmr] 没有可注册的 lib/（packages/*/lib 或根 lib/）:先构建一次：pnpm build')
    process.exit(1)
  }

  // js-yaml 借用与方言 schema 走 cli.mjs 的共享实现（hostYaml 按能力校验挑选，
  // dshYamlSchema 是 !!js 表达式透传：读占位、写还原、逐字节保真）
  const yaml = hostYaml(repo)
  if (!yaml) {
    console.error('[dev-hmr] 缺 js-yaml 依赖:先 pnpm install')
    process.exit(1)
  }
  const PATCH_SCHEMA = dshYamlSchema(yaml)

  let rows = []
  if (existsSync(homePatch)) {
    const loaded = yaml.load(readFileSync(homePatch, 'utf8'), { schema: PATCH_SCHEMA })
    rows = Array.isArray(loaded) ? loaded : []
  }
  let hmr = rows.find((r) => r && r.id === 'hmr')
  if (!hmr) {
    hmr = { id: 'hmr', config: { root: [] } }
    rows.push(hmr)
  }
  hmr.config ??= {}
  if (hmr.config.root !== undefined && !Array.isArray(hmr.config.root)) {
    // root 若被写成 !!js 表达式（非数组），覆盖它会静默抹掉表达式:宁可失败
    console.error('[dev-hmr] hmr 行的 config.root 不是数组（可能是 !!js 表达式），为避免覆盖请手工处理')
    process.exit(1)
  }
  if (!Array.isArray(hmr.config.root)) hmr.config.root = []

  // 本工具家族的管理范围：本仓的 lib 条目（别的仓 / 别家工具的行不动）。
  // 根 lib 分支服务单包布局；packages/*/lib 分支服务 workspace 布局，同时承担
  // 旧布局注册项的识别与清理（单包仓的 packages/ 已不存在，历史条目重跑即清）。
  const rootLibDir = join(repo, 'lib')
  const isOurs = (r) => typeof r === 'string' && (
    r === rootLibDir
    || (r.startsWith(packagesDir + sep) && r.endsWith(sep + 'lib'))
  )
  const oursBefore = hmr.config.root.filter(isOurs)

  if (remove) {
    hmr.config.root = hmr.config.root.filter((r) => !isOurs(r))
  } else {
    // 先清掉本仓已失效的条目（包被删 / lib 被清），再补齐现存集合
    hmr.config.root = hmr.config.root.filter((r) => !isOurs(r) || libDirs.includes(r))
    for (const dir of libDirs) {
      if (!hmr.config.root.includes(dir)) hmr.config.root.push(dir)
    }
  }

  const oursAfter = hmr.config.root.filter(isOurs)
  writeFileSync(homePatch, `${yaml.dump(rows, { schema: PATCH_SCHEMA, lineWidth: -1 })}\n`)

  if (remove) {
    console.log(oursBefore.length > 0
      ? `[dev-hmr] 已注销 ${oursBefore.length} 个注册（本仓 lib/；重启实例生效）`
      : '[dev-hmr] 本来就未注册，无需操作')
  } else {
    const added = oursAfter.filter((r) => !oursBefore.includes(r)).length
    const summary = oursAfter.map((r) => r.slice(repo.length + 1)).join(', ')
    console.log(added > 0
      ? `[dev-hmr] 已注册 ${added} 个 watch 根：${summary}\n[dev-hmr] 重启实例一次生效；之后 pnpm dev 的重建即热重载（PID 不变）`
      : `[dev-hmr] 已在 hmr watch 根中（幂等，未改动）：${summary}`)
  }
}

if (isMainEntry(import.meta.url)) main()
