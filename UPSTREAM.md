# 上游来源记录

本仓库是 `dsh-eta-guard` 的独立开发副本，基底为 `dsh-limit-timeout`。

| 项目 | 记录 |
|---|---|
| 上游仓库 | https://github.com/azazo1/dsh-limit-timeout |
| 上游分支 | `main` |
| 克隆时 HEAD | `ada2ff5b388fe759afb7b28f1ce34065e66afca6` |
| HEAD 提交时间 | 2026-12-17 核对；提交作者日期为 2026-12-13T11:04:55+08:00 |
| HEAD 提交标题 | `fix(timeout): 审批返回后重新校验会话等待上限` |
| `package.json` 版本 | `0.1.0` |
| 上游 tag / release | 核对时均为 0 个（没有文档所称的 `v0.1.0` tag） |
| 许可证 | MIT（见本目录 `LICENSE`，Copyright (c) 2026 azazo1） |
| 本地开发分支 | `feat/eta-guard`（从上述 HEAD 创建） |
| 本地 remote | `origin` → 自己的 fork https://github.com/anchoredship/dsh-limit-timeout ；`upstream` → 上游仓库 |

## 说明

- 工作流程文档写的是 `v0.1.0` tag，但 2026-12-17 通过 `git ls-remote --tags` 与 GitHub API 核对，
  上游仓库没有 tag，也没有 release；当时唯一分支 `main` 的 `package.json` 版本为 `0.1.0`。
  因此本副本以实际 HEAD `ada2ff5b388fe759afb7b28f1ce34065e66afca6` 为基线，没有自行伪造上游 tag。
- 2026-12-17 经用户确认创建了自己的 fork（`anchoredship/dsh-limit-timeout`），并把
  `feat/eta-guard` 分支推送到 `origin`；没有向 `upstream` 推送，也没有创建 PR、tag、release
  或 npm publish。后续推送只面向自己的 `origin`。
- 后续同步上游使用 `git fetch upstream --tags`；不要直接改写上游基线。
