# __PROJECT_NAME__

__PACKAGE_NAME__：__DESCRIPTION__（由 create-dsh-plugin 生成的 DeepSeek Harness 插件，形态：**__PLUGIN_TYPE_LABEL__**）。

> 项目名与包名是两回事：项目名（本目录 / 根壳 manifest 名，缺省 = 首个插件 id，
> `--project-name` 自定义）标识这个仓；包名标识 `packages/` 下的插件包（发布与
> 安装都认它）。多插件项目里两者通常不同。

本仓是 workspace 布局：根壳承载测试与类型检查，插件包在 `packages/<id>/`（构建 / 发布 /
安装都以它为单位）。默认含一个插件，`add` 子命令可继续追加，结构无需迁移。

## 安装

**想用**（npm）：

- headless 环境：`dsh plugin --profile <name> add __PACKAGE_NAME__`（官方 reconcile 登记名单）
- desktop 应用：Plugin Manager 里直接装
- 或统一一条命令：`pnpm profile:add --npm`（同下，多一层自检）

**想改**（本地源码态）：

```sh
pnpm profile:add          # link: 本仓 packages/__PLUGIN_ID__ 装进 ~/.dsh/profiles/desktop；缺依赖自动 install、装前自动构建
pnpm profile:add --remove # 反向卸载（含名单清理）
```

脚本依次做：缺依赖先 `pnpm install`；`pnpm --filter __PACKAGE_NAME__... build`
构建本包及其 workspace 依赖（lib/ 不入库，link: 安装不触发 pnpm lifecycle）；
`pnpm add link:<本仓>/packages/__PLUGIN_ID__ --dir <profile>`；包名幂等追加进
profile `package.json` 的 `dsh.profile.bundles`（DSH 只认这份名单，裸 `pnpm add`
不登记 = 插件静默不挂载）并钉 packageManager；realpath 自检 manifest 带
`dsh.bundle`、包名一致、入口产物存在。装完**重启实例一次**生效。

> 手动等价：`pnpm add <spec> --dir <profile>` 后，把 `__PACKAGE_NAME__` 补进
> profile `package.json` 的 `dsh.profile.bundles` 数组。⚠ 手动 link 别指仓根：
> 根壳没有 `dsh.bundle`，loader 会静默跳过（不报错、插件不出现）。

<!--#if full-->
> 从 git clone 本仓后先补协议声明源 submodule：`git submodule update --init packages/protocol`
> （根壳 preinstall 守卫会在缺失时给出同样指引）。

<!--#endif-->
## DSH 实例管理

```sh
pnpm dsh:status     # 实例在跑与否 + 访问地址
pnpm dsh:start      # 启动实例（构建门新鲜度驱动：产物缺失或比 src/ 旧才 build；就绪后查本插件装载）
pnpm dsh:restart    # 五步重启：守卫 → 停 → 新鲜度构建 → 起 → 装载探针（默认后台）
pnpm dsh:restart --detached   # agent 委托重启（回合外托管进程，等安静后执行）
pnpm dsh:stop       # 优雅停止
pnpm dsh:probe      # 连实例验证本插件装载且 active
```

纪律：实例固定经 `dsh:start` 启动（脚本给打包版带 `--inspect` 并等就绪）；Dock / 开始菜单
直启的实例没有 inspector，stop / restart 管不了。agent 在回合内直接 restart 会自杀（DSH
退出清理按进程组收割工具子进程），一律走 `dsh:restart --detached`（回合外托管）。环境变量：
`DSH_HOME` / `DSH_PROFILE` / `DSH_LOG` / `DSH_DESKTOP_APP` / `DSH_DESKTOP_FORM`（=dev 需
`DSH_CHECKOUT`）。

⚠ 这组命令走主进程 inspector 通道（全局 `WebSocket`）：node ≥ 22 才有，本仓要求 node
`^24.22.3 || >=26.13.1`（与 DSH 宿主一致）不会碰到。macOS 与 Windows 都支持；Linux 没有 DSH Desktop 发行版，
实例管理会显式报错（工具面 profile-add / dev 不受影响）。

