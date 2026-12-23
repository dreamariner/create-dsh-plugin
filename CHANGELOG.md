# 变更日志（Changelog）

本仓所有显著变更记录于此。格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)；
版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)（0.x 阶段 minor 允许破坏性变更）。

## [Unreleased]

## [0.7.3] - 2026-12-20

### Changed

- DSH 版本锚 `0.3.0-rc.1` → `0.3.0-rc.4`（`src/manifest.ts` 的 `DSH_VERSION`）：生成物
  peer 范围、`engines.dsh`、typert 生成器 / 协议包 dev 精确钉随动，上界 `<0.4.0-0` 不变。
  下界 = 锚是既有规则，所以新生成的插件在 rc.1 到 rc.3 的宿主上不装载；存量插件仓的
  peer 范围与 `engines.dsh` 不受本包影响
- 宿主共享依赖随动：schemastery 3.20.0 → 3.20.1（peer `>=3.20.0 <4.0.0-0` 不变）、
  `@deepseek-ai/cordis` 4.2.0 → 4.2.1（0.3.0-rc.4 的 vendor 实况）
- rc.1 → rc.4 上游的协议源与 ui-primitives / ui-theme 零变化，模板本身无代码改动；
  Node 门槛（`^24.22.3 || >=26.13.1`）与 react 钉值（`^19.3.1` / `~19.3.2`）不变
- dsh-ctl 0.7.3（锁步），见 [packages/dsh-ctl/CHANGELOG.md](packages/dsh-ctl/CHANGELOG.md)

## [0.7.2] - 2026-12-13

### Changed

- DSH 版本锚 `0.2.2-rc.5` → `0.3.0-rc.1`（`src/manifest.ts` 的 `DSH_VERSION`）：生成物
  peer 范围、`engines.dsh`、typert 生成器 / 协议包 dev 精确钉随动；上界 `<0.3.0-0` →
  `<0.4.0-0`。0.3.0 的宿主按 `engines.dsh` 整包拒载，锚停在 rc.5 的存量插件在 0.3.0
  宿主下不装载（宿主日志 `dsh: skipping profile bundle`），各插件仓同步锚即可恢复
- 宿主共享依赖随动：schemastery 3.19.0 → 3.20.0（peer `>=3.20.0 <4.0.0-0`）、
  `@deepseek-ai/cordis` 4.1.0 → 4.2.0（0.3.0-rc.1 的 vendor 实况）
- client 形态的 react devDeps `^18.2.0` → `^19.3.1`、`@types/react` `^18.2.0` → `~19.3.2`：
  0.3.0 的 ui-react 行供给 React 19。React 19 类型没有全局 `JSX` 命名空间，组件返回
  类型要写 `React.JSX.Element`（模板本身只用 `ReactNode`，无需改）
- node 门槛 `>=24.9` → `^24.22.3 || >=26.13.1`（对齐 DSH 官方 `engines.node`，Node 25
  不在范围）；README / SKILL / 生成项目模板的文案一并更新
- dsh-ctl 0.7.2（锁步），见 [packages/dsh-ctl/CHANGELOG.md](packages/dsh-ctl/CHANGELOG.md)

### Added

- 渲染自测新增 `engines.dsh` 断言（下界 = 锚，上界挡住下一版的全部预发布）与
  `@types/react` 断言

## [0.7.1] - 2026-11-30

### Fixed

- **start 后台路径「就绪即死」（0.7.0 回归，实机反复复现）**：`run-tool.mjs` 的
  `runTool()` 解构只转发固定选项集，把 start 传的 `detached: true` 丢了。DSH 以非
  detached 启动后，execa 的 `cleanup` 默认 true（signal-exit 钩子）在 ctl 进程退出时
  把刚就绪的实例一并杀掉，实测「✓ 就绪 + ✓ 装载探针通过」后数秒即死，stop / restart
  全线不可用。修复 = 转发 detached（透传后 execa 的 cleanupOnExit 自动跳过）；
  新增回归护栏测试，断言 detached 子进程经 setsid 成为独立进程组组长（pgid === pid），
  撤掉透传该测试即红。

## [0.7.0] - 2026-11-28

### Fixed：真正跨平台（macOS + Windows）

- **dsh-ctl 0.7.0（锁步）**：Windows 上实例管理与工具面全线不可用的根因修复。外部工具
  启动统一走 execa（`pnpm.cmd` 不能直接 spawn）；应用路径 / 版本门 / 进程表 / 杀进程树
  收口到新 `platform.mjs`；退出改哨兵 + `process.exitCode`（fetch 后直接 `process.exit`
  会撞 libuv 断言 0xC0000409）。详见 [packages/dsh-ctl/CHANGELOG.md](packages/dsh-ctl/CHANGELOG.md)
