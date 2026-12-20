// create-dsh-plugin :: 生成项目 package.json 的程序化构造
//
// 为什么不用文本模板：package.json 的字段按类型差异大（exports / dsh.client /
// peerDependencies / devDependencies），程序化构造 + JSON.stringify 保证格式合法、
// 字段顺序稳定。数值与形态全部来自实测可运行的参照：
//   · host 形态照 @dreamariner/dsh-web-search-minimax（npm 可发布、git 可安装）；
//   · client / full 的 client 声明照 DSH 官方 decoration 模板（platform / immediately /
//     inject / external 四字段），双端构建形态取自同代外部插件仓的实战沉淀。

import type { PluginType } from './types.ts'

/** DSH 版本锚：与官方打包版 0.3.0-rc.4 对齐（升级时改这里 + tsconfig/模板注释里的版本）。 */
export const DSH_VERSION = '0.3.0-rc.4'

/** DSH 实例管理标准面（@dreamariner/dsh-ctl）的版本锚：生成仓 devDependency 钉
 *  `^该版本`。0.6.0 起 dsh-ctl 包化为本仓 packages/dsh-ctl 成员，不再发模板副本。
 *  **锁步版本**：ctl 与脚手架永远同号（内容耦合高，分开编号只制造漂移认知），发布 =
 *  三处一起改：根 package.json、这里、packages/dsh-ctl/package.json
 *  （tests/render.spec.ts 有三者一致的机械校验）。 */
export const DSH_CTL_VERSION = '0.7.3'

/** schemastery（配置校验）的宿主共享版本：peer 范围 + dev 精确钉（不变式 I1）。
 *  数值 = DSH 0.3.0-rc.4 的 vendor 实况（deepseek-harness/vendor/schemastery 3.20.1），
 *  与同代外部插件仓的实钉一致。 */
const SCHEMASTERY = { peer: '>=3.20.0 <4.0.0-0', dev: '3.20.1' } as const

/** @deepseek-ai/cordis（Context 类型来源）：dev 精确钉（类型源）。
 *  数值 = DSH 0.3.0-rc.4 的 vendor 实况（deepseek-harness/vendor/cordis 4.2.1）。 */
const CORDIS_DEV = '4.2.1'

export interface ManifestInput {
  packageName: string
  pluginId: string
  description: string
  type: PluginType
  /** 项目名（根壳 manifest 名的来源）；缺省 = pluginId。与包名解耦：
   *  多插件项目的项目名一般不该是第一个插件的名字。 */
  projectName?: string
  /** 署名（manifest author；市场索引展示字段，生成器无兜底）。缺省省略。 */
  author?: string
  /** 主页（manifest homepage，http(s)；市场索引展示字段）。缺省省略。 */
  homepage?: string
  /** 仓库网页 URL（已归一化 https；市场索引展示字段）。缺省省略。 */
  repository?: string
  /** 仓库内包目录（workspace 布局 = packages/<id>，让市场索引定位仓内子目录；
   *  single = 仓根，不带 directory）。由 render 层按布局给出。 */
  repositoryDirectory?: string
}

/** 仓库布局按形态走，不按假设走：
 *  - full → workspace：typert 生成器结构性要求「被分析的包位于 <root>/packages/ 下」
 *    （loadRegistrations 的 isWithin 检查），协议声明源 submodule 也要仓库级挂载点；
 *  - host / client → single：根 = 插件包。绝大多数插件是单仓单插件，单包让
 *    npm / git / dsh CLI 三条安装路都一步到位，也没有根壳与包名的认知负担。
 *  跨形态升级（host 仓长出 full 插件等）用 create --dir 重排，profile 旧装法自动迁移。 */
export function layoutOf(type: PluginType): 'workspace' | 'single' {
  return type === 'full' ? 'workspace' : 'single'
}

/**
 * 按 layout 生成 manifest：
 *  - workspace：{ root（private 壳）, plugin（packages/<id>/）}
 *  - single：{ root = 插件包 manifest 本身 }（plugin 字段无意义，置 null）
 */
export function buildManifests(input: ManifestInput): { root: Record<string, unknown>; plugin: Record<string, unknown> | null } {
  if (layoutOf(input.type) === 'single') {
    return { root: buildSingleManifest(input), plugin: null }
  }
  return { root: buildRootManifest(input), plugin: buildPackageManifest(input) }
}