## 开发

> node **`^24.22.3 || >=26.13.1`**（与 DSH 宿主对齐：DSH 官方 `engines.node: ^24.22.3 || >=26.13.1`，
> 24.x 要 24.22.3 及以上，26.x 要 26.13.1 及以上，Node 25 不在范围；本仓工具链自身只要 ≥ 22.18，
> 被下限盖住）。

```sh
pnpm install
pnpm dev           # watch 编排（dsh-ctl dev）：保存即重建 lib/（含 types 段），删源文件自动清陈旧产物
<!--#if host|full-->pnpm dev:hmr       # host 半边热重载接线（见下）
<!--#endif-->pnpm test          # vitest run（根配置通配 packages/*/tests/）
pnpm typecheck     # tsc --noEmit（根 tsconfig 通配全部插件包）
pnpm build         # 单次构建（pnpm -r build）
```

- **pnpm dev**：watch 编排（`dsh-ctl dev`）。每包两路 lane：`tsdown --watch`（组合配置，
  host + client 两段）与 `tsc --watch`（types 工程，若有 `tsconfig.types.json`）；
  输出带 `[包:段]` 前缀，单路退出即整体收手。**删源文件自动清理陈旧产物**：
  轮询检测删除 → 该包完整重建 → 删掉重建期间没被重写的产物（chunk 名带内容哈希，
  按文件名猜会误伤；构建失败不清理）。`--only <包名>` 只看某包，`--no-prune` 关清理。
<!--#if full-->
- **pnpm build（full 按序三段）**：`tsdown --config tsdown.host.config.ts && tsdown
  --config tsdown.client.config.ts && tsc -p tsconfig.types.json`。client 产物要内联
  host 段**当轮**生成的 wire 契约，并行跑 = 内联上一轮旧契约（改动 `src/remote.ts` 后
  尤其如此）；末段 tsc 发射 `lib/types/**`（`./types` 子路径的 d.ts，remote-client
  契约从这里 import 边界类型）。`tsdown.config.ts` 是 dev watch 组合，两段并行，
  交付构建勿用它。
<!--#endif-->
<!--#if host|full-->
- **pnpm dev:hmr**：项目级接线（`@dreamariner/dsh-ctl` 的 bin），把**全部插件包**的
  `lib/` 注册进本机 home patch（`$DSH_HOME/cordis.patch.yml`）的 hmr watch 根；
  add 新插件后重跑一次即可。**注册后需重启实例一次**，之后的 host 半边改动随
  `pnpm dev` 重建即时热重载（免重启、PID 不变）。`--remove` 注销本仓全部注册。
<!--#endif-->
<!--#if client|full-->
- **client 半边免接线**：DSH 的 client-hmr 自动盯着 `lib/client.js`，重建即热替换，
  不需要（也不应该）把它加进 hmr root。
<!--#endif-->

## 追加插件

在仓根执行（三形态同一种结构，加包不改根）：

```sh
npx @dreamariner/create-dsh-plugin add <包名> --type host|client|full
```

- 根壳脚本按 `pnpm -r` 递归转发，根 vitest / 根 tsconfig 按 `packages/*` 通配，
  新插件包自动被收编，无需改任何根文件
- 追加 `full` 形态会自动补协议声明源 submodule 与 `tsconfig.host.json` 的 face 引用
- 每个插件包独立发布：`pnpm --filter <包名> publish`

## 发布

```sh
pnpm --filter __PACKAGE_NAME__ publish   # prepare 自动构建 lib/ 再打包；scoped 包已配 access=public
```

发布前检查：`packages/__PLUGIN_ID__/locale/*.json` 的 `meta.title` / `meta.description`
换成真实文案、`icon.svg` 换成原创图形（Plugin Manager 与 Settings 会展示它们）。

## 结构