- **脚手架自身的 pnpm 调用**（新增 `src/run-pnpm.ts`）：create / add 收尾的
  `pnpm install` 同样改 execa，Windows 上不再 ENOENT
- **重排（rearrange）路径分隔符**：用户内容收集 / 搬运 / 清理按 `/` 归一。Windows 上
  「形态推断失败 → 旧代码不清理、`.template` 找错位置」的 5 处失败修复
- **client 段构建关 sourcemap（模板层系统性缺陷收口）**：client / full 两形态的 client
  构建模板原写 `sourcemap: true`，而生成物 files 白名单收 lib 整目录，client.js.map 的
  sourcesContent 会把 src 与内联依赖全文打进 npm 包，等于发布包自带源码（2026-11-27
  实测数 MB）。模板改 `sourcemap: false` 并加渲染断言；已生成的仓由各自的 bundle-shape
  守卫补齐（notify / image-design / minimax 既有，ledger / pilot / 内部聚合仓 memory 本波补）
- **依赖与版本门槛**：「零依赖」红线撤回（0.6.0 误写）；运行期依赖 =
  `execa` + `js-yaml`；node 下限 `>=20` → `>=24.9`（对齐 DSH 宿主）
- **文档**：README / SKILL / dsh-ctl README 的平台支持表与依赖纪律同步；SKILL 的
  node「三层」简化为统一门槛 `>=24.9`
- **发布顺序与换轨**：`^0.7.0` 未上线前，生成仓 `pnpm install` 必然 404（已在 README
  的发布节写清）；既有插件仓换轨要**手改** devDependency 范围（caret 不跨 0.x minor，
  `^0.6.0` 解析不到 0.7.0）

## [0.6.0] - 2026-11-22

### Added

- **restart 流程重设计（五步）**：在飞回合守卫 → 优雅停止 → 新鲜度构建 → 启动 →
  就绪装载探针。守卫升级为「问运行时」：优先实例 Web API `session/list` 的 `running`
  标志（agents 实时状态，含子代理），RPC 不可达回退转录本扫描；语义从 opt-in 改为
  **默认开**（`DSH_INFLIGHT_GUARD=0` 显式关，旧值 `=1` 兼容），`DSH_FORCE_STOP=1` 越过
  不变；`--wait-quiet N`（或 `DSH_WAIT_QUIET`）把拦改等，每 3 秒复评直到安静或超时。
  **agent 委托重启 `dsh:restart --detached`**：回合内直接 restart 会自杀（DSH 退出
  清理按进程组收割工具子进程，start 轮不到执行），--detached 把重启 re-exec 到脱离
  宿主进程组的托管进程，等安静（默认 120 秒）后走完整五步，全程日志落
  `$DSH_HOME/logs/dsh-ctl-restart.log`。构建门改**新鲜度驱动**（`lib/index.js` 缺失
  或早于 `src/` 最新 mtime 才 build，失败阻断不变）；装载探针并入启动就绪（URL 可达
  后查 `pluginInventory/list` 直到本插件 active，约 90 秒上限，未装载 / 非 active 按
  退出码 5/4 失败并给指引）
- **dsh-ctl 包化（终结「模板副本」维护面）**：DSH 实例管理标准面从
  `templates/common/scripts/dsh-ctl.mjs.tpl` 副本迁出，成为本仓 workspace 成员包
  [packages/dsh-ctl](packages/dsh-ctl/)（`@dreamariner/dsh-ctl`，零依赖单文件 cli.mjs）。
  **锁步版本**：ctl 与脚手架永远同号（内容耦合高，分开编号只制造漂移认知），发布 =
  根 package.json / `DSH_CTL_VERSION` / ctl 包三处一起改（机械校验在
  tests/render.spec.ts）。生成仓不再渲染 `scripts/dsh-ctl.mjs`，改由
  devDependency `^DSH_CTL_VERSION` + bin scripts（`dsh-ctl start` 等，pnpm 自动链）；
  升级实例管理 = 子仓 `pnpm update @dreamariner/dsh-ctl`，不再逐仓覆盖文件
- **运行时发现取代模板占位符**（dsh-ctl 包，见其 CHANGELOG）：仓库根
  （`--root` > `DSH_ROOT` > cwd 向上找带 `dshVersion`/`dsh` 字段的 manifest）与探针目标
  （`--plugin` 可重复 > `DSH_PLUGIN_NAME` > 根 manifest `dsh.probeTargets` >
  `dsh.bundle` 持有者自动派生）。顺带修正一处旧缺陷：workspace 布局的副本探针只钉
  第一个插件名，派生后本仓全部 dsh.bundle 持有者都进探针；聚合仓拓扑（bundle 在聚合包、运行时插件在另一包）用根 manifest 显式 `dsh.probeTargets` 声明
