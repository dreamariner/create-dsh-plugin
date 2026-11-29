/**
 * @dreamariner/dsh-ctl 护栏测试（包化后的标准面主测试；原内部仓副本用例迁入）。
 *
 * ## 为什么要有这个
 *
 * dsh-ctl 的机制全部来自实测教训（见 cli.mjs 头注释教训 1 至 5），本 spec 守这些
 * 「修好的形状」不退化：
 *   1. stop 走 inspector 优雅退（信号 / osascript quit 被 before-quit 确认框拦下）
 *   2. 判活看 inspector 端口不看日志（静默双开防护）
 *   3. 兜底强杀按属主圈定（2026-10-22 误杀事故形态）
 *   4. 在飞回合守卫问运行时（session/list running 标志，转录本兜底）+ --wait-quiet
 *   5. restart --detached 回合外托管（agent 回合内直接 restart 会自杀）
 *
 * ## 口径
 *
 * 真跑脚本（`node <cli.mjs> …`）+ **临时 DSH_HOME** + **死端口 inspector / HTTP 层
 * 假实例桩**：不碰运行中的实例、不污染真实的 `~/.dsh`。运行时发现用例（仓库根 /
 * 探针目标）用 fixture 仓 + cwd 指向验证；restart 编排用例的 cwd 必须指向**带
 * dshVersion 的 fixture 根**（否则版本门不启用，编排会因假实例「已在运行」提前 exit 0，
 * 测不到启动路径）。home 与 fixtures 的生命周期挂在模块级（跨 describe 共存）。
 */
import { spawn, spawnSync } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, existsSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const ROOT = fileURLToPath(new URL('../', import.meta.url))
const CONTROL = join(ROOT, 'cli.mjs')

/** 一个大概率没人监听的端口（inspector 用它判定「实例在跑」）。 */
const DEAD_INSPECT_PORT = '59999'
const DEAD_PORT = Number(DEAD_INSPECT_PORT)

/** 假打包版路径：守卫放行的用例会死在版本门，绝不真启动 DSH。 */
const FAKE_APP = '/nonexistent/NoSuch.app'

let home: string
const fixtures: string[] = []
const track = (f: string) => { fixtures.push(f); return f }

beforeAll(() => { home = mkdtempSync(join(tmpdir(), 'dsh-ctl-home-')) })
afterAll(() => {
  rmSync(home, { recursive: true, force: true })
  for (const f of fixtures) rmSync(f, { recursive: true, force: true })
})

interface RunResult { status: number, stdout: string, stderr: string }

/** 在隔离环境下跑 dsh-ctl（cwd 可选；仓库根发现由 cwd 起步向上）。 */
function run(args: string[], extraEnv: Record<string, string> = {}, opts: { cwd?: string } = {}): RunResult {
  const r = spawnSync('node', [CONTROL, ...args], {
    encoding: 'utf8',
    cwd: opts.cwd,
    env: { ...process.env, DSH_HOME: home, DSH_INFLIGHT_GUARD: '', ...extraEnv },
  })
  return { status: r.status ?? -1, stdout: r.stdout ?? '', stderr: r.stderr ?? '' }
}

/** run 的异步版：不阻塞事件循环，供「子进程要连本进程假实例」的守卫/编排用例使用。 */
function runAsync(args: string[], extraEnv: Record<string, string> = {}, opts: { cwd?: string } = {}) {
  return new Promise<RunResult>((resolve) => {
    const child = spawn('node', [CONTROL, ...args], {
      cwd: opts.cwd,
      env: { ...process.env, DSH_HOME: home, DSH_INFLIGHT_GUARD: '', ...extraEnv },
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (d) => { stdout += String(d) })
    child.stderr.on('data', (d) => { stderr += String(d) })
    child.on('close', (code) => resolve({ status: code ?? -1, stdout, stderr }))
  })
}

/** 假实例（HTTP 层桩）：/json/list 返回非空（inspector 判活过），其余路径按 rpc(path)
 *  应答 Web API 信封。rpc 返回 { ok: false } 时 dsh-ctl 的 call 会抛错（守卫走转录本兜底）。
 *  inspector 桩目标不带 webSocketDebuggerUrl，evaluate 抛错被 stop 捕获走兜底，不起真 WS。
 *  ⚠ 假实例活在本进程事件循环上，守卫/编排用例必须用 runAsync（spawnSync 会把事件循环
 *  阻塞住，子进程的 fetch 永远等不到应答）。 */
async function startFakeInstance(rpc: (path: string) => unknown) {
  const server = createServer((req, res) => {
    const path = new URL(req.url ?? '/', 'http://fake').pathname
    res.setHeader('content-type', 'application/json')
    if (path === '/json/list') { res.end(JSON.stringify([{ title: 'fake instance' }])); return }
    res.end(JSON.stringify({ type: 'server-response', result: rpc(path) }))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as { port: number }).port
  const close = async () => { server.closeAllConnections(); await new Promise<void>((resolve) => server.close(() => resolve())) }
  return { port, close }
}

/** 把状态文件指向假实例地址（rpcClient 自动发现）。 */
function recordFakeUrl(port: number) {
  const rec = run(['record', '--pid', '4242', '--url', `http://127.0.0.1:${port}/?token=fake`, '--mode', 'background'])
  expect(rec.status).toBe(0)
}

/** 转录本 fixture（session.v9.jsonl，行内容即 transcript 扫描的判读对象）。 */
function writeSessionFixture(id: string, lines: string[]) {
  const dir = join(home, 'sessions', 'fake-ws', id)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'session.v9.jsonl'), lines.join('\n') + '\n')
}

