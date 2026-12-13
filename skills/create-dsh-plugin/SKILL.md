---
name: create-dsh-plugin
description: DeepSeek Harness（DSH）插件脚手架使用技能。当用户要新建 DSH 插件项目、向既有插件仓追加插件、把插件安装进 DSH profile、或在插件形态（host / client / full）之间迁移时使用本技能。覆盖形态选型判据、生成命令、生成后清单与红线。
---

# create-dsh-plugin · DSH 插件脚手架使用技能

## 什么时候用

- 用户说「建一个 DSH 插件」「写个 xxx 的插件」「新插件项目」
- 既有 workspace 插件仓要追加第二个插件
- 插件要从 host 升级成 full（或反向重排）
- 插件写完了要装进 profile 验收

不适用：改 DSH 内核本身、写非插件的普通 npm 包。

## 前置条件

- **node `^24.22.3 || >=26.13.1`（统一门槛，不再分层记）**：生成项目的开发环境、脚手架本体
  （0.7.2 起 `engines.node: ^24.22.3 || >=26.13.1`）、实例管理命令同一门槛。DSH 官方
  `engines.node: ^24.22.3 || >=26.13.1`（0.3.0-rc.1 起：24.x 要 24.22.3 及以上，26.x 要
  26.13.1 及以上，Node 25 不在范围）；插件作者要在本机跑 DSH 验插件 → 实际门槛就是这个。
  本仓工具链（vitest 5 / tsdown 0.22）与 dsh-ctl 的 execa 10（自身要求 ≥22）都被下限盖住
- pnpm（生成项目由 `packageManager` 钉版；Windows 上 dsh-ctl 经 execa 调 `pnpm.cmd`，
  可用 `--pnpm <路径>` 或 `DSH_PNPM` 覆盖）
- 运行方式：`npx @dreamariner/create-dsh-plugin`（npm 已发布）；本仓开发态用 `pnpm dlx <本仓路径>` 或直接 `node lib/index.js`

## 第一步：形态选型（唯一需要动脑的决策）

| 形态 | 判据 | 生成布局 |
|---|---|---|
| `host` | 纯 Node 半边：Agent tool、search provider、数据计算、文件处理，无界面 | 单包（根即插件包） |
| `client` | 纯浏览器半边：只加 UI（面板 / 浮层 / 设置项），无宿主进程逻辑 | 单包 |
| `full` | 双端都要，且 client 需要调用宿主进程能力（走 typert 类型化 RPC） | workspace（结构性要求，typert 生成器只认 `<root>/packages/`） |

拿不准时问一句「要不要界面？界面要不要调宿主能力？」：都不要 → host；只要界面 → client；两者都要 → full。
host 仓以后长出界面，用「跨形态重排」升级，不用重建。

## 第二步：生成

```sh
# 新建（交互只问三个问题：包名 / 形态 / 目录；全给参则零交互）
npx @dreamariner/create-dsh-plugin @dreamariner/dsh-foo --type host --dir ./dsh-foo

# 向既有 workspace 仓追加插件（在仓根执行；full 仓才支持 add）
npx @dreamariner/create-dsh-plugin add @dreamariner/dsh-bar --type client

# 跨形态重排（如 host 单包 → full workspace；本机 profile 里的旧 link 装法自动迁移）
npx @dreamariner/create-dsh-plugin @dreamariner/dsh-foo --type full --dir ./dsh-foo
#   重排不覆盖你已有的源码（模板只补缺失的），旧布局的内容搬进新布局的插件包、旧路径
#   清掉；与新形态模板同名的文件，模板版备份成 <文件>.template，按 AGENTS.md 的红线
#   把两边合起来（full 的 typert face 最容易漏）。

# 市场展示三字段（不传则自动取：origin remote > 包名 scope 推 github 地址）
npx @dreamariner/create-dsh-plugin @dreamariner/dsh-foo --type host \
  --author Lin --repository git@git.example.com:owner/dsh-foo.git
```

full 形态会自动挂协议声明源 submodule（`packages/protocol`，`--protocol-url` 可换源）。

## 第三步：生成后清单（顺序执行）

```sh
cd <项目目录>
pnpm install          # full 仓缺 submodule 时 preinstall 守卫会给指引
pnpm test && pnpm typecheck && pnpm build    # 三门禁，全绿再动第一行业务代码
```

