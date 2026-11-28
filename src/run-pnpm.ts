// create-dsh-plugin :: 外部工具启动（pnpm）
//
// 与 @dreamariner/dsh-ctl 的 run-tool.mjs 同一策略：Windows 上的 pnpm 是 `pnpm.cmd`，
// Node 20.12 / 18.20.2 起不能直接 spawn（CVE-2024-27980 后 EINVAL），裸
// `spawnSync('pnpm', ...)` 只会拿到一个没有子进程输出的 ELIFECYCLE。统一交 execa：
// PATHEXT 解析、cmd.exe 包装、参数转义（Rust BatBadBut 同款）都由它负责。
import { execaSync } from 'execa'

/** pnpm 命令覆盖：DSH_PNPM > PATH 上的 pnpm。 */
export function pnpmCommand(): string {
  return process.env.DSH_PNPM ?? 'pnpm'
}

/** 同步跑一条 pnpm 命令；不抛异常，失败看 ok。 */
export function runPnpmSync(
  args: string[],
  { cwd, stdio = 'inherit' }: { cwd: string, stdio?: 'inherit' | 'pipe' },
): { ok: boolean, stdout: string, stderr: string } {
  const result = execaSync(pnpmCommand(), args, { cwd, stdio, reject: false, windowsHide: true })
  const exitCode = typeof result.exitCode === 'number' ? result.exitCode : 1
  return {
    ok: exitCode === 0,
    stdout: typeof result.stdout === 'string' ? result.stdout : '',
    stderr: typeof result.stderr === 'string' ? result.stderr : '',
  }
}