/** restart 编排用例的工作根：带 dshVersion（版本门启用，用例死在版本门而不是「已在运行」）。 */
function makeWorkRoot() {
  return track(makeFixtureRoot({}))
}

/** 仓库根 fixture：可带 .env 与 packages/*，供运行时发现用例。 */
function makeFixtureRoot(opts: {
  root?: Record<string, unknown>
  packages?: Array<{ dir: string, name?: string, bundle?: boolean, build?: boolean }>
  env?: Record<string, string>
}): string {
  const root = mkdtempSync(join(tmpdir(), 'dsh-ctl-fixture-'))
  const rootManifest = {
    name: opts.root?.name ?? 'fixture-workspace',
    private: true,
    version: '0.1.0',
    dshVersion: '0.2.2-rc.5',
    ...(opts.root ?? {}),
  }
  writeFileSync(join(root, 'package.json'), JSON.stringify(rootManifest, null, 2))
  for (const pkg of opts.packages ?? []) {
    const dir = join(root, 'packages', pkg.dir)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'package.json'), JSON.stringify({
      ...(pkg.name !== undefined ? { name: pkg.name } : {}),
      version: '0.1.0',
      ...(pkg.bundle ? { dsh: { bundle: { patch: './cordis.patch.yml' } } } : {}),
      ...(pkg.build ? { scripts: { build: 'echo ok' } } : {}),
    }, null, 2))
  }
  if (opts.env) {
    writeFileSync(join(root, '.env'), Object.entries(opts.env).map(([k, v]) => `${k}=${v}`).join('\n') + '\n')
  }
  return root
}

