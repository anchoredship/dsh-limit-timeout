# dsh-eta-guard 进度记录

| 日期 | 阶段 | 做了什么 | 结果 / 证据（测试命令、日志、截图） | 下一步 |
|---|---|---|---|---|
| 2026-12-17 | M0 | 阅读工作流程、开发手册与 `dsh-plugin-dev` / `dsh-doc` skill | 已读；确认 M0 前不写业务代码、不安装插件 | 建开发副本 |
| 2026-12-17 | M0 | 克隆上游并核对来源 | 实际 HEAD `ada2ff5`，`package.json` 为 `0.1.0`；上游无 tag 与 release；分支 `feat/eta-guard`；remote 仅 `upstream` | 运行上游基线 |
| 2026-12-17 | M0 | 准备本地工具链 | 本地 `just 1.59.0`；宿主运行时 Node `v24.22.3`、pnpm `12.3.4`（见下） | 运行上游基线 |
| 2026-12-17 | M0 | 运行上游基线 | `just install`、`just typecheck`、`just build`、`just test`、`just verify` 全部 exit 0；测试 6 文件 / 34 用例通过；`check-client` 通过；`pnpm pack --dry-run` 列出预期文件（日志 `docs/evidence/just-*.txt`） | 只读 API 取证 |
| 2026-12-17 | M0 | 只读取证 0.3.0-rc.2 并选路线 | 已读安装包源码、查 live Runtime 版本并与当前宿主做无害 pwsh 超时观察；结论见 [spikes.md](./spikes.md)：路径 A 不能满足“工具仍在运行时让模型看到提醒”，改选路径 B | 写 M0 报告，等用户确认后进入 M1 |
| 2026-12-17 | M0 | 完成 M0 交付检查 | `desktop` profile 5 个文件的 SHA-256 与 `docs/evidence/desktop-profile-before.sha256` 快照全部一致；live Config 查询 `dsh-eta-guard` / `dsh-limit-timeout` 均无 entry；`git status --porcelain` 为空；相对 `upstream/main` 只改了 `.gitignore` 与新增 `UPSTREAM.md`/`docs/`，未改 `src/`、`lib/`、`package.json` | **M0 完成；等待用户确认后进入 M1** |
| 2026-12-17 | M0 | 按用户确认同步到 GitHub | 创建 fork `anchoredship/dsh-limit-timeout`；`origin` 指向自己的 fork、`upstream` 仍指原作者；已推送 `feat/eta-guard`（`1396405`）到 `origin`；未创建 PR/tag/release，未向 `upstream` 推送 | 用户已确认路径 B、`timeoutMs ≤ T` 与包名；进入 M1 |

## M0 工具链

- `just`：从 https://github.com/casey/just/releases/tag/1.59.0 下载
  `just-1.59.0-x86_64-pc-windows-msvc.zip`，解压到工作区外的
  `..\.tools\bin\just.exe`；ZIP SHA-256：
  `9c5463e2d0974e31bee71346aa5cbf19167de1585a4abc1bae7b3b04604ea9c0`。
  GitHub release API 给出的 asset digest 与上述 SHA-256 一致；`just.exe` 本身也可运行并输出 `just 1.59.0`。
- `node`：DSH 自带运行时
  `C:\Users\mine1\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe`，版本 `v24.22.3`。
- `pnpm`：同一运行时的 `pnpm\bin\pnpm.mjs`；进入本项目后按 `packageManager` 字段自动解析为
  `12.3.4`。工作区 `..\.tools\bin\pnpm.cmd` 与 `node.cmd` 仅用于把这两个运行时加入本次命令的 PATH，
  不写入仓库，也不修改系统环境变量。

### Windows 环境注意事项（不改上游代码）

- 上游 `justfile` 未声明 Windows shell，`just` 默认会找 `sh`。本机 PATH 原本没有 `sh`、`node`、
  `pnpm`、`just`，这些都由本地 `..\.tools` 包装器补齐。
- `pnpm 12.3.4` 是原生二进制；经 Git Bash 的 `sh` 启动时曾在 `pnpm install` 中报
  `thread '<unknown>' has overflowed its stack`。改为让 `just` 用 `cmd.exe /c` 作为
  windows-shell 后，`pnpm install` 正常（0.3.0-rc.2 的 `just` 支持 `set windows-shell`；
  本地 `..\.tools\justfile.windows` 只负责 import 上游 justfile 并切到 cmd.exe）。
- 通过 `just` 启动的 Node 子进程在本机无法在系统 `%TEMP%`（`C:\Users\mine1\AppData\Local\Temp`）
  下 `mkdir`（`EPERM`）；同一 Node 直接启动或在 `cmd.exe` 下可以。为只在本次基线命令里避开这一
  环境限制，创建并使用了项目内忽略目录 `.tmp/`，把 `TEMP`/`TMP` 设为该目录。日志中的
  “临时目录 EPERM”均发生在该设置之前；设置后 `just test` 与 `just verify` 都通过。
  输出编码用 `chcp 65001` 固定为 UTF-8 后再存日志。
- 本地复现基线的环境形状（仅为本次运行设置，不写入系统或仓库）：

  ```powershell
  $project = 'D:\Learning\College\self\神奇妙妙小道具\dsh-eta-guard'
  $env:PATH = 'D:\Learning\College\self\神奇妙妙小道具\.tools\bin;' `
    + 'C:\Users\mine1\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin;' + $env:PATH
  $env:JUST_JUSTFILE = 'D:\Learning\College\self\神奇妙妙小道具\.tools\justfile.windows'
  $env:JUST_WORKING_DIRECTORY = $project
  New-Item -ItemType Directory -Force -Path "$project\.tmp" | Out-Null
  $env:TEMP = "$project\.tmp"; $env:TMP = $env:TEMP
  cmd /d /s /c 'chcp 65001 >nul & just --color never verify'
  ```

## 上游基线结果（按工作流程顺序）

| 命令 | 结果 | 关键输出 |
|---|---|---|
| `just install` | exit 0 | `Already up to date`；pnpm `12.3.4` |
| `just typecheck` | exit 0 | `pnpm exec tsc --noEmit` 无错误 |
| `just build` | exit 0 | Host `lib/index.js` 与 Client `lib/client.js` 构建完成 |
| `just test` | exit 0 | 6 个测试文件、34 个测试通过（Vitest 3.2.7） |
| `just verify` | exit 0 | typecheck + build + test + `check-client` + `pnpm pack --dry-run` 全部通过；pack 预览包含 `lib`、`cordis.patch.yml`、`dsh-plugin.naming.json`、README、LICENSE |

`build` 会重写上游提交的 `lib` 产物（本次差异只在 source map 等的生成字节/行尾），
已在基线记录后恢复为上游 HEAD 的 `lib`，避免把构建噪声混入 M0 提交。
最终证据日志保留在 `docs/evidence/just-install.txt`、`just-typecheck.txt`、
`just-build.txt`、`just-test.txt`、`just-verify.txt`。

## M0 交付检查

- 分支：`feat/eta-guard`；remote 仅有 `upstream`；没有推送、打 tag 或发布。
- 退出条件：基线测试全绿；`docs/spikes.md` 存在并选定了路线 B；没有安装开发版到
  `desktop`/`web` profile，`desktop` 文件哈希未变；没有写业务代码。
- 待用户确认：见 [spikes.md §5.3](./spikes.md#53-待用户确认的点)（路线 B 的提醒内容/重试后果、
  `timeoutMs` 严格要求 `=== T` 还是允许 `<= T`、以及采用新包名/entry id `dsh-eta-guard`）。
