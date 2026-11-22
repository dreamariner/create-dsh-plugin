// __PACKAGE_NAME__ :: wire 契约的边界类型（单一来源）
//
// typert 生成器的硬约束：Remote face（src/remote.ts）的方法参数 / 返回值引用的
// 一切 workspace 类型，必须从包的**公开非根类型子路径**导出（"." 与 ./typert、
// ./remote 均不计入），生成的 lib/typert.remote-client.d.ts 会从
// `__PACKAGE_NAME__/types` import 这些类型，而该子路径由 build 的 tsc 段
// （tsconfig.types.json）从本文件发射。所以：新增契约类型写在这里（src/types.ts
// 会自动转发），不要内联在 remote.ts 里展开；漏导出 = client 契约的类型链断裂。
//
// 正式开发时把示例类型换成你自己的 wire 面。

/** ping 的返回（demo）。 */
export interface PingResult {
  pong: true
}

/** echo 的入参（demo）。 */
export interface EchoArgs {
  message: string
}

/** echo 的返回（demo）。 */
export interface EchoResult {
  echoed: string
}