describe('dsh-ctl 标准面（包化后主测试）', () => {
  it('0.6.0 导出化：cli.mjs 可被 import，API 面完整', async () => {
    const ctl = await import(pathToFileURL(CONTROL).href)
    for (const fn of ['status', 'stop', 'probe', 'record', 'assertHostVersion', 'assertNoInflightTurns', 'inflightTurns', 'waitForQuiet', 'libFresh', 'resolvePluginTargets', 'repoRoot']) {
      expect(typeof (ctl as Record<string, unknown>)[fn], `${fn} 应是函数`).toBe('function')
    }
  })

  it('inspector 不通时，status 判定「没在跑」并给出可用的退出码', () => {
    const r = run(['status', '--json'], { DSH_DESKTOP_MAIN_INSPECT_PORT: DEAD_INSPECT_PORT })
    expect(r.status, '没在跑时退出码应为 3（供 shell 判断）').toBe(3)
    const s = JSON.parse(r.stdout)
    expect(s.running).toBe(false)
    expect(s.inspectorPort).toBe(DEAD_PORT)
    expect(s.urlFromStateFile).toBe(false)
  })

  it('record 把本次启动的地址写进状态文件，status 从状态文件读回', () => {
    const url = 'http://127.0.0.1:12345/?token=abcDEF_-123'
    const rec = run(['record', '--pid', '4242', '--url', url, '--mode', 'background'])
    expect(rec.status).toBe(0)

    const s = JSON.parse(run(['status', '--json'], { DSH_DESKTOP_MAIN_INSPECT_PORT: DEAD_INSPECT_PORT }).stdout)
    expect(s.url).toBe(url)
    expect(s.urlFromStateFile, '地址应来自状态文件而不是日志').toBe(true)
    expect(s.mainPid).toBe(4242)
    expect(s.form).toBe('official')
  })

  it('stop 在实例没在跑时不误报，且不会杀掉不属于本 DSH_HOME 的实例', () => {
    // 事故经过（2026-10-22）：stop 的兜底分支原来用「命令行含 Harness Dev.app /
    // dsh-desktop-host 就算」的宽模式找进程，于是**机器上任何** DSH 实例都会被 SIGKILL。
    // 现改为：只认领命令行带**本 DSH_HOME 的 profile 路径**的进程。
    //
    // ⚠ 这条用例必须**只调一次 stop**：「调 stop」与「比对有没有杀进程」必须在同一条里。
    const broad = () => {
      const r = spawnSync('ps', ['-eo', 'pid=,command='], { encoding: 'utf8' })
      return new Set((r.stdout ?? '').split('\n')
        .filter(l => /Harness|dsh-desktop-host/.test(l))
        .map(l => l.trim().split(/\s+/)[0])
        .filter(Boolean))
    }
    const before = broad()
    const r = run(['stop'], { DSH_DESKTOP_MAIN_INSPECT_PORT: DEAD_INSPECT_PORT })
    const after = broad()
    const vanished = [...before].filter(pid => !after.has(pid))

    expect(r.status, '「本来就没在跑」是正常结果，不该是失败').toBe(0)
    expect(r.stdout).toMatch(/本来就没在跑|已停止/)
    expect(vanished, `stop 不该杀掉任何进程，却消失了这些 pid：${vanished.join(', ')}`).toEqual([])
  })

  it('未知子命令给出可用命令清单并以 1 退出', () => {
    const r = run(['没有这个命令'], { DSH_DESKTOP_MAIN_INSPECT_PORT: DEAD_INSPECT_PORT })
    expect(r.status).toBe(1)
    expect(r.stderr).toMatch(/可用|用法/)
  })

  it('门与开关在标准面（静态断言）', () => {
    const src = readFileSync(CONTROL, 'utf8')
    expect(src, '版本门：官方版对账 dshVersion，越过开关在').toContain('DSH_ALLOW_VERSION_MISMATCH')
    expect(src, '版本门：读根 manifest 的 dshVersion').toContain('dshVersion')
    expect(src, '在飞回合守卫：开关在').toContain('DSH_INFLIGHT_GUARD')
    expect(src, '在飞回合守卫：越过开关在').toContain('DSH_FORCE_STOP')
    expect(src, '守卫问运行时（session/list running 标志）').toContain('session/list')
    expect(src, 'agent 委托重启在标准面').toContain('--detached')
    expect(src, '仓根 .env 自动加载在入口').toContain('loadRepoEnv')
    expect(src, '导出面单行（护栏测试可 import）').toContain('export {')
  })

  it('0.6.0 守卫（runtime 判据）：实例报有 running 会话时 restart 被拦下', async () => {
    const inst = await startFakeInstance((path) => path === '/api/session/list'
      ? { ok: true, value: { items: [{ sessionId: 'fake-turn-1', running: true }] } }
      : { ok: true, value: {} })
    const workRoot = makeWorkRoot()
    try {
      recordFakeUrl(inst.port)
      const r = await runAsync(['restart'], { DSH_INFLIGHT_GUARD: '1', DSH_DESKTOP_MAIN_INSPECT_PORT: String(inst.port), DSH_DESKTOP_APP: FAKE_APP }, { cwd: workRoot })
      expect(r.status, '守卫拦下应 exit 1').toBe(1)
      expect(r.stderr).toMatch(/回合正在执行中/)
      expect(r.stderr, '判据来源要标注（问运行时而不是读盘）').toMatch(/判据：runtime/)
      expect(r.stderr).toContain('fake-turn-1')
    } finally { await inst.close() }
  })

  it('0.6.0 守卫放行：实例安静时 restart 走到启动路径（死在版本门，证明编排完整）', async () => {
    const inst = await startFakeInstance((path) => path === '/api/session/list'
      ? { ok: true, value: { items: [] } }
      : { ok: true, value: {} })
    const workRoot = makeWorkRoot()
    try {
      recordFakeUrl(inst.port)
      const r = await runAsync(['restart'], { DSH_INFLIGHT_GUARD: '1', DSH_DESKTOP_MAIN_INSPECT_PORT: String(inst.port), DSH_DESKTOP_APP: FAKE_APP }, { cwd: workRoot })
      expect(r.status).toBe(1)
      expect(r.stderr, '守卫放行 → stop → start → assertHostVersion（打包版不存在）').toMatch(/读不到官方打包版版本号/)
      expect(r.stderr, '不能出现守卫拦截文案').not.toMatch(/回合正在执行中/)
    } finally { await inst.close() }
  })

  it('0.6.0 守卫转录本兜底：RPC 不可达时读未配对 turn（判据 transcript）', async () => {
    const inst = await startFakeInstance(() => ({ ok: false, error: { code: 'E_RPC', message: 'rpc down' } }))
    const workRoot = makeWorkRoot()
    try {
      writeSessionFixture('sess-fake', ['{"type":"turn/start","data":{"turn":3}}'])
      recordFakeUrl(inst.port)
      const r = await runAsync(['restart'], { DSH_INFLIGHT_GUARD: '1', DSH_DESKTOP_MAIN_INSPECT_PORT: String(inst.port), DSH_DESKTOP_APP: FAKE_APP }, { cwd: workRoot })
      expect(r.status).toBe(1)
      expect(r.stderr, 'RPC 挂了要回退转录本扫描').toMatch(/判据：transcript/)
      expect(r.stderr).toContain('sess-fake')
    } finally { await inst.close() }
  })

  it('0.6.0 --wait-quiet 改拦为等：在飞回合结束后自动继续', async () => {
    // 只数 /api/session/list（token 换 cookie 的 GET / 也走 rpc 回调，不能混进来）
    let calls = 0
    const inst = await startFakeInstance((path) => {
      if (path !== '/api/session/list') return { ok: true, value: {} }
      calls += 1
      return { ok: true, value: { items: calls === 1 ? [{ sessionId: 'draining', running: true }] : [] } }
    })
    const workRoot = makeWorkRoot()
    try {
      recordFakeUrl(inst.port)
      const r = await runAsync(['restart', '--wait-quiet', '15'], { DSH_INFLIGHT_GUARD: '1', DSH_DESKTOP_MAIN_INSPECT_PORT: String(inst.port), DSH_DESKTOP_APP: FAKE_APP }, { cwd: workRoot })
      expect(calls, '至少复评两轮（等了一轮安静再放行）').toBeGreaterThanOrEqual(2)
      expect(r.stdout).toMatch(/等待安静/)
      expect(r.status).toBe(1)
      expect(r.stderr, '等安静结束后走到启动路径').toMatch(/读不到官方打包版版本号/)
    } finally { await inst.close() }
  })

  it('状态文件落在 DSH_HOME 下（不写仓库、不写死机器路径）', () => {
    const statePath = join(home, 'dsh-instance.json')
    expect(readFileSync(statePath, 'utf8')).toMatch(/"mainPid": 4242/)
    // 仓库里不该出现状态文件
    expect(() => readFileSync(join(ROOT, 'dsh-instance.json'), 'utf8')).toThrow()
  })
})

