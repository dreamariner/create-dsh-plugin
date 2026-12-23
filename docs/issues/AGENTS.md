---
type: agent-context
scope: create-dsh-plugin/docs/issues
version: 1.0
last-updated: 2026-12-23
---

# AGENTS.md · docs/issues

> 你是 Agent，进入这里处理本项目的 issue 跟踪任务。本文档是本目录入口与唯一索引（状态真相源）。

## 文档定位

issues 记录过程：背景、方案、决策、进度、验收结论。任务结束后冻结。系统现状看 `docs/wiki/index.md`，版本变更看根 `CHANGELOG.md`。

## 目录速览

| 文件 | 用途 |
|---|---|
| `_template.md` | 新建 issue 时复制的模板 |
| `0XX-<type>-<title>.md` | 具体 issue，编号自增（三位） |
| `AGENTS.md`（本文件） | 规范、索引、工作流 |

## 命名规范

`<3位编号>-<type>-<中文短句>.md`；type：feat / fix / chore / refactor / docs / perf / test。

## frontmatter 必填字段

`id / type / title / status / priority / created / updated / assignee / related`

## status / priority 取值

status：todo / in-progress / review / done / blocked / cancelled / deprecated / superseded。
priority：P0 / P1 / P2 / P3。

## 工作流

### 新建 issue

1. 读 `_template.md`
2. 新编号 = 已有最大编号 + 1（三位）
3. 复制模板为 `0XX-<type>-<标题>.md`
4. 填写 frontmatter（status: todo）与正文
5. 在本文件索引表追加一行
6. 提交：`docs(issues): 新增 0XX <type> <标题>`

### 更新 issue

1. 改 frontmatter（status / updated）
2. 进度日志末尾追加一行
3. 同步本文件索引表状态列
4. 提交：`docs(issues): 更新 0XX <简述>`

## 活跃 Issue

| # | type | 标题 | status | priority |
|---|---|---|---|---|

## 已完成 Issue

| # | type | 标题 | 完成日 |
|---|---|---|---|
