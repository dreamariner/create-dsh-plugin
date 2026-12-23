# AGENTS.md · create-dsh-plugin

> Agent 进仓先读本文：项目定位、目录结构、门禁、红线与文档入口。人向说明在 [README.md](README.md)。

## 项目定位

`@dreamariner/create-dsh-plugin`：DeepSeek Harness（DSH）插件脚手架。`npx @dreamariner/create-dsh-plugin` 一键创建 host / client / full 三种形态的插件项目，并支持 `add` 子命令在同一仓继续追加插件（一仓多插件）。

## 文档导航

- 人类入口与快速开始：[README.md](README.md)
- 当前状态与手册：[docs/wiki/index.md](docs/wiki/index.md)
- 需求与迭代跟踪：[docs/issues/AGENTS.md](docs/issues/AGENTS.md)
- 版本变更记录：[CHANGELOG.md](CHANGELOG.md)

## 目录结构

```text
create-dsh-plugin/
├── src/            # 脚手架核心与 manifest（DSH_VERSION 版本锚在 src/manifest.ts）
├── templates/      # 生成的项目模板
├── packages/       # workspace 子包（dsh-ctl）
├── skills/         # create-dsh-plugin 使用技能（SKILL.md）
├── tests/          # vitest 测试
├── lib/            # 构建产物（不入库）
└── docs/           # 项目文档（issues / wiki）
```

## 常用命令

```bash
pnpm install
pnpm build        # tsdown 构建
pnpm test         # vitest run
pnpm typecheck    # tsc --noEmit
```

## 红线与不变量

- 版本锚：`src/manifest.ts` 的 `DSH_VERSION` 是生成物 peer / engines / devDeps 的唯一来源，升级 DSH 时先改它。
- 模板中的版本、node 门槛、依赖 pin 必须与 `DSH_VERSION` 及上游 vendor 实况一致。
- 遵循 [README.md](README.md) 的生成与重排规则，不覆盖用户已有源码。