describe('dsh-ctl 运行时发现（仓库根 / 探针目标；fixture 仓 + cwd 验证）', () => {
  it('探针目标自动派生（single）：根 manifest 带 dsh.bundle → 根名', () => {
    const root = track(makeFixtureRoot({ root: { name: '@acme/single-plugin', dsh: { bundle: { patch: './cordis.patch.yml' } } } }))
    const s = JSON.parse(run(['status', '--json'], { DSH_DESKTOP_MAIN_INSPECT_PORT: DEAD_INSPECT_PORT }, { cwd: root }).stdout)
    expect(s.pluginTargets).toEqual(['@acme/single-plugin'])
  })

  it('探针目标自动派生（workspace）：带 dsh.bundle 的运行时插件包，vendor 排除', () => {
    const root = track(makeFixtureRoot({
      packages: [
        { dir: 'plugin-a', name: '@acme/plugin-a', bundle: true, build: true },
        { dir: 'plugin-b', name: '@acme/plugin-b', bundle: true, build: true },
        { dir: 'vendor', name: '@x/protocol' },
        { dir: 'node_modules' },
      ],
    }))
    // 真实插件包都有 main（runtimeCapable 派生条件）；纯配置 bundle 不进探针目标
    for (const p of ['plugin-a', 'plugin-b']) {
      const pp = join(root, 'packages', p, 'package.json')
      const m = JSON.parse(readFileSync(pp, 'utf8'))
      m.main = './lib/index.js'
      writeFileSync(pp, JSON.stringify(m, null, 2))
    }
    const s = JSON.parse(run(['status', '--json'], { DSH_DESKTOP_MAIN_INSPECT_PORT: DEAD_INSPECT_PORT }, { cwd: root }).stdout)
    expect(s.pluginTargets).toEqual(['@acme/plugin-a', '@acme/plugin-b'])
  })

  it('根 manifest 显式 dsh.probeTargets 优先于 dsh.bundle 派生（聚合仓形态）', () => {
    const root = track(makeFixtureRoot({
      root: { dsh: { bundle: { patch: './cordis.patch.yml' }, probeTargets: ['@acme/runtime-plugin'] } },
      packages: [{ dir: 'plugin-a', name: '@acme/plugin-a', bundle: true }],
    }))
    const s = JSON.parse(run(['status', '--json'], { DSH_DESKTOP_MAIN_INSPECT_PORT: DEAD_INSPECT_PORT }, { cwd: root }).stdout)
    expect(s.pluginTargets).toEqual(['@acme/runtime-plugin'])
  })

  it('--plugin 可重复参数优先于 manifest 派生', () => {
    const root = track(makeFixtureRoot({ root: { name: '@acme/single-plugin', dsh: { bundle: { patch: './cordis.patch.yml' } } } }))
    const s = JSON.parse(run(['status', '--json', '--plugin', '@x/one', '--plugin', '@x/two'], { DSH_DESKTOP_MAIN_INSPECT_PORT: DEAD_INSPECT_PORT }, { cwd: root }).stdout)
    expect(s.pluginTargets).toEqual(['@x/one', '@x/two'])
  })

  it('DSH_PLUGIN_NAME（逗号分隔）优先于 manifest 派生', () => {
    const root = track(makeFixtureRoot({ root: { name: '@acme/single-plugin', dsh: { bundle: { patch: './cordis.patch.yml' } } } }))
    const s = JSON.parse(run(['status', '--json'], { DSH_DESKTOP_MAIN_INSPECT_PORT: DEAD_INSPECT_PORT, DSH_PLUGIN_NAME: '@x/one, @x/two' }, { cwd: root }).stdout)
    expect(s.pluginTargets).toEqual(['@x/one', '@x/two'])
  })

  it('探针目标为空时 probe 显式报错（而不是报成实例连不上）', () => {
    const root = track(makeFixtureRoot({})) // 只有 dshVersion，无 bundle / packages
    const r = run(['probe'], { DSH_DESKTOP_MAIN_INSPECT_PORT: DEAD_INSPECT_PORT }, { cwd: root })
    expect(r.status).toBe(1)
    expect(r.stderr).toMatch(/探针目标为空/)
    expect(r.stderr).toMatch(/--plugin|DSH_PLUGIN_NAME|probeTargets/)
  })

  it('仓库根向上发现 + 仓根 .env 加载：cwd 在子目录也能读到根 .env 的端口覆盖', () => {
    const root = track(makeFixtureRoot({ env: { DSH_DESKTOP_MAIN_INSPECT_PORT: '59998' } }))
    mkdirSync(join(root, 'a', 'b'), { recursive: true })
    // 注意：不给 DSH_DESKTOP_MAIN_INSPECT_PORT（否则真实 env 优先，测不到 .env 通道）
    const s = JSON.parse(run(['status', '--json'], {}, { cwd: join(root, 'a', 'b') }).stdout)
    expect(s.inspectorPort, '应来自 fixture 仓根 .env 而不是默认 9229').toBe(59998)
  })

  it('--root 显式指定优先于 cwd 发现', () => {
    const root = track(makeFixtureRoot({ root: { name: '@acme/elsewhere', dsh: { bundle: { patch: './x' } } } }))
    const s = JSON.parse(run(['status', '--json', '--root', root], { DSH_DESKTOP_MAIN_INSPECT_PORT: DEAD_INSPECT_PORT }, { cwd: home }).stdout)
    expect(s.pluginTargets).toEqual(['@acme/elsewhere'])
  })
})

const CTL_DIR = ROOT
const CLI = join(CTL_DIR, 'cli.mjs')
const DEV = join(CTL_DIR, 'dev.mjs')
const PROFILE_ADD = join(CTL_DIR, 'profile-add.mjs')
const DEV_HMR = join(CTL_DIR, 'dev-hmr.mjs')
const SYNC_PACK_DOCS = join(CTL_DIR, 'sync-pack-docs.mjs')

