// 脚手架自测：三种类型各渲染一份到临时目录，断言文件清单、manifest 形态与占位符无残留。
// 这是「模板矩阵没断链」的最低保障：新增模板文件不进 plan、占位符改名不同步，
// 在这里第一时间红。
//
// 布局按形态走：full → workspace（根壳 + packages/<id>/，typert 硬约束）；
// host / client → single（根即插件包，安装一步到位）。add 只面向 workspace 仓。
import { describe, expect, it } from 'vitest'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildPlan, buildPluginPlan, buildRootPlan, PLACEHOLDERS, renderPluginPackage, renderProject, substitutionsOf } from '../src/render.ts'
import { buildManifests, buildPackageManifest, layoutOf, DSH_VERSION, DSH_CTL_VERSION } from '../src/manifest.ts'
import { wireHostFaceConfig } from '../src/finalize.ts'
import type { PluginType, ScaffoldOptions } from '../src/types.ts'

const TYPES: PluginType[] = ['host', 'client', 'full']

/** 产物里残留的双下划线 token：只允许 DSH 的 __ModuleLoader__（浏览器模块表加载器，
 *  不是占位符）。用通用形状扫：名单之外的漏网占位符也抓得到（旧写法只查名单内的
 *  13 个，漏改替换正则时产物里会留着一个没被替换的 `__X__` 而测试照样绿）。 */
function residualPlaceholders(text: string): string[] {
  return [...text.matchAll(/__[A-Za-z0-9_]+__/g)].map((m) => m[0]).filter((t) => t !== '__ModuleLoader__')
}

function fakeOpts(type: PluginType, over: Partial<ScaffoldOptions> = {}): ScaffoldOptions {
  return {
    command: 'create',
    packageName: '@acme/dsh-demo',
    pluginId: 'dsh-demo',
    title: 'demo',
    description: 'demo 插件',
    type,
    targetDir: '',
    install: false,
    git: false,
    ...over,
  }
}

// ── single 布局（host / client）：根 = 插件包 ──────────────────────────────
const DOCS = ['docs/issues/AGENTS.md', 'docs/issues/_template.md', 'docs/wiki/00-变更日志.md']
const SINGLE_ROOT = ['.gitignore', 'README.md', 'AGENTS.md', ...DOCS, 'LICENSE', 'vitest.config.ts']
const SINGLE_ROOT_HOST = [...SINGLE_ROOT]
// ── workspace 布局（full）：根壳 + 项目共用脚本 ─────────────────────────────
const WORKSPACE_ROOT = [
  '.gitignore', 'README.md', 'AGENTS.md', ...DOCS, 'LICENSE', 'pnpm-workspace.yaml', 'tsconfig.json', 'vitest.config.ts',
  'tsconfig.host.json', 'scripts/ensure-protocol.mjs',
]

/** 插件包文件清单（single 落根，workspace 落 packages/<id>/；不含 package.json：
 *  manifest 程序化写，不进 plan）。 */
function expectedPluginFiles(type: PluginType): string[] {
  const common = ['tsconfig.json', 'cordis.patch.yml', 'locale/en.json', 'locale/zh.json', 'icon.svg', 'tests/setup.ts', 'tests/import-guard.spec.ts']
  // 有 client 半边（client / full）：两段构建拆三份配置（host 段 / client 段 / 组合仅 dev watch）
  const tsdown = type === 'host'
    ? ['tsdown.config.ts']
    : ['tsdown.host.config.ts', 'tsdown.client.config.ts', 'tsdown.config.ts']
  const host = ['src/index.ts', 'src/config.ts']
  const client = ['src/client/index.tsx', 'tests/client-boundary.spec.ts']
  const typert = ['tsconfig.typert.json', 'tsconfig.types.json', 'src/remote.ts', 'src/contract.ts', 'src/types.ts', 'tests/protocol-vendor.spec.ts', 'tests/typert-face-install.spec.ts']
  if (type === 'host') return [...common, ...tsdown, ...host, 'tests/bundle-shape.spec.ts']
  if (type === 'client') return [...common, ...tsdown, 'src/index.ts', ...client, 'tests/bundle-shape.spec.ts']
  return [...common, ...tsdown, ...host, ...client, ...typert, 'tests/bundle-shape.spec.ts']
}

function rootFilesOf(type: PluginType): string[] {
  if (layoutOf(type) === 'single') return type === 'host' ? SINGLE_ROOT_HOST : SINGLE_ROOT
  return WORKSPACE_ROOT
}

