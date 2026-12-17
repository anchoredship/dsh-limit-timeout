# dsh-eta-guard 进度记录

| 日期 | 阶段 | 做了什么 | 结果 / 证据（测试命令、日志、截图） | 下一步 |
|---|---|---|---|---|
| 2026-12-17 | M0 | 阅读工作流程、开发手册与 `dsh-plugin-dev` / `dsh-doc` skill | 已读；确认 M0 前不写业务代码、不安装插件 | 建开发副本 |
| 2026-12-17 | M0 | 克隆上游并核对来源 | 实际 HEAD `ada2ff5`，`package.json` 为 `0.1.0`；上游无 tag 与 release；分支 `feat/eta-guard`；remote 仅 `upstream` | 运行上游基线 |
| 2026-12-17 | M0 | 准备本地工具链 | 本地 `just 1.59.0`；宿主运行时 Node `v24.22.3`、pnpm `12.3.4`（见下） | 运行上游基线 |

## M0 工具链

- `just`：从 https://github.com/casey/just/releases/tag/1.59.0 下载
  `just-1.59.0-x86_64-pc-windows-msvc.zip`，解压到工作区外的
  `..\.tools\bin\just.exe`；ZIP SHA-256：
  `9c5463e2d0974e31bee71346aa5cbf19167de1585a4abc1bae7b3b04604ea9c0`。
- `node`：DSH 自带运行时
  `C:\Users\mine1\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe`，版本 `v24.22.3`。
- `pnpm`：同一运行时的 `pnpm\bin\pnpm.mjs`；进入本项目后按 `packageManager` 字段自动解析为
  `12.3.4`。工作区 `..\.tools\bin\pnpm.cmd` 与 `node.cmd` 仅用于把这两个运行时加入本次命令的 PATH，
  不写入仓库，也不修改系统环境变量。
