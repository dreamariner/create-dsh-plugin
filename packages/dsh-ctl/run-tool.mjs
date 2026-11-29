#!/usr/bin/env node
// @dreamariner/dsh-ctl :: run-tool.mjs — 外部工具启动的唯一收口处
//
// 为什么需要这一层：Node 在 Windows 上不能直接 spawn `.cmd` / `.bat`
// （20.12 / 18.20.2 起修 CVE-2024-27980 后直接 EINVAL），而 `pnpm` 在 PATH 上就是
// `pnpm.cmd`。0.6.0 的 `spawnSync('pnpm', ...)` 因此在 Windows 上连 ENOENT 都拿不到
// 具体原因，profile-add / 构建门 / dev 全线卡死。
//
// 这里统一交给 execa：它负责 PATHEXT 解析、shebang、cmd.exe 包装与参数转义
// （execa 10 用 Rust BatBadBut 同款的批处理转义），并提供 killDescendants
// （Windows = taskkill /T /F，POSIX = 进程组）。DSH 本体的 plugin-manager 用的
// 也是 execa，两边排障可以对照。
//
// ⚠ 纪律：凡是「启动一个已知工具」都走这里，不要退回 node:child_process.spawn
// 的裸调用；`git` 这类真 .exe 可以直连，`.cmd` 一律经本层。
import { execa, execaSync } from 'execa'

/** pnpm 命令解析：--pnpm 覆盖 > DSH_PNPM > PATH 上的 pnpm。 */
export function pnpmCommand(override) {
  return override ?? process.env.DSH_PNPM ?? 'pnpm'
}

/**
 * 同步跑一个工具，不抛异常（与旧的 spawnSync + status 判定写法对齐）。
 * @returns {{ ok: boolean, exitCode: number, stdout: string, stderr: string }}
 */
export function runToolSync(command, args, { cwd, stdio = 'inherit', env } = {}) {
  const result = execaSync(command, args, { cwd, stdio, env, reject: false, windowsHide: true })
  const exitCode = typeof result.exitCode === 'number' ? result.exitCode : 1
  return {
    ok: exitCode === 0,
    exitCode,
    stdout: typeof result.stdout === 'string' ? result.stdout : '',
    stderr: typeof result.stderr === 'string' ? result.stderr : '',
  }
}

/**
 * 异步跑一个工具（长驻 watcher 用）。返回 execa 的子进程句柄（promise-like，
 * 带 stdout / stderr / kill）；`reject: false` 表示失败走 exitCode 而不是异常。
 * @param {object} [options]
 * @param {string} [options.cwd]
 * @param {'inherit'|'pipe'|Array} [options.stdio]
 * @param {string} [options.localDir] 把该目录（及祖先）的 node_modules/.bin 前置进 PATH
 * @param {boolean} [options.killDescendants] 杀进程时连同进程树一起（Windows 用 taskkill）
 */
export function runTool(command, args, { cwd, stdio = 'inherit', localDir, env, killDescendants = false, detached } = {}) {
  return execa(command, args, {
    cwd,
    stdio,
    localDir,
    env,
    killDescendants,
    detached,
    // detached 必须透传：start 后台路径的持久化实例靠它脱离 ctl 的生命周期。丢了它
    // 有双重后果——子进程留在 ctl 的会话里，且 execa 的 cleanup 默认 true（signal-exit
    // 钩子）会在 ctl 退出时把实例一并杀掉（0.7.0 实测：实例「就绪 + 探针通过」后随
    // ctl 退出被杀，反复复现）。detached 一旦透传，execa 的 cleanupOnExit 自动跳过。
    reject: false,
    windowsHide: true,
  })
}