/** workspace 根壳：private 壳，scripts 以 -r 递归转发（插件数无关），测试与类型检查在根。 */
function buildRootManifest(input: ManifestInput): Record<string, unknown> {
  const { type } = input
  // 根壳名跟项目名不跟包名。命名规则：
  //   缺省（项目名 = 插件 id）→ `<id>-workspace`：与 packages/<id>/ 的插件包区分开；
  //   显式 --project-name 且 ≠ 插件 id → 裸项目名：名字本身已无歧义，后缀反而累赘。
  // 根壳是 private 的，不发布，无 scope 语义。
  const custom = input.projectName !== undefined && input.projectName !== input.pluginId
  const projectName = custom ? input.projectName : `${input.projectName ?? input.pluginId}-workspace`
  return {
    name: projectName,
    private: true,
    version: '0.1.0',
    type: 'module',
    packageManager: 'pnpm@11.7.0',
    // 版本锚（机器可读真相源）：scripts/dsh-ctl.mjs 的版本门启动时拿它对账官方打包版
    // CFBundleShortVersionString；升级 DSH 时随 DSH_VERSION 锚一起更新。
    dshVersion: DSH_VERSION,
    scripts: {
      // -r = 递归全部 workspace 成员：add 新插件后无需改根壳
      build: 'pnpm -r build',
      // dev 编排走标准件：per 包 watch lanes（组合 tsdown + 独立 types 工程）+
      // 删除检测与陈旧产物清理（clean: false 纪律下的必要兜底）
      dev: 'dsh-ctl dev',
      // 一条命令装进 DSH profile：装包 + 登记 bundles + 自检（desktop profile 无官方 reconcile）
      'profile:add': 'dsh-ctl profile-add',
      // DSH 实例管理（@dreamariner/dsh-ctl 的 bin，pnpm 自动链；探针目标 / 仓库根由该包
      // 运行时发现，仓库侧不再持有副本）
      'dsh:start': 'dsh-ctl start',
      'dsh:restart': 'dsh-ctl restart',
      'dsh:stop': 'dsh-ctl stop',
      'dsh:status': 'dsh-ctl status',
      'dsh:probe': 'dsh-ctl probe',
      // 项目级 hmr（dsh-ctl 子命令）：注册全部插件包 lib/，一仓一 hmr
      ...(type === 'host' || type === 'full' ? { 'dev:hmr': 'dsh-ctl dev-hmr' } : {}),
      // prepare：发布打包（pack / publish）时驱动全部插件包构建进 tarball
      prepare: 'pnpm -r build',
      // full：协议声明源 preinstall 硬守卫（住仓根：发布包不走这里，也不会崩）
      ...(type === 'full' ? { preinstall: 'node scripts/ensure-protocol.mjs' } : {}),
      test: 'vitest run',
      'test:watch': 'vitest',
      typecheck: 'tsc --noEmit -p tsconfig.json',
    },
    devDependencies: {
      '@dreamariner/dsh-ctl': `^${DSH_CTL_VERSION}`,
      '@types/node': '^24',
      typescript: '^5.9',
      vitest: '^5.0.3',
    },
  }
}