```
scripts/             <!--#if full-->preinstall 硬守卫（ensure-protocol：协议声明源缺失即 fail）
<!--#endif-->其余工具面走 @dreamariner/dsh-ctl 的 bin（实例管理 / profile 安装 / hmr 接线 / 包文档同步）
packages/__PLUGIN_ID__/
src/index.ts        宿主半边入口（apply + inject + Config）
<!--#if host|full-->src/config.ts       配置 schema（schemastery，peer 共享宿主实例）
<!--#endif--><!--#if full-->src/remote.ts      Typert Remote 契约（codegen 单一来源，标准装饰器）
<!--#endif--><!--#if client|full-->src/client/index.tsx 浏览器半边入口（槽位注册，React）
<!--#endif-->cordis.patch.yml    自挂载 bundle patch
locale/*.json       展示元数据（meta.title / meta.description）
icon.svg            插件图标（≤ 256 KiB）
<!--#if full-->tsconfig.typert.json  typert face program（生成器解析本包源码用）
<!--#endif-->tests/              bundle 形态守卫 / client 边界护栏 / 自身用例
<!--#if full-->tsconfig.host.json    typert 生成器的 workspace 聚合配置（registration + paths 重定向）
tsdown.host.config.ts   host 段构建（typertPlugin 生成 wire 契约；build 先跑）
tsdown.client.config.ts client 段构建（内联当轮契约；build 后跑）
tsdown.config.ts        dev watch 组合（两段并行，交付构建勿用）
packages/protocol/  协议声明源 submodule（dreamariner/dsh-typert-protocol）
<!--#endif-->```

## 依赖纪律（不变式，改动前必读）

名单只写在 `package.json` 一处，tsdown 配置从它派生（host 单配置 =
`tsdown.config.ts`；client / full 双段 = `tsdown.host.config.ts` +
`tsdown.client.config.ts`）：

- `peerDependencies`（schemastery<!--#if full-->、dsh-typert-protocol<!--#endif-->）＝宿主供给同一实例 → 构建外置；
- `dependencies`（<!--#if full-->zod、<!--#endif-->若有）＝插件自带 → 构建内联；
- `devDependencies` ＝只许 `import type`（类型源，dev 精确钉版本）。

client 半边的模块表请求（react 系）由宿主渲染进程供给，清单在 client 构建配置的
`EXTERNALS`（client 半边 = `tsdown.client.config.ts`），
**不能**从 manifest 派生（那是宿主契约不是依赖声明）。

<!--#if full-->
## typert：client 与 host 的类型化 RPC

本模板已接好 typert codegen 全链路，四件接线缺一不可（护栏守着）：

1. **协议声明源**：`packages/protocol`（git submodule，共享仓
   `dreamariner/dsh-typert-protocol`），挂载路径不可挪（生成器结构性要求：
   workspace registration 必须位于 `<root>/packages/` 下，且它对路径做 realPath，
   软链会失效）。
2. **face 配置**：`tsconfig.host.json`（聚合：paths 把协议说明符重定向进声明源 +
   references 构成 registration；仓里每加一个 full 插件，`add` 会自动追加一条
   引用）+ `tsconfig.typert.json`（生成器解析本包源码）。
   两个文件只被生成器读，根 `tsconfig.json` 已 exclude 声明源目录（避免与 npm 包
   d.ts 的 Context 增强撞 TS2717）。
3. **构建接线**：`tsdown.host.config.ts` 的 `typertPlugin({ mode: 'workspace',
   faces: ['host'] })`，构建时生成 `lib/typert.host.*`（宿主侧 wire codec）与
   `lib/typert.remote-client.*`（client 侧类型化 RPC）。**build 按序跑两段**
   （`tsdown --config tsdown.host.config.ts && tsdown --config tsdown.client.config.ts`）：
   client 产物要内联 host 段当轮生成的契约，并行跑 = 内联上一轮旧契约；
   `tsdown.config.ts` 只给 `pnpm dev`（watch 两段）用。
4. **manifest**：协议包 peer（宿主供给同一实例）+ devDep **裸精确 pin**（放宽成
   范围会让 vendor 副本变成运行期候选）+ zod dependencies（生成产物 import 它）。