1. **三门禁绿**后再开发；生成项目的测试是自守护栏（bundle 形态 / client 边界 / typert face 安装态）
2. **换图标**：包根 `icon.svg` 是渐变拼图占位图（透明底，对齐内置插件风格），换成原创图形；约束：SVG/PNG/JPEG/WebP，≤ 256 KiB，不出包目录
3. **读 AGENTS.md**：项目定位、形态不变量、门禁与红线都在里面，Agent 后续会话以它为进仓入口
4. **文档机制**：新需求走 `docs/issues/`（cp `_template.md`、编号自增、索引表追加，工作流见其 AGENTS.md）；结构性变更在 `docs/wiki/00-变更日志.md` 留时间线
5. **写业务代码前先跑通 hello 层**：host 看 `src/index.ts` 的 demo tool，client 看 `src/client/index.tsx`，full 看 `src/remote.ts` 的 face 方法

## 第四步：装进 DSH 验收

```sh
pnpm profile:add           # link: 本仓进 ~/.dsh/profiles/desktop（缺依赖自动 install、装前构建、登记名单、自检）
pnpm profile:add --npm     # 发布后：从 npm 装
```

- desktop profile 由 Electron 应用专属管理，`dsh plugin add` 的官方 reconcile 触达不到，所以脚本自带全套动作
- 装完**重启实例一次**生效（`pnpm dsh:restart`；agent 在回合内触发时一律走 `pnpm dsh:restart --detached`，回合外托管）；不出现就查 `plugin.log`
- headless 场景（非 desktop profile）：`dsh plugin --profile <name> add <npm 包名>`

## 红线与坑

- **gitignore 锚定**：`lib/` 规则必须是 `/lib/`（单包）或 `packages/*/lib/`（workspace）。裸 `lib/` 会任意深度匹配、`git add` 时静默跳过 `scripts/lib/manifest-deps.mjs`，clone 出来的仓 build 必挂。**0.1.0 版脚手架生成的仓是裸 `lib/`，手动锚定一次**（0.1.1 起已修）
- **发布面无 src**：`files` 与 `exports` 不带源码是收口后的口径（0.1.0 生成的仓带 src，升级后手动收一次）
- **DSH 版本锚 `0.3.0-rc.1`**：peer 范围与 engines 锚在此，升级 DSH 时同步；宿主按 `engines.dsh` 整包拒载，锚不跟上插件就不装载
- **typert 纪律（full）**：face 方法只声明在 `src/remote.ts`；协议包 devDep 必须裸精确版本（放宽会让 vendor 副本成为合法候选）；zod 必须留在 dependencies（生成产物 import 它）；client 半边勿把协议包加进 `EXTERNALS`（内联是唯一可行形态，依据见生成项目 `tsdown.client.config.ts` 注释；2026-11-18 修正，0.5.0 之前模板 README 的「加进 EXTERNALS」指引是错的）
- **构建顺序（full，0.5.0 起；0.6.0 起三段）**：build 按序跑（`tsdown --config tsdown.host.config.ts && tsdown --config tsdown.client.config.ts && tsc -p tsconfig.types.json`）：client 产物要内联 host 段当轮生成的 wire 契约，并行跑 = 内联上一轮旧契约；末段 tsc 发射 `lib/types/**`（`./types` 子路径的 d.ts，typert.remote-client 契约从这里 import 边界类型）；`tsdown.config.ts` 只给 `pnpm dev` 用（dev 编排 = `dsh-ctl dev`：watch lanes + types + 删源清陈旧产物）。0.5.0 之前生成的仓是单配置并行（0.4.x 未发布到 npm，形态同 0.3.2 及更早），按此拆分
- **跨平台**：macOS 与 Windows 都支持（实例管理 / 工具面全量）。Linux 只有工具面
  （profile-add / dev / dev-hmr / sync-pack-docs），实例管理无 DSH Desktop 发行版会显式
  报错。平台差异收口在 dsh-ctl 的 `platform.mjs` / `run-tool.mjs`，不要在手写脚本里
  按 `process.platform` 分叉
- **行文不用破折号「——」**（zero 知识库行文规范）

## 参考

- 仓根 [README.md](../../README.md)：三形态矩阵、生成内容依据、设计依据
- 生成的项目内 [AGENTS.md](AGENTS.md)：Agent 进仓入口（每次进仓先读）
- 上游：[dreamariner/create-dsh-plugin](https://github.com/dreamariner/create-dsh-plugin)