/** 工具面 bin 直跑（cli.mjs 的子命令体系之外；argv[1] = 各 bin 自身）。 */
function runTool(tool: string, args: string[], opts: { cwd?: string, env?: Record<string, string> } = {}) {
  const r = spawnSync('node', [tool, ...args], {
    encoding: 'utf8',
    cwd: opts.cwd,
    env: { ...process.env, DSH_HOME: home, ...opts.env },
  })
  return { status: r.status ?? -1, stdout: r.stdout ?? '', stderr: r.stderr ?? '' }
}

describe('dsh-ctl 工具面（profile-add / dev-hmr / sync-pack-docs / manifest-deps）', () => {

  /** 插件包 fixture：manifest（name + dsh.bundle + main）+ 入口产物。 */
  function writePluginPackage(root: string, rel: string, name: string, opts: { typert?: boolean } = {}) {
    const dir = join(root, rel)
    mkdirSync(join(dir, 'lib'), { recursive: true })
    // 合并语义：保留既有 manifest（makeFixtureRoot 写的 scripts / packageManager 等），只补插件字段
    const existing = existsSync(join(dir, 'package.json'))
      ? JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
      : {}
    writeFileSync(join(dir, 'package.json'), JSON.stringify({
      ...existing,
      name,
      version: '0.1.0',
      main: 'lib/index.js',
      dsh: { bundle: { patch: './cordis.patch.yml' } },
      scripts: { ...(existing.scripts ?? {}), build: 'echo ok' },
      ...(opts.typert ? { exports: { './typert': './lib/typert.host.js' } } : {}),
    }, null, 2))
    writeFileSync(join(dir, 'lib', 'index.js'), 'export const x = 1\n')
    return dir
  }

  it('profile-add（single，link 态）：构建 + 装包 + 登记 + 自检一条龙', () => {
    const fixture = track(makeFixtureRoot({ root: { name: '@acme/single-plugin', dsh: { bundle: { patch: './cordis.patch.yml' } }, packageManager: 'pnpm@11.7.0', scripts: { build: 'echo ok' } } }))
    writePluginPackage(fixture, '.', '@acme/single-plugin')
    const profile = mkdtempSync(join(tmpdir(), 'dsh-ctl-profile-'))
    track(profile)
    writeFileSync(join(profile, 'package.json'), '{}\n')
    const r = runTool(PROFILE_ADD, ['--root', fixture, profile])
    expect(r.status, [r.stderr, r.stdout].filter(Boolean).join('\n')).toBe(0)
    const pm = JSON.parse(readFileSync(join(profile, 'package.json'), 'utf8'))
    expect(pm.dsh.profile.bundles).toEqual(['@acme/single-plugin'])
    expect(pm.packageManager, 'pnpm 大版本钉版防嵌套劫持').toBe('pnpm@11.7.0')
    expect(existsSync(join(profile, 'node_modules', '@acme', 'single-plugin'))).toBe(true)
  })

  it('profile-add（workspace）：装全部 dsh.bundle 持有者并逐一登记（多插件缺口修复）', () => {
    const fixture = track(makeFixtureRoot({
      packages: [
        { dir: 'plugin-a', name: '@acme/plugin-a', bundle: true, build: true },
        { dir: 'plugin-b', name: '@acme/plugin-b', bundle: true, build: true },
      ],
    }))
    writeFileSync(join(fixture, 'pnpm-workspace.yaml'), "packages:\n  - 'packages/*'\n")
    writePluginPackage(fixture, 'packages/plugin-a', '@acme/plugin-a')
    writePluginPackage(fixture, 'packages/plugin-b', '@acme/plugin-b')
    const profile = mkdtempSync(join(tmpdir(), 'dsh-ctl-profile-ws-'))
    track(profile)
    writeFileSync(join(profile, 'package.json'), '{}\n')
    const r = runTool(PROFILE_ADD, ['--root', fixture, profile])
    expect(r.status, [r.stderr, r.stdout].filter(Boolean).join('\n')).toBe(0)
    const pm = JSON.parse(readFileSync(join(profile, 'package.json'), 'utf8'))
    expect(pm.dsh.profile.bundles).toEqual(['@acme/plugin-a', '@acme/plugin-b'])
  })

  it('profile-add --remove：卸载并清名单', () => {
    const fixture = track(makeFixtureRoot({ root: { name: '@acme/single-plugin', dsh: { bundle: { patch: './cordis.patch.yml' } }, scripts: { build: 'echo ok' } } }))
    writePluginPackage(fixture, '.', '@acme/single-plugin')
    const profile = mkdtempSync(join(tmpdir(), 'dsh-ctl-profile-rm-'))
    track(profile)
    writeFileSync(join(profile, 'package.json'), JSON.stringify({ dsh: { profile: { bundles: ['@acme/single-plugin'] } } }, null, 2))
    const r = runTool(PROFILE_ADD, ['--root', fixture, '--remove', profile])
    expect(r.status, [r.stderr, r.stdout].filter(Boolean).join('\n')).toBe(0)
    const pm = JSON.parse(readFileSync(join(profile, 'package.json'), 'utf8'))
    expect(pm.dsh.profile.bundles).toEqual([])
  })

  it('dev-hmr：注册 / 注销本仓 lib（隔离 DSH_HOME）', () => {
    const fixture = track(makeFixtureRoot({ root: { name: '@acme/single-plugin', dsh: { bundle: { patch: './x' } }, devDependencies: { 'js-yaml': '^4.1.0' } } }))
    mkdirSync(join(fixture, 'lib'), { recursive: true })
    // 借用链需要 fixture 能解析 js-yaml：node_modules 符号链接指到 ctl 包自己的测试依赖
    mkdirSync(join(fixture, 'node_modules'), { recursive: true })
    symlinkSync(join(CTL_DIR, 'node_modules', 'js-yaml'), join(fixture, 'node_modules', 'js-yaml'), 'dir')
    const hmrHome = mkdtempSync(join(tmpdir(), 'dsh-ctl-hmr-'))
    track(hmrHome)
    const runHmr = (extra: string[] = []) => runTool(DEV_HMR, [...extra, '--root', fixture], { cwd: fixture, env: { DSH_HOME: hmrHome } })
    const patchPath = join(hmrHome, 'cordis.patch.yml')
    const added = runHmr()
    expect(added.status, added.stderr).toBe(0)
    expect(readFileSync(patchPath, 'utf8')).toContain(join(fixture, 'lib'))
    const removed = runHmr(['--remove'])
    expect(removed.status, removed.stderr).toBe(0)
    expect(readFileSync(patchPath, 'utf8')).not.toContain(join(fixture, 'lib'))
  })

  it('dev-hmr：js-yaml 借用按能力校验（js-yaml 5 无 Type 构造器，跳过找 4.x）', () => {
    const fixture = track(makeFixtureRoot({
      packages: [
        { dir: 'pkg-a', name: '@acme/pkg-a', bundle: true, build: true },
        { dir: 'pkg-b', name: '@acme/pkg-b', bundle: true, build: true },
      ],
    }))
    // 字母序第一的包带破损 js-yaml stub：模拟 js-yaml 5 形状（load/dump 在、Type 无）
    mkdirSync(join(fixture, 'packages', 'pkg-a', 'node_modules', 'js-yaml'), { recursive: true })
    writeFileSync(join(fixture, 'packages', 'pkg-a', 'node_modules', 'js-yaml', 'package.json'),
      JSON.stringify({ name: 'js-yaml', version: '5.5.0', main: 'index.cjs' }))
    writeFileSync(join(fixture, 'packages', 'pkg-a', 'node_modules', 'js-yaml', 'index.cjs'),
      "module.exports = { load: () => ({}), dump: () => '', Schema: function () {} }\n")
    // 第二个包借到 ctl 自己的 js-yaml 4（CJS，Type 齐备）
    mkdirSync(join(fixture, 'packages', 'pkg-b', 'node_modules'), { recursive: true })
    symlinkSync(join(CTL_DIR, 'node_modules', 'js-yaml'), join(fixture, 'packages', 'pkg-b', 'node_modules', 'js-yaml'), 'dir')
    mkdirSync(join(fixture, 'packages', 'pkg-a', 'lib'), { recursive: true })
    mkdirSync(join(fixture, 'packages', 'pkg-b', 'lib'), { recursive: true })
    const hmrHome = mkdtempSync(join(tmpdir(), 'dsh-ctl-hmr-yaml-'))
    track(hmrHome)
    const r = runTool(DEV_HMR, ['--root', fixture], { cwd: fixture, env: { DSH_HOME: hmrHome } })
    expect(r.status, r.stderr).toBe(0)
    expect(readFileSync(join(hmrHome, 'cordis.patch.yml'), 'utf8')).toContain(join(fixture, 'packages', 'pkg-a', 'lib'))
  })

  /** 聚合拓扑 fixture：纯配置 bundle（无 main，patch 带 insert 行）+ insert 插件
   *  （故意无 dsh.bundle，入口走 exports["."] 与 exports["./client"]）。 */
  function makeAggregateFixture() {
    const fixture = track(makeFixtureRoot({
      packages: [
        { dir: 'agg', name: '@acme/agg', bundle: true, build: true },
        { dir: 'agg-plugin', name: '@acme/agg-plugin', build: true },
      ],
    }))
    // patch 解析借 js-yaml：fixture 的 node_modules 符号链接指到 ctl 自己的测试依赖
    mkdirSync(join(fixture, 'node_modules'), { recursive: true })
    symlinkSync(join(CTL_DIR, 'node_modules', 'js-yaml'), join(fixture, 'node_modules', 'js-yaml'), 'dir')
    // profile-add 的 workspace 构建路径（pnpm --filter）需要 workspace 标记
    writeFileSync(join(fixture, 'pnpm-workspace.yaml'), "packages:\n  - 'packages/*'\n")
    writeFileSync(join(fixture, 'packages', 'agg', 'cordis.patch.yml'),
      '# 聚合 bundle 的 patch\n- insert:\n    - id: agg-core\n      name: "@acme/agg-plugin"\n')
    const pluginPkg = JSON.parse(readFileSync(join(fixture, 'packages', 'agg-plugin', 'package.json'), 'utf8'))
    pluginPkg.exports = { '.': './lib/index.js', './client': './lib/client.js' }
    writeFileSync(join(fixture, 'packages', 'agg-plugin', 'package.json'), JSON.stringify(pluginPkg, null, 2))
    mkdirSync(join(fixture, 'packages', 'agg-plugin', 'lib'), { recursive: true })
    writeFileSync(join(fixture, 'packages', 'agg-plugin', 'lib', 'index.js'), 'export const x = 1\n')
    writeFileSync(join(fixture, 'packages', 'agg-plugin', 'lib', 'client.js'), 'export const c = 1\n')
    return fixture
  }

  it('profile-add（聚合拓扑）：bundle + patch insert 插件连装，只登记 bundle，自检按角色分叉', () => {
    const fixture = makeAggregateFixture()
    const profile = mkdtempSync(join(tmpdir(), 'dsh-ctl-profile-agg-'))
    track(profile)
    writeFileSync(join(profile, 'package.json'), '{}\n')
    const r = runTool(PROFILE_ADD, ['--root', fixture, profile])
    expect(r.status, [r.stderr, r.stdout].filter(Boolean).join('\n')).toBe(0)
    const pm = JSON.parse(readFileSync(join(profile, 'package.json'), 'utf8'))
    expect(pm.dsh.profile.bundles, '只登记 bundle（插件进名单 = 双重挂载）').toEqual(['@acme/agg'])
    expect(existsSync(join(profile, 'node_modules', '@acme', 'agg'))).toBe(true)
    expect(existsSync(join(profile, 'node_modules', '@acme', 'agg-plugin')), 'insert 插件与 bundle 一起装进 profile').toBe(true)
  })

  it('探针派生（聚合拓扑）：纯配置 bundle 不进探针目标，insert 插件进', () => {
    const fixture = makeAggregateFixture()
    const s = JSON.parse(runTool(CLI, ['status', '--json', '--root', fixture],
      { env: { DSH_DESKTOP_MAIN_INSPECT_PORT: DEAD_INSPECT_PORT }, cwd: home }).stdout)
    expect(s.pluginTargets, 'bundle 无 main / exports["."] = 纯配置形态，不进 pluginInventory；插件才探').toEqual(['@acme/agg-plugin'])
  })

  it('dev lanes 发现：组合/独立配置与 types 工程派生 lanes，vendor 排除，--only 过滤', async () => {
    const { devLanes } = await import(pathToFileURL(DEV).href)
    const fixture = track(makeFixtureRoot({
      packages: [
        { dir: 'p-full', name: '@acme/p-full' },
        { dir: 'p-host', name: '@acme/p-host' },
        { dir: 'vendor', name: '@x/protocol' },
      ],
    }))
    writeFileSync(join(fixture, 'pnpm-workspace.yaml'), "packages:\n  - 'packages/*'\n")
    // p-full：host + client 配置 + types 工程（full 形态三件套）
    writeFileSync(join(fixture, 'packages/p-full/tsdown.host.config.ts'), '')
    writeFileSync(join(fixture, 'packages/p-full/tsdown.client.config.ts'), '')
    writeFileSync(join(fixture, 'packages/p-full/tsconfig.types.json'), '')
    // p-host：单配置（host 形态）
    writeFileSync(join(fixture, 'packages/p-host/tsdown.config.ts'), '')
    // vendor：无任何配置 → 排除
    const lanes = devLanes(fixture)
    expect(lanes.map((l) => l.label)).toEqual(['p-full:tsdown', 'p-full:types', 'p-host:tsdown'])
    expect(devLanes(fixture, { only: 'p-full' }).map((l) => l.label)).toEqual(['p-full:tsdown', 'p-full:types'])
    expect(devLanes(fixture, { only: '@acme/p-host' }).map((l) => l.label)).toEqual(['p-host:tsdown'])
    expect(devLanes(fixture, { only: 'vendor' })).toEqual([])
  })

  it('dev prune：「没被重写即陈旧」；构建失败不清理；空目录顺带回收', async () => {
    const { rebuildAndPrune } = await import(pathToFileURL(DEV).href)
    const lib = mkdtempSync(join(tmpdir(), 'dsh-ctl-prune-'))
    track(lib)
    const write = (rel: string, stale = false) => {
      const p = join(lib, rel)
      mkdirSync(dirname(p), { recursive: true })
      writeFileSync(p, 'x')
      if (stale) utimesSync(p, new Date(Date.now() - 60000), new Date(Date.now() - 60000))
    }
    // 旧产物（mtime backdated）+ 将被「构建」重写的现役产物
    write('stale.js', true)
    write('themes-CsOWmBC8.js', true) // 内容哈希 chunk 形态：按源文件名猜必误伤，mtime 界才安全
    write('types/old/keep-placeholder.d.ts', true)
    write('index.js')
    write('client.js')
    write('types/types.d.ts')
    // 「构建」：按段序重写现役产物（mtime = now > 构建开始界）
    const rewritten = ['index.js', 'client.js', 'types/types.d.ts']
    const { stale, failed } = rebuildAndPrune({
      libDir: lib,
      steps: [{ label: 'host' }, { label: 'client' }, { label: 'types' }],
      run: () => { for (const rel of rewritten) write(rel); return true },
    })
    expect(failed).toBe(false)
    expect(stale.sort()).toEqual(['stale.js', 'themes-CsOWmBC8.js', 'types/old/keep-placeholder.d.ts'].sort())
    expect(existsSync(join(lib, 'index.js'))).toBe(true)
    expect(existsSync(join(lib, 'types/types.d.ts'))).toBe(true)
    expect(existsSync(join(lib, 'types/old')), '清空的子目录顺带回收').toBe(false)
    // 构建失败：什么都不删（宁留旧产物，不留空缺）
    write('stale2.js', true)
    const failedRun = rebuildAndPrune({ libDir: lib, steps: [{ label: 'host' }], run: () => false })
    expect(failedRun.failed).toBe(true)
    expect(failedRun.stale).toEqual([])
    expect(existsSync(join(lib, 'stale2.js'))).toBe(true)
  })

  it('dsh-ctl 路由分发：工具面子命令经 cli.mjs 调度（rest 剔除子命令后透传）', () => {
    // 用最轻的 sync-pack-docs 验证路由接线；profile-add / dev-hmr 走同一条 case 形态，
    // 且 cli.mjs 顶部 import 三者，任一实现文件损坏会让本文件全部用例炸响
    const fixture = track(makeFixtureRoot({ packages: [{ dir: 'plugin-a', name: '@acme/plugin-a', bundle: true }] }))
    writeFileSync(join(fixture, 'pnpm-workspace.yaml'), "packages:\n  - 'packages/*'\n")
    writeFileSync(join(fixture, 'README.md'), '# 仓根真源\n')
    mkdirSync(join(fixture, 'packages', 'plugin-a'), { recursive: true })
    writeFileSync(join(fixture, 'packages', 'plugin-a', 'package.json'), JSON.stringify({ name: '@acme/plugin-a', version: '0.1.0' }, null, 2))
    const r = runTool(CLI, ['sync-pack-docs'], { cwd: join(fixture, 'packages', 'plugin-a') })
    expect(r.status, [r.stderr, r.stdout].filter(Boolean).join('\n')).toBe(0)
    expect(readFileSync(join(fixture, 'packages', 'plugin-a', 'README.md'), 'utf8')).toContain('仓根真源')
  })

  it('sync-pack-docs：仓根 README / LICENSE 同步进包目录；越界拒绝', () => {
    const fixture = track(makeFixtureRoot({
      packages: [{ dir: 'plugin-a', name: '@acme/plugin-a', bundle: true }],
    }))
    writeFileSync(join(fixture, 'pnpm-workspace.yaml'), "packages:\n  - 'packages/*'\n")
    writeFileSync(join(fixture, 'README.md'), '# 仓根真源\n')
    writeFileSync(join(fixture, 'LICENSE'), 'Apache-2.0\n')
    mkdirSync(join(fixture, 'packages', 'plugin-a'), { recursive: true })
    writeFileSync(join(fixture, 'packages', 'plugin-a', 'package.json'), JSON.stringify({ name: '@acme/plugin-a', version: '0.1.0' }, null, 2))
    // sync-pack-docs 无子命令概念：argv[2] 缺省 = cwd（包目录），直接跑
    const r = runTool(SYNC_PACK_DOCS, [], { cwd: join(fixture, 'packages', 'plugin-a') })
    expect(r.status, [r.stderr, r.stdout].filter(Boolean).join('\n')).toBe(0)
    expect(readFileSync(join(fixture, 'packages', 'plugin-a', 'README.md'), 'utf8')).toContain('仓根真源')
    expect(existsSync(join(fixture, 'packages', 'plugin-a', 'LICENSE'))).toBe(true)
    // 越界保护：目的地指到仓根（真源自毁形态）必须拒绝
    const bad = runTool(SYNC_PACK_DOCS, [fixture], { cwd: fixture })
    expect(bad.status).toBe(1)
    expect(bad.stderr).toMatch(/拒绝复制/)
  })

  it('manifest-deps 子路径导出：hostDeps 三件套形态正确', async () => {
    const md = await import(pathToFileURL(join(CTL_DIR, 'manifest-deps.mjs')).href)
    const manifest = { name: '@acme/x', peerDependencies: { cordis: '4' }, dependencies: { zod: '^4' }, devDependencies: { typescript: '^5' } }
    const deps = md.hostDeps(manifest)
    expect(deps.neverBundle).toEqual(['cordis'])
    expect(deps.alwaysBundle('zod')).toBe(true)
    expect(deps.alwaysBundle('cordis')).toBe(false)
    expect(deps.alwaysBundle('node:fs')).toBe(false)
    expect(deps.onlyImport).toEqual(['cordis', 'zod'])
    expect(md.runtimeAllowed(manifest, 'client', ['react'])).toEqual(['cordis', 'zod', 'react'])
  })

  it('runTool 透传 detached：持久化子进程成为独立进程组组长（0.7.1 回归护栏）', async () => {
    // 0.7.0 的 runTool 解构丢了 detached → execa 非 detached 启动 + cleanup 默认 true →
    // start 后台路径里 ctl（父）退出时 signal-exit 钩子把刚就绪的 DSH 实例一并杀掉
    // （实测「就绪 + 探针通过」后数秒即死，反复复现）。detached 一经透传，execa 的
    // cleanupOnExit 自动跳过（其源码 !cleanup || detached 即返回）。断言透传的 OS 级
    // 效果：detached 子进程经 setsid 成为独立进程组组长（pgid === pid）；丢失透传时
    // 子进程留在父进程组（pgid === 父进程组）。Windows 无 ps/pgid，跳过该断言。
    const { runTool } = await import('../run-tool.mjs')
    const child = runTool(process.execPath, ['-e', 'setTimeout(() => {}, 1500)'], { detached: true, stdio: ['ignore', 'ignore', 'ignore'] })
    child.nodeChildProcess.unref()
    const pid = String(child.nodeChildProcess.pid)
    let pgid = ''
    for (let i = 0; i < 10; i++) {
      pgid = spawnSync('ps', ['-o', 'pgid=', '-p', pid], { encoding: 'utf8' }).stdout?.trim() ?? ''
      if (pgid !== '') break
      await new Promise((r) => setTimeout(r, 100))
    }
    expect(pgid, 'detached 子进程应成为独立进程组组长（pgid === pid）').toBe(pid)
    try { process.kill(Number(pid), 'SIGKILL') } catch { /* 已退出 */ }
  })
})