写法要点（都在 `src/remote.ts` 注释里）：服务键必须字符串字面量、类必须从
`src/index.ts` re-export、形参名与 wire 名逐字一致。

**升级协议声明源**（跟随 DSH 泳道）：

```sh
cd packages/protocol
DSH_CHECKOUT=<DSH 仓库 checkout 路径> node scripts/vendor-protocol.mjs --check   # 校验
DSH_CHECKOUT=<DSH 仓库 checkout 路径> node scripts/vendor-protocol.mjs           # 同步
cd ../.. && pnpm test                                  # 全部护栏（含共享仓自守与消费端守卫）
git -C packages/protocol add -A && git -C packages/protocol commit -m "chore: sync upstream" && git -C packages/protocol push
git add packages/protocol                              # 本仓记录新指针
```

**SSH 与 HTTPS**：`.gitmodules` 里记录的是 SSH 形态（协作者配一次 GitHub key 即可）。
本机想走 HTTPS（PAT 或凭据助手），用 git 的 URL 重写，不用改 `.gitmodules`：

```sh
git config --global url."https://github.com/".insteadOf "git@github.com:"
```

反向同理（`.gitmodules` 是 HTTPS 基线时，有 key 的人重写回 SSH）。git 没有
「多 URL 依次回退」，`insteadOf` 是官方机制；注意 npm 式的 `git+https://` 前缀
git 不认识，`.gitmodules` 里不能这么写。

**client 侧消费**（生成产物 `lib/typert.remote-client.js` 已就绪，接法三行）：

```ts
import { TYPERT_REMOTE } from '__PACKAGE_NAME__/remote'   // 生成产物（不要从 src/remote.ts 值导入:会把协议包拖进浏览器 bundle）
// client 半边的 apply 里：
ctx.effect(() => ctx.remote.$mount(TYPERT_REMOTE), 'mount remote')
// 之后 ctx.remote.__SERVICE_KEY__.ping() 全程类型化
```

协议包两半边处理有意不同（勿改，依据 DSH 源码逐层核实）：

- **host 半边**：协议包是 peerDependencies → `neverBundle` 外置，运行期解析到宿主同一
  实例（`TypertRemoteService` 基类与宿主 face 装配共享同一份 protocol 类型），这是
  「协议不重复进运行环境」设计的落地处。
- **client 半边**：生成产物对协议包与 zod 的值导入**一律内联**（`EXTERNALS` 保持 react
  基线，勿把协议包加进去）。渲染进程模块表种子（DSH `packages/client/web/src/platform.ts`
  的 `PLATFORM_MODULES`）没有协议包，协议包自身也无 `dsh.client` 声明、不构成 client
  模块行，`dsh.client.external` 请求只能落到种子或别的 client 模块行，没有供给方；外置后
  client 的 require 会 `missed the module table`（插件 client 静默失效）。DSH 自己的
  client 构建门（`packages/client/tsdown.client.ts` 的 `INLINE_SAFE` / `GENERATED_REMOTE`）
  把这两层列为「no runtime identity to share」可内联，官方 client 装配
  （`api/remotes/src/client`）自己就值导入全部 `/remote` 产物；client 侧挂载按端点字符串
  与包名（`contribution.package`）校验，无跨副本同一性检查，多一份副本无实害。
- **内联进 bundle 的是 npm 发布副本**（devDependencies 裸精确 pin，registry 安装），不是
  `packages/protocol` vendor submodule：vendor 只经 `tsconfig.host.json` 的 paths 重定向
  进入生成器 face program（构建期 codegen），无 `lib/` 产物、不进任何 bundle，
  `protocol-vendor.spec` 机械守护这条隔离。
<!--#endif-->

## 下一步

- host 能力扩展点：tools / systemPrompt / provider / listener，选最弱的够用机制
  （官方 practices：restrict < guard < waterfall < 整体替换）。
- client UI：槽位注册见 `src/client/index.tsx` 顶部注释；控件别 require 任何
  `@deepseek-ai/dsh-client-*` 包（官方 practices 明令），照宿主的样子自己写，
  样式只引用 `--dsw-alias-*` 主题 token。