- **工具面全部包化**（同一次重设计的第二阶段）：profile-add / dev-hmr /
  sync-pack-docs / manifest-deps 四件模板脚本也迁入 dsh-ctl 包（三个工具实现 +
  `./manifest-deps` 子路径导出），生成仓 scripts/ 只剩 full 形态的 ensure-protocol
  （preinstall 先于依赖安装，bin 不可用，必须住仓）。模板占位符
  `__PACKAGE_NAME__` / `__SELF_LINK_SUFFIX__` / `__PACKAGE_MANAGER__` /
  `__MANIFEST_DEPS_REL__` 全部退役（运行时发现取代）。顺带修掉旧模板的两处缺口：
  多插件 workspace 仓的 profile 安装只装第一个插件（现装全部 dsh.bundle 持有者）；
  插件包 tsdown 配置对 scripts/lib 的相对路径引用（现走包版本化导入）；
  dev-hmr 的 js-yaml 借用补能力校验（js-yaml 5 起 `Type` 构造器没了，
  解析成功 ≠ 可用，实测 media-platforms-center 根壳无 js-yaml、回落撞上插件包的
  js-yaml 5 暴露此洞）
- **工具面收敛为 dsh-ctl 子命令**（同版内接口定稿，未发布故无兼容包袱）：三个独立
  bin（dsh-profile-add / dsh-dev-hmr / dsh-sync-pack-docs）退役，bins 收敛为单个
  `dsh-ctl`，三个工具实现 main() 化经 cli.mjs 路由（isMainEntry 参数化，各文件保留
  直跑能力；环形导入靠函数声明提升语义成立）。生成仓 scripts 相应改为
  `dsh-ctl profile-add` / `dsh-ctl dev-hmr` / `dsh-ctl sync-pack-docs`。
  rearrange 补配置面改写步骤：删旧副本的配套动作（scripts 三代口径精确映射 + tsdown
  manifest-deps 导入改包引用 + import-guard 改静态包引用 + ctl devDep 按引用面注入），
  存量仓升级不再「删了文件不改引用」
- **聚合拓扑一等公民**（一个 bundle 挂多个插件，正常 DSH 形态，内部聚合仓是首个实例）：
  profile-add 的安装目标与 dsh-ctl 的探针目标派生都认 bundle patch（`dsh.bundle.patch`
  声明）里的 `- insert:` 行（DSH 原生真源），加插件 = patch 加一行 insert，零新
  manifest 字段。安装时 bundle 与插件连装但**只登记 bundle**（插件进 bundles 名单 =
  双重挂载），自检按角色分叉；探针派生 = 运行时能力的 bundle（纯配置 bundle 不进
  pluginInventory，探了必假失败）∪ insert 插件。内部聚合仓据此收敛：仓自有安装脚本
  退役，profile:add → `dsh-ctl profile-add`，bootstrap.sh 委托标准件
- **full 模板补公开类型子路径（types 段）**：typert 生成器要求 Remote 边界类型从公开
  非根类型子路径导出（生成的 lib/typert.remote-client.d.ts 从 `@pkg/types` import），
  但模板从来没有这段：每个真实 full 仓（notify / image-design / 内部聚合仓的 memory 插件）
  都独立手工补过同一套。现模板补齐：`tsconfig.types.json` + `src/contract.ts`（边界
  类型单一来源）+ `src/types.ts`（`export type *` 转发口，tsdown host 段出 lib/types.js
  空壳）+ build 末段 `tsc -p tsconfig.types.json` + exports['./types']；demo remote
  face 改从 contract.ts 引边界类型（生成器约束进模板注释）。profile-add 自检相应补
  `./types` 产物存在性检查。同批：`manifest-deps.d.mts` 声明面：manifest-deps 是
  裸 .mjs，生成仓 import-guard 静态包引用后在根 `tsc --noEmit` 下 TS7016（notify
  实测带伤），伴生声明文件修复所有消费方
- **dev 编排进标准件（`dsh-ctl dev`）**：替代根壳的 `pnpm -r --parallel dev` 与包级
  `tsdown --watch`。每包两路 lane（组合 `tsdown --watch`：host + client 两段；
  `tsc --watch`：types 工程，若有 `tsconfig.types.json`），输出带 `[包:段]` 前缀，
  单路退出即整体收手（半新半旧比直接停更误导）；可选 `--typecheck`（根 typecheck
  lane）、`--only <包名>`、`--no-prune`。**删源文件自动清理陈旧产物**：轮询检测
  （2s；不用 fs.watch，沙箱下 EMFILE 异步报极易漏）→ 该包按 build 段序完整重建 →
  删掉重建期间没被重写的产物（mtime 界判定，哈希 chunk 零误伤；构建失败不清理）。
  机制移植自聚合仓 dev-watch 的实测版本（EMFILE / 哈希误伤 / 失败保产物三个教训
  一并入库）。生成仓 dev scripts 相应改 `dsh-ctl dev`