/** 插件包 manifest（workspace 布局：packages/<id>/）。 */
export function buildPackageManifest(input: ManifestInput): Record<string, unknown> {
  const { type, packageName, pluginId, description } = input

  const hasClient = type === 'client' || type === 'full'
  const hasHost = type === 'host' || type === 'full'
  const hasTypert = type === 'full'

  const exports: Record<string, unknown> = {
    '.': './lib/index.js',
    ...(hasClient ? { './client': './lib/client.js' } : {}),
    // 展示元数据的导出面（官方 host-plugin checklist 必查项：Plugin Manager 与
    // Settings 在不激活插件时经 exports 读取 locale 的 meta 与 icon）
    './locale/*.json': './locale/*.json',
    './icon': './icon.svg',
    './package.json': './package.json',
  }
  if (hasTypert) {
    // typert 生成器的独立 emit 产物（不进 bundle）：host 面给宿主装配 wire codec，
    // remote-client 面给浏览器半边做类型化 RPC（TypertRemoteNamespaceMap 模块增强）。
    exports['./typert'] = { types: './lib/typert.host.d.ts', default: './lib/typert.host.js' }
    exports['./remote'] = { types: './lib/typert.remote-client.d.ts', default: './lib/typert.remote-client.js' }
    // 公开非根类型子路径：typert 生成器要求 Remote 边界引用的 workspace 类型从
    // 这里导出（"." 与 ./typert、./remote 均不计入），生成的 remote-client 契约
    // d.ts 从这里 import。types 由 build 的 tsc 段（tsconfig.types.json）emit，
    // default 是 tsdown host 段出的空壳（src/types.ts 只有 export type，运行期零副作用）
    exports['./types'] = { types: './lib/types/types.d.ts', default: './lib/types.js' }
  }

  const dsh: Record<string, unknown> = { bundle: { patch: './cordis.patch.yml' } }
  if (hasClient) {
    // 官方 decoration 模板同款字段：platform 指渲染面；immediately = 启动即装载；
    // external = 非 baseline 运行时 import 的模块表请求清单（demo 只用 react 系 baseline，故空）。
    dsh.client = { platform: 'web', immediately: true, inject: [], external: [] }
  }

  const dependencies: Record<string, string> | undefined = hasTypert ? { zod: '^4.6.6' } : undefined

  const peerDependencies: Record<string, string> | undefined = hasHost
    ? {
        '@deepseek-ai/schemastery': SCHEMASTERY.peer,
        ...(hasTypert ? { '@deepseek-ai/dsh-typert-protocol': `>=${DSH_VERSION} <0.4.0-0` } : {}),
      }
    : undefined

  const devDependencies: Record<string, string> = {
    // 工具面（tsdown 配置引用 manifest-deps 子路径；包 prepare 跑 dsh-ctl sync-pack-docs）
    '@dreamariner/dsh-ctl': `^${DSH_CTL_VERSION}`,
    '@types/node': '^24',
    'js-yaml': '^4.1.0',
    tsdown: '^0.22.2',
    typescript: '^5.9',
    vitest: '^5.0.3',
  }
  if (hasHost) {
    // host 半边源码 import type { Context }：cordis 是类型源，dev 精确钉 checkout 同版
    devDependencies['@deepseek-ai/cordis'] = CORDIS_DEV
    // Config schema 用 schemastery：与宿主共享实例 → peer + dev 双声明（不变式 I1）
    devDependencies['@deepseek-ai/schemastery'] = SCHEMASTERY.dev
  }
  if (hasTypert) {
    // 生成器（typertPlugin 的来源）与协议包类型源：dev 精确钉 checkout 同版。
    // ⚠ 协议包 devDep 必须是裸精确版本（不带 ^ ~）：放宽成范围会让 packages/protocol
    // 的 -vendor.0 版本变成合法候选，运行期可能被链到没有产物的 vendor 副本。
    devDependencies['@deepseek-ai/dsh-typert-generator'] = DSH_VERSION
    devDependencies['@deepseek-ai/dsh-typert-protocol'] = DSH_VERSION
  }
  if (hasClient) {
    // react 从宿主浏览器模块表供给（构建外置）；本体与类型只服务本地 typecheck。
    // 数值对齐 DSH 0.3.0-rc.4（ui-react 包 react ^19.3.1、仓根 @types/react ~19.3.2）；
    // React 19 类型没有全局 JSX 命名空间，组件返回类型写 React.JSX.Element。
    devDependencies['react'] = '^19.3.1'
    devDependencies['@types/react'] = '~19.3.2'
  }

  // 插件包不带 scripts/ 目录：hmr（项目级一仓一份）、依赖策略、文档同步都住根
  // scripts/，经相对路径引用。preinstall 守卫（full）上移根壳：发布包的 tarball
  // 没有 scripts/，preinstall 跟包走会在安装期 MODULE_NOT_FOUND（实测踩过），且
  // 发布包本就不需要协议声明源（运行期走 npm 协议包）
  //
  // 有 client 半边的形态（client / full）：build 按序两段
  //   （tsdown --config tsdown.host.config.ts && tsdown --config tsdown.client.config.ts）
  //   · full：client 段要内联 host 段**当轮**生成的 lib/typert.remote-client.js
  //     （typertPlugin 在 host 段构建时生成 wire 契约）→ 并行跑 = client 内联上一轮的
  //     旧契约（remote.ts 方法增删后客户端与宿主对不上），fresh clone 甚至解析不到
  //   · client：两段互不依赖，但同样按序跑，交付产物确定
  // 只有 host 半边：单配置一条命令。
  // tsdown.config.ts（两段组合）只给 `pnpm dev` 的 watch 用。
  const scripts: Record<string, string> = hasClient
    ? {
        // full：末段 tsc emit lib/types/**（exports['./types'] 的 types 指向）；
        // typert.remote-client.d.ts 从 ./types 子路径 import 边界类型，缺这段 =
        // remote-client 契约的类型链断裂（活体仓 notify / image-design 均有三段）
        build: hasTypert
          ? 'tsdown --config tsdown.host.config.ts && tsdown --config tsdown.client.config.ts && tsc -p tsconfig.types.json'
          : 'tsdown --config tsdown.host.config.ts && tsdown --config tsdown.client.config.ts',
        // dev 编排走标准件（types watch + 删源清理在包级同样成立）
        dev: 'dsh-ctl dev',
        // pack / publish 两路都会跑 prepare：构建后从仓根同步 README/LICENSE
        // （npm 只自动收录包目录内的这两件）
        prepare: 'pnpm run build && dsh-ctl sync-pack-docs',
      }
    : {
        build: 'tsdown',
        dev: 'dsh-ctl dev',
        // pack / publish 两路都会跑 prepare：构建后从仓根同步 README/LICENSE
        // （npm 只自动收录包目录内的这两件）
        prepare: 'tsdown && dsh-ctl sync-pack-docs',
      }
  // test / typecheck 由 workspace 根壳承载（根 vitest 与根 tsconfig 覆盖全部插件包）

  // typert 生成器硬性校验：files 必须显式包含它要 emit 的产物文件
  // （缺一项构建期直接报「package files must include lib/typert.host.js」）。
  // 0.2.2-rc.2 起生成器额外要求 remote-client 的 declaration map 入列
  // （生成的 d.ts 带 sourceMappingURL，map 随包发行供安装态导航）。
  const files: string[] = hasTypert
    ? ['lib', 'lib/typert.host.js', 'lib/typert.host.d.ts', 'lib/typert.remote-client.js', 'lib/typert.remote-client.d.ts', 'lib/typert.remote-client.d.ts.map', 'cordis.patch.yml', 'locale', 'icon.svg', 'README.md', 'LICENSE']
    : ['lib', 'cordis.patch.yml', 'locale', 'icon.svg', 'README.md', 'LICENSE']

  // 市场索引展示三字段（官方 plugin-market-generator 收录时读取且无兜底）。
  // repository 用 npm 对象形态：workspace 布局的包住 packages/<id>/，directory
  // 让生成器定位仓内子目录（格式要求相对 POSIX 目录）；single = 仓根，不带。
  const repository = input.repository === undefined
    ? undefined
    : {
        type: 'git',
        url: input.repository,
        ...(input.repositoryDirectory !== undefined ? { directory: input.repositoryDirectory } : {}),
      }

  return {
    name: packageName,
    description,
    version: '0.1.0',
    type: 'module',
    main: './lib/index.js',
    exports,
    files,
    scripts,
    keywords: ['dsh', 'deepseek-harness', 'cordis', pluginId],
    license: 'Apache-2.0',
    ...(input.author !== undefined ? { author: input.author } : {}),
    ...(input.homepage !== undefined ? { homepage: input.homepage } : {}),
    ...(repository !== undefined ? { repository } : {}),
    publishConfig: { access: 'public' },
    engines: { dsh: `>=${DSH_VERSION} <0.4.0-0` },
    dsh,
    ...(peerDependencies !== undefined ? { peerDependencies } : {}),
    ...(dependencies !== undefined ? { dependencies } : {}),
    devDependencies,
  }
}

