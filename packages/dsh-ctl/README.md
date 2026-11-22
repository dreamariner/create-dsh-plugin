# @dreamariner/dsh-ctl

DSH 插件仓标准工具面：实例管理 + profile 安装 + hmr 接线 + 包文档同步 + 构建依赖策略。

由 [create-dsh-plugin](https://github.com/dreamariner/create-dsh-plugin) 脚手架生成与维护，0.6.0 起以独立包发行：插件仓不再持有任何 `scripts/` 工具副本（唯一例外：full 形态的 `ensure-protocol.mjs`，preinstall 先于依赖安装，bin 不可用，必须住仓）。升级 = bump 这个依赖。

## 安装与使用

```sh
pnpm add -D @dreamariner/dsh-ctl
```

```jsonc
// package.json scripts（pnpm 自动链 bin；工具面全部收敛为 dsh-ctl 子命令）
{
  "dsh:start": "dsh-ctl start",
  "dsh:restart": "dsh-ctl restart",
  "dsh:stop": "dsh-ctl stop",
  "dsh:status": "dsh-ctl status",
  "dsh:probe": "dsh-ctl probe",
  "profile:add": "dsh-ctl profile-add",
  "dev:hmr": "dsh-ctl dev-hmr"
}
```

| 工具 | 职责 |
|---|---|
| `dsh-ctl`（子命令 start / restart / stop / status / url / probe / record） | 实例管理：五步重启（restart 含 `--detached` 回合外托管）+ 装载探针 + 状态记录 |
| `dsh-ctl profile-add` | 装进 DSH profile：装前构建 + 装包 + 登记 `dsh.profile.bundles` + 自检（安装目标 = bundle 持有者 ∪ bundle patch `- insert:` 行挂载的插件包；聚合拓扑原生支持：只登记 bundle，自检按角色分叉） |
| `dsh-ctl dev-hmr` | 本仓 lib/ 注册进 home patch 的 hmr watch 根（`--remove` 注销） |
| `dsh-ctl sync-pack-docs` | prepare 把仓根 README / LICENSE 同步进包目录（workspace 布局） |
| `@dreamariner/dsh-ctl/manifest-deps` | 子路径导出：tsdown 配置引用的依赖决策表（hostDeps / runtimeAllowed，纯函数） |

## 红线

- **零依赖**：`dependencies` 恒空，只用 node 内置模块（devDependencies 仅测试用：js-yaml）。
  `dsh-dev-hmr` 的 YAML 解析从宿主仓借 js-yaml（脚手架生成的仓必有）；解析成功 ≠ 可用，
  按 `Type`/`load`/`dump` 能力校验挑选（js-yaml 5 起无 `Type` 构造器，会跳过找 4.x）
- **外部契约不变更**：状态文件 `~/.dsh/dsh-instance.json`、托管重启日志
  `~/.dsh/logs/dsh-ctl-restart.log`、退出码（0/1/3/4/5）、`DSH_*` 环境变量面
- node ≥ 20 可安装；`dsh-ctl` 的 status / stop / restart 走主进程 inspector 通道（全局
  `WebSocket`）需 node ≥ 22，低版本会显式报错

## 运行时发现

| 事项 | 解析顺序 |
|---|---|
| 仓库根 | `--root <目录>` > `DSH_ROOT` > cwd 向上找带 `dshVersion`/`dsh` 字段的 manifest（pnpm-workspace.yaml 用于 sync-pack-docs） |
| 探针目标（probe） | `--plugin <包名>`（可重复）> `DSH_PLUGIN_NAME`（逗号分隔）> 根 manifest `dsh.probeTargets` > `dsh.bundle` 持有者自动派生 |
| 安装目标（profile-add） | `--plugin <包名>` 子集 > 全部 `dsh.bundle` 持有者 |

仓根 `.env`（gitignored）自动加载：真实环境变量 > .env > 默认值；机密不进仓根 .env。

## 重启的教训（为什么长这样）

完整机制说明见 `cli.mjs` 头注释（教训 1 至 5）。要点：

1. 停止必须走主进程 inspector（信号与 osascript quit 会被 `before-quit` 确认框拦下）
2. 判活看 inspector 端口不看日志（日志跨重启 append-only）
3. 兜底强杀按属主圈定（不误杀机器上其他 DSH 实例）
4. 构建门新鲜度驱动，该重建时构建失败必须阻断
5. 重启不走 `app.relaunch()`（relauncher 丢 stdout，新实例 URL 不落日志）；agent 在回合内直接 restart 会自杀，一律走 `restart --detached` 回合外托管
