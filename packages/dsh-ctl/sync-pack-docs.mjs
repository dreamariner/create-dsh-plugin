// @dreamariner/dsh-ctl :: sync-pack-docs.mjs — 工具面子命令：把仓根 README / LICENSE 同步进插件包目录
//
// npm 只在「包目录内」自动收录 README 与 LICENSE：workspace 布局下这两份文件住在
// 仓根，不拷贝就进不了 tarball（npm 页面没文档、license 字段没有文本）。
// 挂在各插件包的 prepare（pack / publish / git 安装三条路都会跑），产物被根
// .gitignore 忽略：真源永远在仓根，避免双真源漂移。
//
//   dsh-ctl sync-pack-docs [包目录]    # 缺省 = 当前目录（pnpm 跑包脚本时 cwd = 包目录）
//
// 仓库根发现：从目的地向上找带 pnpm-workspace.yaml 的目录（workspace 布局标记；
// 单包布局不使用本工具：根即包，npm 自动收录）。
// 0.6.0 起经 `dsh-ctl sync-pack-docs` 路由；本文件保留直跑能力（isMainEntry 守卫）。
import { copyFileSync, existsSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import { isMainEntry } from './cli.mjs'

/** @param argv 路由态 = 子命令之后的 rest；直跑态缺省 = process.argv.slice(2)。 */
export function main(argv = process.argv.slice(2)) {
  const pkgDir = resolve(argv[0] ?? process.cwd())

  // 仓库根发现：从包目录向上找 pnpm-workspace.yaml（找不到 = 目的地不在 workspace 仓里，
  // 本工具不服务这种布局，显式报错而不是猜）。锚必须是调用方 cwd / 包目录，不是本脚本
  // 自身位置：bin 经 node_modules/.bin symlink 解析后 realpath 在 dsh-ctl 包里，
  // 从那里向上找会指到 create-dsh-plugin 仓的 workspace 根。
  function workspaceRoot(start) {
    let dir = resolve(start)
    for (let i = 0; i < 8; i++) {
      if (existsSync(join(dir, 'pnpm-workspace.yaml'))) return dir
      const parent = dirname(dir)
      if (parent === dir) break
      dir = parent
    }
    return undefined
  }

  const fail = (msg) => {
    console.error(`[sync-pack-docs] ✗ ${msg}`)
    process.exit(1)
  }

  const root = workspaceRoot(pkgDir)
  if (root === undefined) fail(`从 ${pkgDir} 向上找不到 pnpm-workspace.yaml（本工具只服务 workspace 布局）`)

  // ⚠ 目的地只许是 packages/ 下的目录：cwd 误定时的最坏情况是把仓根 README 当目的地
  // 覆盖掉（真源自毁）。越界即硬错误，宁可失败也不写错地方。
  const packagesDir = join(root, 'packages')
  if (!pkgDir.startsWith(packagesDir + sep)) {
    console.error(`[sync-pack-docs] 目的地 ${pkgDir} 不在 ${packagesDir} 下（仓根是只读真源），拒绝复制`)
    process.exit(1)
  }
  if (pkgDir === packagesDir || !existsSync(join(pkgDir, 'package.json'))) {
    console.error(`[sync-pack-docs] 目的地 ${pkgDir} 不是插件包目录（缺 package.json）`)
    process.exit(1)
  }

  for (const name of ['README.md', 'LICENSE']) {
    const src = join(root, name)
    if (existsSync(src)) copyFileSync(src, join(pkgDir, name))
  }
  console.log(`[sync-pack-docs] ✓ 已同步仓根 README / LICENSE → ${pkgDir}`)
}

if (isMainEntry(import.meta.url)) main()