/** single 布局（host / client）：根 = 插件包。在插件 manifest 上补齐原先由根壳
 *  承载的部分（packageManager 钉版、test / typecheck），prepare 不再需要
 *  sync-pack-docs（根 = 包，npm 自动收录 README / LICENSE）。 */
export function buildSingleManifest(input: ManifestInput): Record<string, unknown> {
  const base = buildPackageManifest(input) as Record<string, any>
  return {
    ...base,
    packageManager: 'pnpm@11.7.0',
    // 版本锚（机器可读真相源）：single 布局根 = 包，字段落在本 manifest；
    // dsh-ctl 的版本门启动时拿它对账官方打包版。
    dshVersion: DSH_VERSION,
    scripts: {
      ...base.scripts,
      // hmr 原是 workspace 根壳的脚本，single 布局下由本包承载
      ...(input.type === 'host' ? { 'dev:hmr': 'dsh-ctl dev-hmr' } : {}),
      prepare: base.scripts.build, // 根 = 包：构建即发布产物（README / LICENSE 由 npm 自动收录）
      'profile:add': 'dsh-ctl profile-add',
      // DSH 实例管理（@dreamariner/dsh-ctl 的 bin，同 workspace 根壳）
      'dsh:start': 'dsh-ctl start',
      'dsh:restart': 'dsh-ctl restart',
      'dsh:stop': 'dsh-ctl stop',
      'dsh:status': 'dsh-ctl status',
      'dsh:probe': 'dsh-ctl probe',
      test: 'vitest run',
      'test:watch': 'vitest',
      typecheck: 'tsc --noEmit -p tsconfig.json',
    },
    devDependencies: {
      ...base.devDependencies,
      '@dreamariner/dsh-ctl': `^${DSH_CTL_VERSION}`,
    },
  }
}

/** 人读名（locale 的 meta.title 用）从包名推导：@scope/dsh-foo-bar → foo-bar。 */
export function titleOf(pluginId: string): string {
  return pluginId
}
