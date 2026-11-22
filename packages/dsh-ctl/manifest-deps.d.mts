// @dreamariner/dsh-ctl :: manifest-deps.mjs 的声明面（JSDoc 实现住 manifest-deps.mjs）。
//
// 为什么必须是 .d.mts 手写伴生文件而不是 tsdown emit：本包零构建（源码直发，
// files 即源文件），且 TS 对 `@dreamariner/dsh-ctl/manifest-deps` 子路径的解析
// 在 exports map 指向 .mjs 时找的是同名的 .d.mts——没有它，消费方（生成仓的
// import-guard / ts-syntax 等护栏 spec）在 `tsc --noEmit` 下 TS7016
// （implicitly has an 'any' type），根 typecheck 直接红。

/** 包 manifest（package.json 解析结果；这里只声明护栏关心的字段，其余随 json 原样）。 */
export interface Manifest {
  name?: string
  main?: string
  peerDependencies?: Record<string, string>
  dependencies?: Record<string, string>
  devDependencies?: Record<string, string>
  dsh?: {
    bundle?: { patch?: string }
    probeTargets?: string[]
    client?: { external?: string[] } & Record<string, unknown>
  } & Record<string, unknown>
  [key: string]: unknown
}

/** 读一个包的 manifest（package.json）。 */
export function readManifest(pkgDir: string): Manifest

/** peer 依赖名：宿主供给，运行期外置，必须与宿主是**同一实例**。 */
export function peersOf(manifest: Manifest): string[]

/** 运行期依赖名：插件自带，构建期内联进产物。 */
export function depsOf(manifest: Manifest): string[]

/** devDependency 名：只许 `import type`（源码护栏强制）。 */
export function devDepsOf(manifest: Manifest): string[]

/** host 半边的 tsdown `deps` 三件套：neverBundle = peers；alwaysBundle = 非 peers
 *  且非 node 内建；onlyImport = peers ∪ dependencies。 */
export function hostDeps(manifest: Manifest): {
  neverBundle: string[]
  alwaysBundle: (specifier: string) => boolean
  onlyImport: string[]
}

/** 某个包在某一半边允许出现的裸导入集合（源码护栏用）：host = peers ∪ dependencies；
 *  client 额外放行模块表清单（clientExternals，宿主渲染进程供给）。 */
export function runtimeAllowed(manifest: Manifest, half: 'host' | 'client', clientExternals?: string[]): string[]
