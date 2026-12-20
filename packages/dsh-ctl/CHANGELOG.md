# 变更日志（@dreamariner/dsh-ctl）

本包所有显著变更记录于此。格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)；
版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)（0.x 阶段 minor 允许破坏性变更）。

## [0.7.3] - 2026-12-20

### 变更

- 与脚手架锁步发版（DSH 版本锚 `0.3.0-rc.4`），无 ctl 变更：命令面与外部契约不变

## [0.7.2] - 2026-12-13

### 变更

- node 门槛 `>=24.9` → `^24.22.3 || >=26.13.1`（对齐 DSH 0.3.0-rc.1 的 `engines.node`；
  execa 10 自身要求 ≥22）。与脚手架锁步发版，命令面与外部契约不变。

## [0.7.1] - 2026-11-30

### 修复

- **runTool 透传 detached（0.7.0 回归）**：解构丢参使 start 后台路径以非 detached 启动
  DSH，execa cleanup（默认 true）在 ctl 退出时把实例一并杀掉，「就绪即死」。透传后
  execa 的 cleanupOnExit 对 detached 子进程自动跳过。新增行为护栏：detached 子进程
  经 setsid 成为独立进程组长（pgid === pid），撤掉透传测试即红。

## [0.7.0] - 2026-11-28

### 修复：Windows 上实例管理与工具面全线不可用

- **外部工具启动改走 execa（新增 `run-tool.mjs`）**：Windows 的 PATH 上是 `pnpm.cmd`，
  Node 20.12 / 18.20.2 起不能直接 spawn（CVE-2024-27980），旧的 `spawnSync('pnpm')`
  只会拿到 ENOENT / 无输出的 ELIFECYCLE → profile-add 的装前构建与装包、`start` 的
  构建门全部静默失败。execa 负责 PATHEXT 解析、shebang、cmd.exe 包装与参数转义，
  并提供 `killDescendants`（Windows = `taskkill /T /F`）。
- **平台差异收口到新增 `platform.mjs`**：应用默认路径（macOS `/Applications` /
  Windows `%LOCALAPPDATA%\\Programs\\DeepSeek Harness`）、版本门（macOS PlistBuddy /
  Windows 解析 `resources\\app.asar` 里的 package.json）、进程表（`ps` /
  `Get-CimInstance Win32_Process`）、杀进程树（SIGKILL / `taskkill /T /F`）。
  Linux 无桌面发行版：实例管理显式报错并指路 `DSH_DESKTOP_FORM=dev`。
- **退出路径不再直接 `process.exit`**：Windows 上 fetch 之后立即退出会撞 libuv 断言
  （0xC0000409，3 个以上套接字句柄必现）。改为抛哨兵 + 顶层设 `process.exitCode`，
  让事件循环自然排空；同时取消所有未读的 fetch 响应体（`res.body?.cancel()`）。
- **dev 的 bin 解析按 PATHEXT 优先 `.exe` / `.cmd`**：不再落到 `.bin` 里的无扩展名
  sh 脚本；watcher 经 execa 启动并带 `killDescendants`，退出不留孤儿。