function render(type: PluginType): { dir: string; count: number } {
  const dir = mkdtempSync(join(tmpdir(), `create-dsh-plugin-test-${type}-`))
  const count = renderProject(fakeOpts(type, { targetDir: dir }))
  return { dir, count }
}

describe('模板矩阵（布局按形态走）', () => {
  for (const type of TYPES) {
    const single = layoutOf(type) === 'single'
    const pluginDir = single ? '.' : 'packages/dsh-demo'

    it(`${type}：计划与实际产出一致`, () => {
      const plan = buildPlan(type, 'dsh-demo').map((f) => f.to).sort()
      const plugin = expectedPluginFiles(type).map((f) => `${pluginDir === '.' ? '' : 'packages/dsh-demo/'}${f}`)
      // package.json 是程序化写的，不进 plan
      expect(plan).toEqual([...rootFilesOf(type), ...plugin].sort())
    })

    it(`${type}：渲染无占位符残留、manifest 形态正确`, () => {
      const { dir, count } = render(type)
      try {
        const all = [...rootFilesOf(type), ...expectedPluginFiles(type).map((f) => `${pluginDir === '.' ? '' : 'packages/dsh-demo/'}${f}`)]
        expect(count).toBe(all.length + (single ? 1 : 2)) // + manifest：single 一份（根），workspace 两份

        for (const rel of all) {
          if (rel.endsWith('LICENSE')) continue
          const text = readFileSync(join(dir, rel), 'utf8')
          expect(residualPlaceholders(text), `${rel} 有占位符残留`).toEqual([])
          expect(text.match(/<!--#if/), `${rel} 有未处理的条件块`).toBeNull()
        }

        const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
        expect(manifest.packageManager).toBe('pnpm@11.7.0')
        expect(manifest.dshVersion).toBe(DSH_VERSION) // 版本锚：dsh-ctl 版本门的对账源
        // 0.6.0 起 dsh-ctl 包化：不再渲染 scripts/dsh-ctl.mjs 副本，改 devDependency + bin
        expect(manifest.devDependencies['@dreamariner/dsh-ctl']).toBe(`^${DSH_CTL_VERSION}`)

        if (single) {
          // 根 = 插件包：名字就是包名，可发布（无 private），测试/类型检查本仓承载
          expect(manifest.name).toBe('@acme/dsh-demo')
          expect(manifest.private).toBeUndefined()
          expect(manifest.scripts.build).toBe(type === 'host'
            ? 'tsdown'
            : 'tsdown --config tsdown.host.config.ts && tsdown --config tsdown.client.config.ts')
          expect(manifest.scripts.prepare).toBe(manifest.scripts.build) // 根=包：构建即发布产物
          expect(manifest.scripts.dev).toBe('dsh-ctl dev')
          expect(manifest.scripts.test).toBe('vitest run')
          expect(manifest.scripts.typecheck).toBe('tsc --noEmit -p tsconfig.json')
          expect(manifest.scripts['dev:hmr']).toBe(type === 'host' ? 'dsh-ctl dev-hmr' : undefined)
          expect(manifest.scripts['profile:add']).toBe('dsh-ctl profile-add')
          expect(manifest.scripts['dsh:status']).toBe('dsh-ctl status')
          expect(manifest.scripts['dsh:start']).toBe('dsh-ctl start')
          expect(manifest.scripts['dsh:restart']).toBe('dsh-ctl restart')
          expect(existsSync(join(dir, 'scripts/dsh-ctl.mjs')), '不再渲染 dsh-ctl 副本').toBe(false)
          expect(manifest.exports['.']).toBe('./lib/index.js')
          expect(manifest.files).toContain('README.md')
          expect(manifest.dsh.bundle.patch).toBe('./cordis.patch.yml')
          // 单包没有 workspace 基建
          expect(existsSync(join(dir, 'pnpm-workspace.yaml'))).toBe(false)
          expect(existsSync(join(dir, 'packages'))).toBe(false)
          expect(existsSync(join(dir, 'scripts/sync-pack-docs.mjs'))).toBe(false)
          // vitest / tsconfig 是单包版
          expect(readFileSync(join(dir, 'vitest.config.ts'), 'utf8')).toContain("include: ['tests/**/*.spec.ts']")
          const ts = readFileSync(join(dir, 'tsconfig.json'), 'utf8')
          expect(ts).not.toContain('"extends"')
          expect(ts).toContain('"src/**/*.ts"')
          // tsdown 引用本仓 scripts（占位符已按布局替换）；client 构建不用 manifest 派生
          if (type === 'host') expect(readFileSync(join(dir, 'tsdown.config.ts'), 'utf8')).toContain("from '@dreamariner/dsh-ctl/manifest-deps'")
          // README 是单包版：方式二走 package.json 的 profile:add 自定义指令（缺省 link 仓根，无 #path: 子目录形态）
          const readme = readFileSync(join(dir, 'README.md'), 'utf8')
          // gitignore 锚定：裸 lib/ 会任意深度匹配误伤 scripts/lib/ 共享模块
          const gitignore = readFileSync(join(dir, '.gitignore'), 'utf8')
          expect(gitignore).toContain('/lib/')
          expect(gitignore).not.toMatch(/^lib\//m)
          expect(readFileSync(join(dir, 'AGENTS.md'), 'utf8')).toContain('红线')
          expect(readme).toContain('单包布局')
          expect(readme).toContain('pnpm profile:add')
          expect(readme).not.toContain('#path:packages/')
          expect(readme).not.toContain('github:')
          expect(readme).not.toContain('allowBuilds')
          if (type === 'host') {
            expect(manifest.peerDependencies['@deepseek-ai/schemastery']).toBeTypeOf('string')
            expect(manifest.devDependencies['@deepseek-ai/cordis']).toBe('4.2.0')
            expect(manifest.devDependencies['react']).toBeUndefined()
            expect(manifest.exports['./client']).toBeUndefined()
            expect(manifest.dsh.client).toBeUndefined()
          } else {
            expect(manifest.peerDependencies).toBeUndefined()
            expect(manifest.dsh.client.platform).toBe('web')
            expect(manifest.exports['./client']).toBe('./lib/client.js')
            expect(manifest.devDependencies['react']).toBeTypeOf('string')
            const clientCfg = readFileSync(join(dir, 'tsdown.client.config.ts'), 'utf8')
            expect(clientCfg).toContain('EXTERNALS')
            // 发布面不含 src：关掉 sourcemap，否则 map 的 sourcesContent 会把源码
            // （以及内联依赖）打进 npm 包。2026-11-27 实测两个存量仓的 map 达 1.3MB / 4.3MB。
            expect(clientCfg).toMatch(/sourcemap:\s*false/)
            // client 形态的宿主壳也要真构建出来（manifest main / exports['.'] 指向它）
            expect(readFileSync(join(dir, 'tsdown.host.config.ts'), 'utf8')).toContain('hostDeps')
            expect(readFileSync(join(dir, 'tsdown.config.ts'), 'utf8')).toContain('tsdown.host.config.ts')
          }
        } else {
          // workspace：根壳 private、脚本 -r 转发、插件 manifest 在 packages/<id>/
          expect(manifest.name).toBe('dsh-demo-workspace')
          expect(manifest.private).toBe(true)
          expect(manifest.scripts.build).toBe('pnpm -r build')
          expect(manifest.scripts.prepare).toBe('pnpm -r build')
          expect(manifest.scripts.preinstall).toBe('node scripts/ensure-protocol.mjs')
          expect(manifest.exports).toBeUndefined()
          expect(readFileSync(join(dir, 'pnpm-workspace.yaml'), 'utf8')).toContain('packages/*')
          expect(readFileSync(join(dir, 'vitest.config.ts'), 'utf8')).toContain("include: ['packages/*/tests/**/*.spec.ts']")
          expect(readFileSync(join(dir, 'tsconfig.json'), 'utf8')).toContain('"exclude": ["packages/protocol"]')
          expect(readFileSync(join(dir, 'packages/dsh-demo/tsdown.host.config.ts'), 'utf8')).toContain('typertPlugin')
          const wsClientCfg = readFileSync(join(dir, 'packages/dsh-demo/tsdown.client.config.ts'), 'utf8')
          expect(wsClientCfg).toContain('EXTERNALS')
          // 同上：client 段不得开 sourcemap（发布面不含 src）
          expect(wsClientCfg).toMatch(/sourcemap:\s*false/)
          expect(readFileSync(join(dir, 'packages/dsh-demo/tsdown.config.ts'), 'utf8')).toContain('并行跑')

          const plugin = JSON.parse(readFileSync(join(dir, 'packages/dsh-demo/package.json'), 'utf8'))
          expect(plugin.name).toBe('@acme/dsh-demo')
          expect(plugin.private).toBeUndefined()
          // full：build 按序三段（client 产物要内联 host 段当轮生成的 wire 契约；
          // 末段 tsc emit lib/types/**：typert.remote-client.d.ts 从 ./types 子路径
          // import 边界类型，缺了 = remote-client 契约的类型链断裂）
          expect(plugin.scripts.build).toBe('tsdown --config tsdown.host.config.ts && tsdown --config tsdown.client.config.ts && tsc -p tsconfig.types.json')
          expect(plugin.scripts.prepare).toBe('pnpm run build && dsh-ctl sync-pack-docs')
          expect(plugin.scripts.dev).toBe('dsh-ctl dev') // watch lanes + types + prune 走标准件
          expect(plugin.scripts.test).toBeUndefined() // 测试由根壳承载
          expect(plugin.files).toContain('README.md')
          expect(plugin.dsh.bundle.patch).toBe('./cordis.patch.yml')
          expect(plugin.exports['./locale/*.json']).toBe('./locale/*.json')
          expect(plugin.exports['./icon']).toBe('./icon.svg')
          expect(plugin.peerDependencies['@deepseek-ai/dsh-typert-protocol']).toBe('>=0.3.0-rc.1 <0.4.0-0')
          expect(plugin.devDependencies['@deepseek-ai/dsh-typert-protocol']).toBe('0.3.0-rc.1')
          expect(plugin.devDependencies['@deepseek-ai/dsh-typert-generator']).toBe('0.3.0-rc.1')
          // engines.dsh 是宿主装载门（0.3.0 起按它整包拒载）：下界 = 锚，上界挡住下一版的全部预发布
          expect(plugin.engines.dsh).toBe('>=0.3.0-rc.1 <0.4.0-0')
          expect(plugin.devDependencies['@dreamariner/dsh-ctl']).toBe(`^${DSH_CTL_VERSION}`) // 工具面（prepare 的 dsh-sync-pack-docs）
          expect((plugin.exports['./typert'] as { default: string }).default).toBe('./lib/typert.host.js')
          expect((plugin.exports['./remote'] as { default: string }).default).toBe('./lib/typert.remote-client.js')
          expect(plugin.exports['./types']).toEqual({ types: './lib/types/types.d.ts', default: './lib/types.js' })
          expect(readFileSync(join(dir, 'packages/dsh-demo/tsconfig.types.json'), 'utf8')).toContain('lib/types')
          expect(plugin.dependencies.zod).toBe('^4.6.6')
          expect(readFileSync(join(dir, 'scripts/ensure-protocol.mjs'), 'utf8')).toContain('packages/protocol')
          // 0.6.0：工具面全部包化，profile-add / dev-hmr / sync-pack-docs / manifest-deps 不再渲染
          expect(existsSync(join(dir, 'scripts/profile-add.mjs'))).toBe(false)
          expect(existsSync(join(dir, 'scripts/dev-hmr.mjs'))).toBe(false)
          expect(existsSync(join(dir, 'scripts/sync-pack-docs.mjs'))).toBe(false)
          expect(existsSync(join(dir, 'scripts/lib'))).toBe(false)
          expect(manifest.scripts['profile:add']).toBe('dsh-ctl profile-add')
          expect(manifest.scripts['dev:hmr']).toBe('dsh-ctl dev-hmr')
          expect(manifest.scripts.dev).toBe('dsh-ctl dev')
          expect(readFileSync(join(dir, 'tsconfig.host.json'), 'utf8')).toContain('packages/protocol/src/index.ts')
          expect(readFileSync(join(dir, 'packages/dsh-demo/tsconfig.typert.json'), 'utf8')).toContain('extends')
          expect(readFileSync(join(dir, 'README.md'), 'utf8')).toContain('typert：client 与 host 的类型化 RPC')
        }
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    })
  }

  it('插件 manifest 的 devDeps 按类型精确变化（host 有 schemastery+cordis，client 有 react）', () => {
    const host = buildPackageManifest({ packageName: 'a', pluginId: 'a', description: 'a', type: 'host' }) as { devDependencies: Record<string, string> }
    const client = buildPackageManifest({ packageName: 'b', pluginId: 'b', description: 'b', type: 'client' }) as { devDependencies: Record<string, string> }
    expect(host.devDependencies['@deepseek-ai/schemastery']).toBe('3.20.0')
    expect(host.devDependencies['@deepseek-ai/cordis']).toBe('4.2.0')
    expect(client.devDependencies['@deepseek-ai/schemastery']).toBeUndefined()
    // React 19（DSH 0.3.0-rc.1 的 ui-react 行供给）；类型钉 ~19.3.2（无全局 JSX 命名空间）
    expect(client.devDependencies['react']).toBe('^19.3.1')
    expect(client.devDependencies['@types/react']).toBe('~19.3.2')
    const full = buildManifests({ packageName: 'c', pluginId: 'c', description: 'c', type: 'full' })
    expect(full.root.name).toBe('c-workspace')
    expect((full.plugin!.devDependencies as Record<string, string>)['@deepseek-ai/dsh-typert-generator']).toBe('0.3.0-rc.1')
  })

  it('substitutions 布局感知（__PLUGIN_REL__；工具面占位符已随包化退役）', () => {
    const subFull = substitutionsOf(fakeOpts('full'))
    expect(subFull.__PLUGIN_REL__).toBe('packages/dsh-demo')
    const subHost = substitutionsOf(fakeOpts('host'))
    expect(subHost.__PLUGIN_REL__).toBe('.')
    expect(subHost.__PASCAL_NAME__).toBe('Demo')
    expect(subHost.__SERVICE_KEY__).toBe('demo')
  })

  it('占位符名单与 substitutionsOf 的键一一对应（加占位符只改一处，漏改即红）', () => {
    const keys = Object.keys(substitutionsOf(fakeOpts('host'))).sort()
    expect(keys).toEqual([...PLACEHOLDERS].map((p) => `__${p}__`).sort())
  })

  it('single 布局没有项目名概念：projectName 被忽略，根名 = 包名', () => {
    const dir = mkdtempSync(join(tmpdir(), 'create-dsh-plugin-test-single-name-'))
    try {
      renderProject(fakeOpts('host', { projectName: 'my-otter-plugins', targetDir: dir }))
      const root = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
      expect(root.name).toBe('@acme/dsh-demo') // 项目名只在 workspace 布局有意义
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('workspace 自定义项目名：根壳名跟项目名，包名不受影响', () => {
    const root = buildManifests({ packageName: '@acme/dsh-demo', pluginId: 'dsh-demo', description: 'd', type: 'full', projectName: 'my-otter-plugins' }).root as { name: string }
    expect(root.name).toBe('my-otter-plugins')
    const root2 = buildManifests({ packageName: '@acme/dsh-demo', pluginId: 'dsh-demo', description: 'd', type: 'full', projectName: 'dsh-demo' }).root as { name: string }
    expect(root2.name).toBe('dsh-demo-workspace')
  })

  it('条件块按类型保留或剔除（两份 README 模板各自成立）', () => {
    const readme = (t: PluginType): string => {
      const dir = mkdtempSync(join(tmpdir(), `create-dsh-plugin-test-cond-${t}-`))
      try {
        renderProject(fakeOpts(t, { targetDir: dir }))
        return readFileSync(join(dir, 'README.md'), 'utf8')
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    }
    expect(readme('full')).toContain('typert：client 与 host 的类型化 RPC')
    expect(readme('host')).not.toContain('typert：client 与 host 的类型化 RPC')
    expect(readme('host')).toContain('pnpm dev:hmr')
    expect(readme('client')).not.toContain('pnpm dev:hmr')
    expect(readme('full')).not.toMatch(/<!--#if/)
  })

  it('client 半边入口注释指向 client 段构建配置（client / full 同名 tsdown.client.config.ts）', () => {
    const clientDir = mkdtempSync(join(tmpdir(), 'create-dsh-plugin-test-cfg-client-'))
    const fullDir = mkdtempSync(join(tmpdir(), 'create-dsh-plugin-test-cfg-full-'))
    try {
      renderProject(fakeOpts('client', { targetDir: clientDir }))
      const c = readFileSync(join(clientDir, 'src/client/index.tsx'), 'utf8')
      expect(c).toContain('tsdown.client.config.ts')
      expect(c).not.toContain('被 tsdown.config.ts 包上')

      renderProject(fakeOpts('full', { targetDir: fullDir }))
      const f = readFileSync(join(fullDir, 'packages/dsh-demo/src/client/index.tsx'), 'utf8')
      expect(f).toContain('tsdown.client.config.ts')
      expect(f).not.toContain('被 tsdown.config.ts 包上')
    } finally {
      rmSync(clientDir, { recursive: true, force: true })
      rmSync(fullDir, { recursive: true, force: true })
    }
  })

  it('client 形态的宿主壳有构建入口（manifest main 指向的 lib/index.js 得真被构建）', () => {
    const dir = mkdtempSync(join(tmpdir(), 'create-dsh-plugin-test-client-host-'))
    try {
      renderProject(fakeOpts('client', { targetDir: dir }))
      const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
      expect(manifest.main).toBe('./lib/index.js')
      expect(manifest.exports['.']).toBe('./lib/index.js')
      // host 段的 entry 是宿主壳源码，不是 client 半边
      const hostCfg = readFileSync(join(dir, 'tsdown.host.config.ts'), 'utf8')
      expect(hostCfg).toContain("entry: ['src/index.ts']")
      expect(hostCfg).toContain("format: 'esm'")
      expect(hostCfg).toContain("platform: 'node'")
      // client 段的 entry 是浏览器半边
      const clientCfg = readFileSync(join(dir, 'tsdown.client.config.ts'), 'utf8')
      expect(clientCfg).toContain("entry: ['src/client/index.tsx']")
      expect(clientCfg).toContain("platform: 'browser'")
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('plan 里的每个文件都真实存在（模板没断链）', () => {
    for (const type of TYPES) {
      for (const f of buildPlan(type, 'dsh-demo')) {
        expect(existsSync(join(import.meta.dirname, '..', 'templates', f.from)), `模板缺失：${f.from}（type=${type}）`).toBe(true)
      }
    }
  })
})

describe('add：向既有 workspace 仓追加插件包', () => {
  it('追加后插件包完整落位，根壳按通配自动覆盖（无需改根）', () => {
    const dir = mkdtempSync(join(tmpdir(), 'create-dsh-plugin-test-add-full-'))
    try {
      renderProject(fakeOpts('full', { targetDir: dir }))
      const before = readFileSync(join(dir, 'package.json'), 'utf8')

      const n = renderPluginPackage(fakeOpts('client', {
        command: 'add',
        packageName: '@acme/dsh-bar',
        pluginId: 'dsh-bar',
        targetDir: dir,
      }))
      expect(n).toBe(1 + expectedPluginFiles('client').length) // add 只写插件 manifest + 插件文件
      expect(existsSync(join(dir, 'packages/dsh-bar/package.json'))).toBe(true)
      expect(existsSync(join(dir, 'packages/dsh-bar/src/client/index.tsx'))).toBe(true)
      expect(existsSync(join(dir, 'packages/dsh-bar/src/config.ts'))).toBe(false) // client 无 host 半边
      const added = JSON.parse(readFileSync(join(dir, 'packages/dsh-bar/package.json'), 'utf8'))
      expect(added.name).toBe('@acme/dsh-bar')
      expect(added.scripts.test).toBeUndefined() // 测试由根壳承载
      expect(readFileSync(join(dir, 'package.json'), 'utf8')).toBe(before) // 根壳不动
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('add(full) 到无 tsconfig.host.json 的仓：按模板现生成（protocol + 新插件）', () => {
    const dir = mkdtempSync(join(tmpdir(), 'create-dsh-plugin-test-add-full1-'))
    try {
      renderProject(fakeOpts('full', { targetDir: dir }))
      rmSync(join(dir, 'tsconfig.host.json'), { force: true }) // 模拟「仓里还没有 full 聚合」
      expect(wireHostFaceConfig(dir, 'dsh-bar', 'full')).toBe('created')
      const text = readFileSync(join(dir, 'tsconfig.host.json'), 'utf8')
      expect(text).toContain('{ "path": "packages/protocol" }')
      expect(text).toContain('{ "path": "packages/dsh-bar/tsconfig.typert.json" }')
      expect(text).not.toContain('packages/dsh-demo/tsconfig.typert.json') // 非本插件的 face 不出现
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('add(full) 到 full 仓：追加第二份 face 引用，注释与既有引用原样保留', () => {
    const dir = mkdtempSync(join(tmpdir(), 'create-dsh-plugin-test-add-full2-'))
    try {
      renderProject(fakeOpts('full', { targetDir: dir }))
      const before = readFileSync(join(dir, 'tsconfig.host.json'), 'utf8')
      expect(before).toContain('//') // 模板带注释（这正是不能 JSON.parse 往返的原因）

      expect(wireHostFaceConfig(dir, 'dsh-bar', 'full')).toBe('wired')
      const after = readFileSync(join(dir, 'tsconfig.host.json'), 'utf8')
      expect(after).toContain('{ "path": "packages/protocol" },')
      expect(after).toContain('{ "path": "packages/dsh-demo/tsconfig.typert.json" },')
      expect(after).toContain('{ "path": "packages/dsh-bar/tsconfig.typert.json" }')
      expect(after).toContain('//') // 注释未丢
      // 逗号与闭合括号结构正确（数组成员恰好 3 个）
      const refs = after.slice(after.indexOf('"references"'))
      expect(refs.match(/\{ "path"/g)).toHaveLength(3)
      expect(after.indexOf('packages/dsh-bar/tsconfig.typert.json')).toBeGreaterThan(after.indexOf('packages/protocol'))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('重复 wire 同一插件幂等（skipped，不产生重复行）', () => {
    const dir = mkdtempSync(join(tmpdir(), 'create-dsh-plugin-test-add-idem-'))
    try {
      renderProject(fakeOpts('full', { targetDir: dir }))
      expect(wireHostFaceConfig(dir, 'dsh-bar', 'full')).toBe('wired')
      expect(wireHostFaceConfig(dir, 'dsh-bar', 'full')).toBe('skipped')
      const text = readFileSync(join(dir, 'tsconfig.host.json'), 'utf8')
      expect(text.match(/packages\/dsh-bar\/tsconfig\.typert\.json/g)).toHaveLength(1)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('非 full 形态不触碰 tsconfig.host.json', () => {
    const dir = mkdtempSync(join(tmpdir(), 'create-dsh-plugin-test-add-skip-'))
    try {
      renderProject(fakeOpts('full', { targetDir: dir }))
      const before = readFileSync(join(dir, 'tsconfig.host.json'), 'utf8')
      expect(wireHostFaceConfig(dir, 'dsh-bar', 'host')).toBe('skipped')
      expect(readFileSync(join(dir, 'tsconfig.host.json'), 'utf8')).toBe(before)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('buildPluginPlan / buildRootPlan 可独立取用', () => {
    expect(buildPluginPlan('host', 'x').every((f) => f.to.startsWith('packages/x/'))).toBe(true) // workspace 语义（add 用）
    expect(buildRootPlan('client').map((f) => f.to)).toEqual(SINGLE_ROOT)
    expect(buildRootPlan('host').map((f) => f.to)).toEqual(SINGLE_ROOT_HOST)
    expect(buildRootPlan('full').map((f) => f.to)).toEqual(WORKSPACE_ROOT)
  })
})

describe('市场展示字段（author / homepage / repository）', () => {
  it('提供时写入 manifest；single 布局 repository 无 directory', () => {
    const manifest = buildPackageManifest(fakeOpts('host', {
      author: 'Jianan',
      homepage: 'https://github.com/acme/dsh-demo',
      repository: 'https://github.com/acme/dsh-demo',
    }))
    expect(manifest.author).toBe('Jianan')
    expect(manifest.homepage).toBe('https://github.com/acme/dsh-demo')
    expect(manifest.repository).toEqual({ type: 'git', url: 'https://github.com/acme/dsh-demo' })
  })

  it('未提供时三个键都不存在（manifest 不写空值）', () => {
    const manifest = buildPackageManifest(fakeOpts('client'))
    expect(manifest.author).toBeUndefined()
    expect(manifest.homepage).toBeUndefined()
    expect(manifest.repository).toBeUndefined()
  })

  it('workspace 布局（full）：repository.directory = packages/<id>', () => {
    const manifest = buildPackageManifest({
      ...fakeOpts('full'),
      repository: 'https://github.com/acme/otter-pack',
      repositoryDirectory: 'packages/dsh-demo',
    }) as { repository: { type: string; url: string; directory?: string } }
    expect(manifest.repository).toEqual({ type: 'git', url: 'https://github.com/acme/otter-pack', directory: 'packages/dsh-demo' })
  })

  it('端到端 create：字段进插件 manifest，workspace 根壳不带', () => {
    const dir = mkdtempSync(join(tmpdir(), 'create-dsh-plugin-test-market-'))
    try {
      renderProject(fakeOpts('full', {
        targetDir: dir,
        author: 'Jianan',
        homepage: 'https://github.com/acme/otter-pack',
        repository: 'https://github.com/acme/otter-pack',
      }))
      const plugin = JSON.parse(readFileSync(join(dir, 'packages/dsh-demo/package.json'), 'utf8'))
      expect(plugin.author).toBe('Jianan')
      expect(plugin.repository).toEqual({ type: 'git', url: 'https://github.com/acme/otter-pack', directory: 'packages/dsh-demo' })
      const root = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
      expect(root.author).toBeUndefined()
      expect(root.repository).toBeUndefined()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('端到端 add：renderPluginPackage 恒带 repository.directory', () => {
    const dir = mkdtempSync(join(tmpdir(), 'create-dsh-plugin-test-add-market-'))
    try {
      renderPluginPackage(fakeOpts('client', { targetDir: dir, repository: 'https://github.com/acme/otter-pack' }))
      const pkg = JSON.parse(readFileSync(join(dir, 'packages/dsh-demo/package.json'), 'utf8'))
      expect(pkg.repository).toEqual({ type: 'git', url: 'https://github.com/acme/otter-pack', directory: 'packages/dsh-demo' })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('add 路径占位符按 workspace 取值（回归：护栏 spec 找对 manifest 与源码目录）', () => {
  it('追加 client：spec 的 __PLUGIN_REL__ 是 packages/<id>，不是 single 的根', () => {
    const dir = mkdtempSync(join(tmpdir(), 'create-dsh-plugin-test-add-sub-'))
    try {
      renderPluginPackage(fakeOpts('client', { command: 'add', packageName: '@acme/dsh-bar', pluginId: 'dsh-bar', targetDir: dir }))
      expect(readFileSync(join(dir, 'packages/dsh-bar/tests/bundle-shape.spec.ts'), 'utf8'))
        .toContain("join(ROOT, 'packages/dsh-bar')")
      expect(readFileSync(join(dir, 'packages/dsh-bar/tests/client-boundary.spec.ts'), 'utf8'))
        .toContain("join(process.cwd(), 'packages/dsh-bar', 'src', 'client')")
      expect(readFileSync(join(dir, 'packages/dsh-bar/tests/import-guard.spec.ts'), 'utf8'))
        .toContain("join(ROOT, 'packages/dsh-bar')")
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('追加 host：tsdown 配置引用工具面包（manifest-deps 子路径导出）', () => {
    const dir = mkdtempSync(join(tmpdir(), 'create-dsh-plugin-test-add-sub-host-'))
    try {
      renderPluginPackage(fakeOpts('host', { command: 'add', packageName: '@acme/dsh-host2', pluginId: 'dsh-host2', targetDir: dir }))
      expect(readFileSync(join(dir, 'packages/dsh-host2/tsdown.config.ts'), 'utf8'))
        .toContain("from '@dreamariner/dsh-ctl/manifest-deps'")
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('create 路径默认推导不变：single 仓占位符仍是根形态', () => {
    expect(substitutionsOf(fakeOpts('host')).__PLUGIN_REL__).toBe('.')
    expect(substitutionsOf(fakeOpts('full')).__PLUGIN_REL__).toBe('packages/dsh-demo')
  })
})

describe('dsh-ctl 包版本锚（0.6.0 包化，锁步版本）', () => {
  it('锁步：根 package.json = DSH_CTL_VERSION = packages/dsh-ctl/package.json 三处同号', () => {
    const root = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
    const pkg = JSON.parse(readFileSync(new URL('../packages/dsh-ctl/package.json', import.meta.url), 'utf8'))
    expect(DSH_CTL_VERSION, 'src/manifest.ts 的 DSH_CTL_VERSION 必须与 ctl 包版本同步').toBe(pkg.version)
    expect(root.version, 'ctl 与脚手架锁步（永远同号）：发布时三处一起改').toBe(pkg.version)
  })

  it('ctl 包依赖纪律：运行期依赖白名单 + engines 对齐 DSH 宿主', () => {
    const pkg = JSON.parse(readFileSync(new URL('../packages/dsh-ctl/package.json', import.meta.url), 'utf8'))
    // 0.6.0 误写的「零依赖」红线已撤回（0.7.0）：运行期只允许这两个，新增要走 CHANGELOG
    expect(Object.keys(pkg.dependencies ?? {}).sort(), '运行期依赖白名单：execa（跨平台启动）+ js-yaml（patch 解析）')
      .toEqual(['execa', 'js-yaml'])
    // 对齐 DSH 宿主 engines.node（0.3.0-rc.1 起 ^24.22.3 || >=26.13.1；execa 10 自身只要 ≥22）
    expect(pkg.engines?.node, 'node 门槛对齐 DSH 宿主（execa 10 自身要 ≥22）').toBe('^24.22.3 || >=26.13.1')
    expect(pkg.files, '平台层与启动层必须进发布面').toEqual(expect.arrayContaining(['platform.mjs', 'run-tool.mjs']))
    expect(pkg.bin, '工具面已并入 dsh-ctl 子命令（独立 bin 退役，实现文件仍在 files 里）').toEqual({
      'dsh-ctl': 'cli.mjs',
    })
    expect(existsSync(new URL('../packages/dsh-ctl/cli.mjs', import.meta.url))).toBe(true)
  })
})