- 本仓 workspace 化：根包不变，新增 `pnpm-workspace.yaml`（packages/*）与
  packages/dsh-ctl（含自己的 CHANGELOG / README / 测试套件，原各仓副本的护栏用例迁入）

### Changed

- 生成仓的 `pnpm dsh:*` 命令名与语义全部不变，仅底层从「本地脚本」换成「bin 调用」；
  模板文档（AGENTS.md.tpl / README.tpl）的实例管理段落口径同步
- `stop` / `restart` 的守卫判据信息带来源标注（runtime / transcript / not-running），误拦时可一眼看出走了哪条判据
- 发布节奏：两个包各自 `pnpm publish`，见 README「发布」节

## [0.5.0] - 2026-11-19

> 本版是自 0.3.2（npm 上最后一个发布版）之后的第一个发布版。0.4.0 / 0.4.1 / 0.4.2
> 只存在于 git，从未发布到 npm，其内容并入本版。

### Added

- **DSH 实例管理上浮为标准能力**（原 0.4.0）：`dsh-ctl.mjs` 升级为「机制 + 门 + 可测试
  导出面」三合一：isMain 双形态（护栏测试可 import）、仓根 `.env` 自动加载（真实环境变量
  优先，.env 只补缺）、版本门（根 manifest 的 `dshVersion` 对账官方打包版
  `CFBundleShortVersionString`，不符拒启，`DSH_ALLOW_VERSION_MISMATCH=1` 越过）、
  在飞回合守卫（`DSH_INFLIGHT_GUARD=1`，stop / restart 前扫 2 小时内活跃会话）、
  `status --json` 与 `record` 子命令。根 manifest 发射 `dshVersion` 字段作为对账源
- **full 形态构建拆 host / client 两段按序跑**（原 0.4.2）：生成结构从单
  `tsdown.config.ts` 变为三份（`tsdown.host.config.ts` / `tsdown.client.config.ts` /
  `tsdown.config.ts` 只作 dev watch 组合），插件包 build 与 prepare 按序跑两段。
  原因：client 产物要内联 host 段**当轮**生成的 `lib/typert.remote-client.js`，并行跑会
  内联上一轮的旧 wire 契约（fresh clone 时甚至解析不到该文件）。host / client 形态不变

### 修正

- **协议包两半边口径定案**（原 0.4.1）：删掉 full 形态 README 里「client 侧要把
  `@deepseek-ai/dsh-typert-protocol` 加进 `EXTERNALS`」的错误指引（渲染进程模块表种子
  没有协议包，外置后 client 的 require 会 `missed the module table`，插件 client 静默
  失效）。正确口径：host 外置 / client 内联，且内联的是 npm 发布副本而非 vendor
  submodule。依据沉淀进 README、生成项目 AGENTS.md 模板、SKILL.md 与 tsdown 模板注释
- **add 模式的仓根路径显示为空**：`displayPath` 在目标目录 = cwd 时返回空串，输出里出现
  「（仓根：）」与一条空掉的 `cd` 指令（add 缺省目标就是 cwd）。改为返回 `.`，前缀判断
  收紧到目录分隔符（免得 `/tmp/cwd-2` 这类同前缀兄弟目录被误判成子目录）
- **协议声明源补挂指引用错 URL**：挂载失败时打印的手动命令写死内置默认 URL，用户传了
  `--protocol-url` 时被忽略（挂错声明源 = 生成器编出错的 wire 契约）。改为回显实际用的 URL
- **submodule 可能挂到外层仓**：目标目录落在别的 git 仓内时（本仓被跳过 git init），
  `git submodule add` 会把声明源指针登记到**外层仓**。挂载前检测并明确告警
- **生成项目里的构建配置名过期**：full 生成项目的源码注释仍指向旧的单配置
  `tsdown.config.ts`（codegen 实际在 `tsdown.host.config.ts`、client 产物在
  `tsdown.client.config.ts`）。按形态给准
- **单包 README 模板条件块笔误**：`<!--#if client|client-->`（等价于 client）改回
  `<!--#if client-->`
- **`--help` 的 create 说明停留在布局分家之前**：仍说一律 workspace，改为按形态说明
  （host / client 单包，full 是 workspace）
- **仓 README 的发布钩子名过期**：`prepublishOnly` 改为实际的 `prepare`
- **node 版本口径矛盾（三处）**：脚手架与 SKILL 都说 node ≥ 20，但①实例管理命令
  （`pnpm dsh:*`）走主进程 inspector 通道、用全局 `WebSocket`（node 20 没有），node 20
  上会直接报「需 node ≥ 22」；②生成项目要跟 DSH 宿主对齐：DSH 官方
  `engines.node: >=24.9.0`（`docs/development.md` 同；自 0.2.1-rc.2 起不再支持 Node 22），
  插件作者要在本机跑 DSH 验插件 → 实际门槛是 24.9；而生成项目自带的 vitest 5 / tsdown
  0.22 本身只要 22.18（被 24.9 盖住）。口径改成分三层写清：生成项目开发环境 ≥ 24.9
  （对齐 DSH 宿主）；跑已发布的包本体 ≥ 20；实例管理命令 ≥ 22（被 24.9 盖住）
  （SKILL 前置条件、脚手架 README、生成项目 README 与 AGENTS.md 模板同步）
- **占位符名单三处各写一份**：替换正则、`substitutionsOf` 的键、测试的残留断言各有一份
  手写名单。加占位符时若漏改替换正则，`__X__` 会原样留在生成文件里，而测试的残留断言
  用的也是另一份名单、同样不含它 → 两条防线同时漏，坏东西静默出厂。改为抽一份常量
  `PLACEHOLDERS`（替换正则与测试都从它派生），并把残留断言换成通用形状扫描
  （只放行 DSH 的 `__ModuleLoader__`），名单外的漏网占位符也抓得到
- **跨形态重排会覆盖用户的代码，旧布局的目录还留在仓根**：`create --dir` 指向非空仓 =
  跨形态重排。此前①渲染阶段直接拿模板盖掉用户已有的 src/ tests/ locale/ icon.svg
  （用户写的逻辑被冲掉）；②重排后旧布局的路径（src/ tests/ locale/ icon.svg
  cordis.patch.yml tsdown.config.ts lib/）一直躺在仓根，两套布局叠在一起，仓根那个旧
  tsdown.config.ts 还是个隐患。改为四条纪律：①重排模式下用户可编辑的内容面**不覆盖**
  （模板只补缺失的）；②旧布局的插件内容**搬进**新布局的插件包（用户版占位；与新形态
  模板同名的代码文件，模板版备份成 `<文件>.template`，两边都留）；③与旧形态模板渲染
  **逐字节一致**的文件 = 未改动的模板文件，不搬运，直接清理让新形态模板原位生效
  （否则连没动过演示代码的仓 full → host 都会开箱构建红：搬过去的 remote.ts 值导入
  协议包，host / client 形态没有这个依赖）；④搬完删掉旧路径与旧布局的孤儿配置，仓根
  只剩新布局的结构。配套处理：workspace → single 方向若 packages/ 里还有别的插件包或
  杂散文件则**不清理**（不替你决定删哪个）并给出告警；搬运时按文件推断旧形态，与旧
  模板渲染比对；跨形态搬进来的死半边代码（full → host 的 src/remote.ts、src/client/）
  与断链的 Remote 接线给出明说构建会红的告警；typert 面安装态护栏的报错文案区分
  「忘了 build」与「src/index.ts 没 re-export Remote」
- **重排清理自查（发版前第二轮审计，8 处）**：①workspace → single 方向把插件包里用户
  改过的 cordis.patch.yml 直接删掉（单包 → workspace 方向有搬运、这个方向漏了）：同样
  搬运（内容一致不算冲突，不同才备份）；②tests/setup.ts 是用户可编辑的测试夹具（模板
  明说让用户改），却被当成护栏 spec 不搬运，重排时用户改的隔离逻辑被静默删掉：改按
  用户内容搬运；③非脚手架生成的非空目录会被 create --dir 直接重写 package.json 等
  配置面：改为拒绝（.DS_Store / .git / Thumbs.db 这类噪音不算非空）；④workspace →
  single 留下 full 布局的孤儿文件（tsconfig.host.json、scripts/sync-pack-docs.mjs、
  scripts/ensure-protocol.mjs、client 形态下的 dev-hmr.mjs、只登记 protocol 的
  .gitmodules）：按新形态清理，.gitmodules 含其他 submodule 时保留并告警，protocol 的
  git 登记给出 `git rm -r --cached` 指引（git 索引不代改）；⑤死半边与断链告警（见上
  条）；⑥冲突备份污染 npm 包（files 白名单的 locale 是整目录收录，zh.json.template 会
  进 tarball）：备份只对代码面（src/ tests/），locale 与 icon 用户版直接占位；⑦上次
  重排留下的 .template 备份会被本次覆盖：已存在则跳过；⑧oldPackageName 读不出来时仍
  乐观搬运 bundle patch：改为保守不搬并告警
- **client 形态的宿主半边从来没被构建（client 插件装不进 profile）**：manifest 的 `main` /
  `exports['.']` 都指向 `./lib/index.js`，但 client 形态只构建 `lib/client.js` →
  `src/index.ts` 那个空 apply 宿主壳是**死代码**，产物根本不存在。后果：①
  `pnpm profile:add` 的产物自检直接失败（「入口产物缺失：.../lib/index.js」）→ client
  插件**装不进任何 profile**；②发布到 npm 的包入口指向不存在的文件，bundle patch 的
  插件行解析不到 → 装载断链（插件静默不出现）。官方 decoration 模板同时发布 index.js
  （宿主壳）与 client.js（浏览器半边），本仓与它对齐：client 形态也拆两段构建
  （`tsdown.host.config.ts` 出 `lib/index.js`，`tsdown.client.config.ts` 出
  `lib/client.js`，`tsdown.config.ts` 只给 `pnpm dev` 的 watch），build 与 prepare 按序
  跑两段，`src/index.ts` 不再是死代码。三形态的配置结构就此统一：host 单配置，
  client / full 双段 + 组合
- **node 20.0–20.10 上脚手架自身会崩**：模板定位用了 `import.meta.dirname`（node ≥ 20.11
  才有，engines 声明的却是 >=20），`add(full)` 追加到还没有 `tsconfig.host.json` 的仓时
  取路径直接抛 TypeError。改为用 `import.meta.url` 定位模板目录（与渲染层共用同一份
  路径解析），engines 维持 `>=20`
- **脚手架自身的构建用了已废弃的 tsdown API**：`noExternal` 自 tsdown 0.22 起打 WARN、
  未来大版本会移除。改为 `deps.alwaysBundle`（语义等价：全量内联，产物零裸 import）
- **模板注释的破折号清理**：`dsh-ctl.mjs.tpl` 一处历史残留的「——」（zero 知识库行文
  规范禁用），改用冒号衔接

### Changed

- DSH 版本锚 `0.2.2-rc.2` → `0.2.2-rc.5`（`src/manifest.ts` 的 `DSH_VERSION`）：生成物
  peer 范围、`engines.dsh`、typert 生成器 / 协议包 dev 精确钉随动；schemastery 3.19.0 /
  cordis 4.1.0 不变
- SKILL.md 的行为版本口径同步（0.4.x 未发布，行为版本按 0.5.0 记）

## [0.4.2] - 2026-11-18

> 此版本未发布到 npm（只存在于 git），其内容随 0.5.0 一起交付。

### 修正

- full 形态构建拆成 host / client 两段按序跑。此前模板是单一 `tsdown.config.ts` 数组
  配置，两段并行：client 产物要内联 host 段**当轮**生成的 `lib/typert.remote-client.js`
  （typertPlugin 在 host 段构建时生成 wire 契约），并行跑会让 client 内联上一轮的旧
  契约（`src/remote.ts` 方法增删后客户端与宿主对不上），fresh clone 时甚至解析不到该文件
- 生成结构变化：full 插件包从单 `tsdown.config.ts` 变为三份
  （`tsdown.host.config.ts` / `tsdown.client.config.ts` / `tsdown.config.ts` 仅作 dev
  watch 组合，两段并行，交付构建勿用）；插件包 build 与 prepare 按序跑两段
  （prepare = `pnpm run build && node ../../scripts/sync-pack-docs.mjs`）。host / client
  形态不变（仍单配置），add 追加插件按形态取用
- 文档同步：README（开发说明 / 结构树 / 依赖纪律 / typert 构建接线）、生成项目 AGENTS.md
  模板（红线新增「构建顺序：host 段先、client 段后」，协议包口径的引用改指
  `tsdown.client.config.ts`）、SKILL.md（构建顺序 + 存量仓拆分指引）。实测参照：
  dsh-notify 已按此形态运行（2026-11-17 清空 lib/ 从零构建验证过）

## [0.4.1] - 2026-11-18

> 此版本未发布到 npm（只存在于 git），其内容随 0.5.0 一起交付。

### 修正

- 删除 full 形态 README「client 侧消费」里「把 `@deepseek-ai/dsh-typert-protocol` 加进
  client 段 `EXTERNALS`」的错误指引：渲染进程模块表种子（DSH `packages/client/web/src/
  platform.ts` 的 `PLATFORM_MODULES`）没有协议包，协议包也无 client 模块行，
  `dsh.client.external` 请求只能落到种子或别的 client 模块行，外置后 client 的 require
  会 `missed the module table`（插件 client 静默失效）。「内联解析不到」的预期也被协议包
  devDep 裸精确 pin 掩盖（构建期解析得到，静默内联成功）
- 正确口径沉淀进四处，生成的项目开箱自带依据：README（协议包两半边不对称：host 外置 /
  client 内联，内联的是 npm 发布副本而非 vendor submodule）、生成项目 AGENTS.md 模板
  （形态速记新增一条 + typert 纪律红线补 client 半边口径）、SKILL.md（typert 纪律）、
  `tsdown/full.ts.tpl` client 段注释。依据：DSH `packages/client/tsdown.client.ts` 的
  `INLINE_SAFE` / `GENERATED_REMOTE`（no runtime identity to share）与官方 client 装配
  `api/remotes/src/client` 的实践；实证：dsh-notify / dsh-ledger / dsh-pilot 与
  内部聚合仓 memory 插件，共四个 full 插件 client 产物逐一同构（协议包与 zod 内联、react 外置、
  自挂载）

## [0.4.0] - 2026-11-16

> 此版本未发布到 npm（只存在于 git），其内容随 0.5.0 一起交付。

### Added

- `dsh-ctl.mjs` 实例管理升级为「机制 + 门 + 可测试导出面」三合一（机制借自早期插件仓
  instance-control 的实测经验，随实例控制统一上浮为标准能力）：
  - **导出化**：isMain 双形态，护栏测试可 `import { status, stop, probe, … }`
  - **仓根 .env 自动加载**：真实环境变量优先、.env 只补缺、缺失静默 no-op（内联实现，
    不新增模板文件）；机密仍只进 `~/.dsh/.env`，仓根 .env 只放路径/端口/形态/开关
  - **版本门**：根 manifest 有 `dshVersion` 字段时，启动前对账官方打包版
    `CFBundleShortVersionString`，不符拒启（`DSH_ALLOW_VERSION_MISMATCH=1` 越过）；
    字段缺失 = 门不启用，存量仓零影响
  - **在飞回合守卫**：`DSH_INFLIGHT_GUARD=1` 开启后，stop/restart 前扫 `$DSH_HOME/sessions`
    下 2 小时内活跃会话（session.v*.jsonl 取最大版本判读），turn/start 无配对 turn/end
    即拦下（`DSH_FORCE_STOP=1` 越过）
  - `status --json`（供 automation）与 `record` 子命令（wrapper 型启动脚本注入状态）
- 根 manifest 发射 `dshVersion` 字段（= DSH 版本锚，版本门的对账源；single 布局落包 manifest）

## [0.3.2] - 2026-11-13

### Changed

- DSH 版本锚 `0.2.2-rc.1` → `0.2.2-rc.2`（`src/manifest.ts` 的 `DSH_VERSION`）：生成物 peer 范围、
  typert-generator / typert-protocol dev 精确钉同步。vendor 数值不变（cordis 4.1.0、schemastery 3.19.0）
- full 形态生成物 `files` 增加 `lib/typert.remote-client.d.ts.map`：DSH 0.2.2-rc.2 的 typert 生成器
  硬性要求 remote-client 的 declaration map 入列（生成的 d.ts 带 sourceMappingURL，map 随包发行），
  缺它构建期直接报「package files must include lib/typert.remote-client.d.ts.map」
- full 形态生成物 dependencies 的 zod `^4.4.3` → `^4.6.6`：上游协议包 0.2.2-rc.2 起精确 pin zod 4.6.6

## [0.3.1] - 2026-11-12

> 此版本未发布到 npm（只存在于 git），其内容随 0.3.2 一起交付。

### Changed

- 依赖锚同步宿主实况：schemastery `3.18.5` → `3.19.0`（peer 范围 `>=3.19.0 <4.0.0-0` + dev 精确钉）、
  cordis dev 精确钉 `4.0.5` → `4.1.0`。依据：DSH `0.2.2-rc.1` 的 vendor 版本
  （deepseek-harness `vendor/cordis` 4.1.0、`vendor/schemastery` 3.19.0），与同代外部插件仓的实钉一致。
  宿主对这二者从不降级，生成物 peer 收窄到 `3.19.0` 起不会排除任何在跑的宿主

## [0.3.0] - 2026-11-08

### Added

- 生成物的插件 manifest 按需写入 `author` / `homepage` / `repository` 三个市场展示字段（官方
  plugin-market-generator 收录时读取且无兜底，缺失则 Discover 卡片留白）。来源链：
  显式 flag > git origin remote（仅当目标 = 仓库顶层）> 包名 scope 推 github 地址；都没有则省略
- 新增 `--author` / `--homepage` / `--repository` 三个参数；取值与归一化逻辑住新模块 `src/repo.ts`
  （读取器注入，可测）。URL 一律先归一化成 https 网页 URL（官方生成器解析不了未知 host 的 scp 形式）；
  `homepage` 缺省跟随 `repository`；`author` 缺省取 git config user.name
- workspace 布局自动带 `repository.directory = packages/<id>`；add 路径恒带

### Fixed

- 发版审计①：`import-guard.spec.ts` 模板的 `isTypeOnlyBinding` 改用 `isNamedImports` /
  `isNamedExports` 守卫窄化（AST 联合形状随 TS 小版本变化，TS 5.9.3 下生成项目 typecheck 红）
- 发版审计②：`substitutionsOf` 显式接受布局参数（add 追加 host / client 插件时占位符误按 single
  推导：护栏 spec 找错 manifest 与源码目录、host 的 tsdown 断链 `pnpm -r build`）+3 回归测试

### Changed

- DSH 版本锚三处同步 `0.2.1-rc.3` → `0.2.2-rc.1`（README / SKILL / manifest 注释，随 0.2.0 起的实际锚值）

## [0.2.0] - 2026-11-06

> 此版本未发布到 npm（只存在于 git），其内容随 0.3.0 一起交付。

### Added

- 生成项目自带文档机制：`docs/issues/`（需求单模板与索引）与 `docs/wiki/00-变更日志.md`
- 生成项目自带 `AGENTS.md`（Agent 进仓入口），按插件形态完整分化；条件块引擎换栈式配对（支持嵌套）
- 新增脚手架使用技能 `skills/create-dsh-plugin/SKILL.md`（形态选型判据、生成后清单、红线与坑）
- 生成项目自带 DSH 实例管理脚本 `pnpm dsh:start / dsh:restart / dsh:stop / dsh:status / dsh:probe`
- 源码导入纪律护栏：依赖决策表红线接线（`runtimeAllowed` 首个消费者），devDep 断言补 client
  模块表供给豁免

### Changed

- DSH 版本锚跟进 `0.2.2-rc.1`（peer 范围、engines、devDeps 与模板注释随动）
- 清洗仓内对具体消费项目的引用（公开仓保持通用表述）

## [0.1.1] - 2026-11-03

### Added

- `--project-name` 参数：项目名与包名解耦（目录名 / 根壳 manifest 名跟项目名）
- 跨形态重排：`create --dir` 指向非空仓时自动迁移 profile 里的旧 `link:<仓根>` 装法
- `pnpm profile:add`：一条命令装包 + 登记 bundles 名单 + 自检（link 态装前自动构建，撤 git 直装）
- typert 面安装态护栏测试（zod 必须留在 dependencies）

### Changed

- 布局按形态分家：host / client 单包（根即插件包），full workspace（结构性要求）
- 发布面收口：生成的插件 manifest 不再携带 src 源码（`files` 与 `exports` 只含产物）
- 项目共用脚本归根（`scripts/`），dev-hmr 项目化（一仓一份）
- 文档同步钩子从 `prepublishOnly` 改挂 `prepare`（pack 与 git 安装也触发）
- 占位图标重设计为通用拼图块（透明底渐变，对齐内置插件风格）

### Fixed

- `.gitignore` 锚定 lib 忽略规则（裸 `lib/` 任意深度匹配，`git add` 静默跳过 `scripts/lib/` 共享模块）
- `sync-pack-docs` 目的地硬守卫（只许 `packages/` 下，防仓根真源被覆盖）
- 发布产物补 README / LICENSE；workspace 仓的 git 安装指引修正

## [0.1.0] - 2026-11-01

### Added

- 首发：DSH 插件脚手架，host / client / full 三形态一键创建（`npx @dreamariner/create-dsh-plugin`）
- full 形态 typert codegen 全链路：协议声明源 submodule 自动挂载 + 生成器 face 配置 + wire 契约
- 一仓多插件：三形态统一 workspace 布局 + `add` 子命令
- 根 tsconfig 收编全部插件包 tests（测试也进类型检查）
- 生成物 manifest 的 exports 补展示元数据导出面（`./locale/*.json` 与 `./icon`）

[0.7.2]: https://github.com/dreamariner/create-dsh-plugin/compare/0.7.1...0.7.2
[0.7.1]: https://github.com/dreamariner/create-dsh-plugin/compare/0.7.0...0.7.1
[0.7.0]: https://github.com/dreamariner/create-dsh-plugin/compare/0.6.0...0.7.0
[0.6.0]: https://github.com/dreamariner/create-dsh-plugin/compare/0.5.0...0.6.0
[0.5.0]: https://github.com/dreamariner/create-dsh-plugin/compare/0.3.2...0.5.0
[0.4.2]: https://github.com/dreamariner/create-dsh-plugin/compare/7282b5e...e2c3a19
[0.4.1]: https://github.com/dreamariner/create-dsh-plugin/compare/7282b5e...e2c3a19
[0.4.0]: https://github.com/dreamariner/create-dsh-plugin/compare/0.3.2...7282b5e
[0.3.2]: https://github.com/dreamariner/create-dsh-plugin/compare/0.3.0...daec4f6
[0.3.1]: https://github.com/dreamariner/create-dsh-plugin/compare/0.3.0...4db4f3a
[0.3.0]: https://github.com/dreamariner/create-dsh-plugin/compare/0.2.0...0.3.0
[0.2.0]: https://github.com/dreamariner/create-dsh-plugin/compare/0.1.1...0.2.0
[0.1.1]: https://github.com/dreamariner/create-dsh-plugin/compare/0.1.0...0.1.1
[0.1.0]: https://github.com/dreamariner/create-dsh-plugin/releases/tag/0.1.0