- **dev 陈旧产物清单分隔符统一为 `/`**（Windows 之前输出 `\`，日志与断言跨平台不一致）。

### 变更

- **「零依赖」红线撤回**（0.6.0 误写）：运行期依赖白名单 = `execa`（跨平台启动）+
  `js-yaml`（patch 解析，不再从宿主仓借用）。
- node 下限 `>=20` → `>=24.9`（对齐 DSH 宿主；execa 10 自身要求 ≥22）。

## [0.6.0] - 2026-11-22

> 首个发行版（**锁步版本**：与脚手架永远同号，发布时根 package.json / src/manifest.ts
> DSH_CTL_VERSION / 本文件三处一起改）。内容承接脚手架模板副本形态的 dsh-ctl.mjs 标准面（随 0.6.0 一并首发）
> （此前以「模板副本」形态住各插件仓 scripts/dsh-ctl.mjs，升级靠整文件覆盖，包化终结该维护面）。

### 新增

- **五步重启**：在飞回合守卫 → 优雅停止 → 新鲜度构建 → 启动 → 就绪装载探针
- **在飞回合守卫「问运行时」**：优先走实例 Web API `session/list` 的 `running` 标志
  （agents 实时状态，含子代理），RPC 不可达回退转录本扫描（2 小时内活跃会话的未配对
  turn）；实例没在跑直接放行。默认开（`DSH_INFLIGHT_GUARD=0` 显式关），`DSH_FORCE_STOP=1`
  越过；`--wait-quiet N`（或 `DSH_WAIT_QUIET`）把拦改等，每 3 秒复评直到安静或超时
- **agent 委托重启 `restart --detached`**：回合内直接 restart 会自杀（DSH 退出清理按
  进程组收割工具子进程），--detached 把重启 re-exec 到新会话的托管进程（脱离宿主进程组），
  等安静（默认 120 秒）后走完整五步，全程日志落 `$DSH_HOME/logs/dsh-ctl-restart.log`
- **构建门新鲜度驱动**：产物 `lib/index.js` 缺失或比 `src/` 最新 mtime 旧才 build
  （只核有 build 脚本的包；protocol 这类 `./src/*` 源码透传 vendor 无 lib，不参与）；
  构建失败阻断不变。`DSH_SKIP_BUILD=1` 强制跳过
- **装载探针并入启动就绪**：后台 start / restart 在 URL 可达后继续查
  `pluginInventory/list` 直到探针目标全部 active（约 90 秒上限），未装载 / 非 active
  按退出码 5/4 失败并给指引；`DSH_SKIP_PROBE=1` 跳过
- **运行时发现（取代模板占位符）**：仓库根（`--root` > `DSH_ROOT` > cwd 向上找带
  `dshVersion`/`dsh` 字段的 manifest）与探针目标（`--plugin` 可重复 > `DSH_PLUGIN_NAME`
  > 根 manifest `dsh.probeTargets` > `dsh.bundle` 持有者自动派生）；
  `status --json` 新增 `pluginTargets` 字段
- **包形态扩展为插件仓标准工具面**：新增 `profile-add`（安装目标 = 全部
  dsh.bundle 持有者，多插件仓全量装载；--plugin 可选子集）、`dev-hmr`（js-yaml
  从宿主仓借用，零依赖红线不破；借用按 `Type`/`load`/`dump` 能力校验，js-yaml 5
  无 `Type` 构造器会被跳过找 4.x）、`sync-pack-docs`（workspace 根向上发现）、
  `./manifest-deps` 子路径导出（tsdown 配置的依赖决策表单一来源，纯函数）。
  原以「模板副本」住各仓的这四件脚本随本版一并终结
- **接口定稿：三工具并入 `dsh-ctl` 子命令**（未发布窗口内定稿，无兼容包袱）：bin 面
  收敛为单个 `dsh-ctl`，三个工具实现 main() 化经 cli.mjs 路由（`isMainEntry` 参数化，
  各文件保留直跑能力；环形导入靠函数声明提升语义成立）。生成仓 scripts 用
  `dsh-ctl profile-add` / `dsh-ctl dev-hmr` / `dsh-ctl sync-pack-docs` 形态
- **聚合拓扑一等公民**（一个 bundle 挂多个插件，正常 DSH 形态）：安装目标与探针目标
  派生都认 bundle patch（`dsh.bundle.patch` 声明）里的 `- insert:` 行（DSH 原生真源），
  加插件 = patch 加一行 insert，零新 manifest 字段。profile-add 把 bundle 与插件连装
  进 profile 但**只登记 bundle**（插件进 bundles 名单 = 双重挂载），自检按角色分叉
  （bundle 查声明与入口产物；insert 插件查 `exports["."]` / `exports["./client"]`
  产物存在；patch 引用本仓之外的包名告警不装）。探针派生 = 运行时能力的 bundle
  （纯配置 bundle 不进 pluginInventory，探了必假失败）∪ insert 插件。js-yaml 借用与
  `!!js` 方言透传 schema 提为共享件（hostYaml / dshYamlSchema）。据此内部聚合仓的
  仓自有安装脚本退役（profile:add → `dsh-ctl profile-add`）
- 教训 5 入册：拒绝 `app.relaunch()`（relauncher 丢 stdout，新实例 URL 不落日志，
  URL/token 发现链断裂），restart 保持「inspector 优雅停 + 本工具 spawn 起」
- `manifest-deps.d.mts` 声明面：manifest-deps.mjs 是裸 JS，消费方（生成仓护栏 spec
  的静态包引用）在 `tsc --noEmit` 下 TS7016；伴生声明文件随 files 发行，TS 从 exports
  map 指向的 .mjs 旁找到它，所有消费方的根 typecheck 修复
- `profile-add` 自检补 `exports['./types']` 产物存在性检查（full 形态的公开类型子
  路径，typert.remote-client.d.ts 的类型链入口；缺失 = build 的 tsc 段没跑成）
- **新子命令 `dev`**：watch 编排 + 陈旧产物清理。lanes 发现（workspace 扫 packages/*，
  single 即根；有 tsdown 配置或 tsconfig.types.json 的包才算）：组合 `tsdown --watch`
  （host + client）与 `tsc --watch`（types 工程）；`--only` / `--typecheck` / `--no-prune`；
  前缀输出、单路退出全停（SIGTERM → 1.5s → SIGKILL）。删除检测用轮询（2s，fs.watch
  沙箱下 EMFILE 异步报）→ 该包按 build 段序完整重建 → mtime 界清理「没被重写」的
  产物（哈希 chunk 零误伤；失败不清理）。bin 解析：包级 .bin → 仓根 .bin → PATH
