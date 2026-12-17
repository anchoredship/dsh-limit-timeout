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
| 2026-12-17 | M1 | 改名与插件标识 | `package.json#name`、bundle entry id、`PLUGIN_ID`、`tsdown.client` 注册 id、locale namespace、命名清单与 README 全部改为 `dsh-eta-guard`；`check-client` 输出 `dsh-eta-guard: client loader registration ok` | Host 配置 |
| 2026-12-17 | M1 | 扩展 Host Config 与跨字段校验 | 新增 9 个 volatile 字段；schema 校验单字段；`internal/config` 钩子 + `validateLimitTimeoutSettings` 校验有限正数/整数/枚举/上下限关系；`readLimitTimeoutSettings` 每次读引用最新值 | 设置页控件与文案 |
| 2026-12-17 | M1 | 设置页加 ETA 分组 | 新增启用开关、factor/最少样本数/尾部系数/上下限/样本窗口/保留天数输入、统计量枚举选择，中文/英文标签与推荐范围提示、单位、覆盖标记/重置、非法值和保存失败文案 | 补测试 |
| 2026-12-17 | M1 | 测试与构建 | `just verify` exit 0：TypeScript 通过；Host/Client 构建通过；6 个测试文件 76 个测试通过（其中 `settings.test.ts` 45 个、`runtime.test.ts` 6 个）；`check-client` 通过；`pnpm pack --dry-run` 显示 `dsh-eta-guard@0.1.0` | 真实宿主验证 |
| 2026-12-17 | M1 | 真实 0.3.0-rc.2 设置页验证 | 隔离 `DSH_HOME=.dsh-test`、scratch profile 从 web 模板创建；真实页面显示新分组；合法保存写入 `cordis.patch.yml`；`factor=0` 被客户端拦截；`minEstimateMs>maxBudgetMs` 被 Host 拒绝且 patch 哈希不变；重启服务后字段保留；保存后不重启即更新（服务 PID 未变）。证据见 [m1-settings-verification.md](./evidence/m1-settings-verification.md) | 提交并同步 |
| 2026-12-17 | M2 | 实现估算器纯函数 | 新增 `src/estimator.ts`：最近秩分位（median/p90/p95）、`estimateStat`、`clamp`、四舍五入后 clamp 的 `computeThreshold`、样本不足返回 learning；无 IO/Cordis | 实现历史账本 |
| 2026-12-17 | M2 | 实现历史账本 | 新增 `src/history.ts`：规范化命令/workdir + 随机盐 HMAC-SHA256 指纹；JSON 只含 salt/指纹/耗时/时间戳；动态 sampleWindow/retentionDays；原子写、进程内按路径串行、条目/样本/文件大小上限、损坏降级 | 补测试 |
| 2026-12-17 | M2 | 运行 M2 测试与 verify | 新增 23 个 estimator 测试、29 个 history 测试；`just verify` exit 0，8 文件 128 测试通过；日志 [m2-just-verify.txt](./evidence/m2-just-verify.txt)；M2 模块尚未接入 `src/index.ts`，运行时不发提醒、不改 UI | 进入 M3 运行时接入 |
| 2026-12-17 | M3 | 实现路径 B 运行时模块 | 新增 `src/runtime-guard.ts`：读取 bash/pwsh 前台调用与 workdir，纯函数 `evaluateEtaGuard` 按 T/会话上限/显式 `timeoutMs≤T` 判定；`tools/execute` 包装器只在成功前台结果时记样本；无定时器/中途注入 | 接入 Host apply |
| 2026-12-17 | M3 | 接入历史账本与实时设置 | `src/index.ts` 构造 `HistoryStore`（`$DSH_HOME/eta-guard/history.json`），sampleWindow/retentionDays 每次取实时设置；从 `workingDirectory.get(session)` 取 cwd；注册第二个 `tools/pre-execute` 与 `tools/execute`，保留原等待上限监听器和 guard | 补假工具/假时钟测试 |
| 2026-12-17 | M3 | 运行 M3 测试与 verify | 新增 `tests/runtime-guard.test.ts` 39 个测试；`tests/runtime.test.ts` 增至 7 个；`just verify` exit 0，9 文件 168 测试通过；日志 [m3-just-verify.txt](./evidence/m3-just-verify.txt) | 更新文档并提交 |
| 2026-12-17 | M4 | 刷新隔离 scratch 安装与探针 | 用 `dsh plugin --profile scratch remove/add file:…` 重装后，安装 `lib/index.js` 哈希与仓库一致；临时 `--patch` 探针通过真实 `ctx.agents.create`（standard preset `agentPresets.mount`）和 `ctx.tools.execute` 驱动真实 0.3.0-rc.2 tools 管线；未使用模型凭据/未动 desktop | 运行真宿主矩阵 |
| 2026-12-17 | M4 | 真宿主学习→ETA 拒绝→≤T重试→原生转后台 | 真实 `pwsh` 成功样本落盘；3 样本后缺省 timeout 被拒（T=1550），第 4 次显式 `timeoutMs=1550` 成功；promotion 返回 `kind:'promoted'` 与 `[still running after 982ms; moved to background job pwsh-0c3aea0c37c54b21]`，promoted 不记样本；`job_output` 回收成功 | 验证失败/取消/workdir/旧行为 |
| 2026-12-17 | M4 | 真宿主失败/取消/workdir/enabled/热更新/重启 | 52/52 检查通过（[m4-real-host-result.jsonl](./evidence/m4-real-host-result.jsonl)）；失败 exit 7、AbortError 不记样本；不同 workdir 独立指纹；旧等待上限先拒绝 70000、ETA 拒绝 30000；enabled=false 停约束与样本、旧等待上限仍生效；factor/stat/tail/min/max 热更新下一次 T 依次为 2175/2385/1193/725/5000/500；重启后历史 4 样本与设置保留且立即 T=500 拒绝。详见 [m4-verification.md](./evidence/m4-verification.md) | 文档、verify 与提交 |
| 2026-12-17 | M4 | 记录 M4 验证与最终 verify | 新增 `docs/evidence/m4-*` 证据与验证报告；README/progress 更新；`just verify` exit 0（9 文件 168 测试通过），日志 [m4-just-verify.txt](./evidence/m4-just-verify.txt)；desktop profile 5 文件哈希仍全部一致 | 提交并推送 |
| 2026-12-17 | M5 | 安装前预检与备份 | 干净提交 `52abfa5`；`node --check` 两个构建产物 exit 0；`pnpm pack --dry-run` 与 manifest 复核通过（[m5-preflight.txt](./evidence/m5-preflight.txt)）。安装前备份 desktop 的 `package.json`/`cordis.patch.yml`/`pnpm-lock.yaml` 及两份附加 profile 文件到 `.tmp/m5-desktop-backup`，副本哈希全部 MATCH；desktop 原来无 `dsh-eta-guard`/`dsh-limit-timeout`。 | 桌面插件页安装 |
| 2026-12-17 | M5 | 桌面端安装并启用当前包 | 经 CUA 在桌面 DSH「插件 → 添加插件」输入本地 `dsh-eta-guard` 目录 → 安装 → 立即启用；显示“已安装 dsh-eta-guard 0.1.0”并运行中。`package.json` 新增 `"dsh-eta-guard": "link:D:/…/dsh-eta-guard"`、bundles 19→20；`pnpm-lock.yaml` 更新；其余 3 个 profile 文件哈希未变。安装的 `lib/index.js` 哈希与仓库一致。设置卡显示全部 ETA 默认值，系统提示出现 Wait budget 说明。 | 活体验证 |
| 2026-12-17 | M5 | 安装后桌面 ETA 活体验证 | 当前 desktop 会话同一无害 `pwsh` 命令 3 次成功后，第 4 次缺省 timeout 被 ETA 拒绝（3 samples, E=726ms, p95=747ms, T=5000ms）；`timeoutMs=5000` 重试成功并写样本。desktop `C:\Users\mine1\.dsh\eta-guard\history.json` 该指纹 4 条样本 `747/726/724/740ms`，只含元数据。证据见 [m5-live-verification.json](./evidence/m5-live-verification.json)、[m5-desktop-history-after.json](./evidence/m5-desktop-history-after.json)、[m5-plugin-detail.webp](./evidence/m5-plugin-detail.webp)。 | 回滚记录与文档 |
| 2026-12-17 | M5 | 记录安装与回滚、最终 verify | 新增 [m5-install-rollback.md](./evidence/m5-install-rollback.md)、[m5-profile-after.json](./evidence/m5-profile-after.json)、[desktop-profile-before-m5.sha256](./evidence/desktop-profile-before-m5.sha256) 与预检日志；README 增加桌面安装/卸载说明；`just verify` exit 0，9 文件 168 测试通过（[m5-just-verify.txt](./evidence/m5-just-verify.txt)） | 提交并推送 |
| 2026-12-17 | M5 | 用户手动重启 desktop 后复验 | 新 Host 创建于 13:56:10（PID 16284，端口 59011），旧 main/host PID 28112/27620 已退出；desktop profile 仍含 `link:` 依赖与 bundle（20 个），安装的 lib/index.js 哈希与仓库一致；`history.json` 11 条/目标指纹 4 样本（`747/726/724/740ms`）保留。重启后同一命令缺省 `timeoutMs` 立即被 ETA 拒绝（4 samples，E=726，T=5000）；`timeoutMs=5000` 重试成功并形成 5 条样本（[m5-history-after-restart.json](./evidence/m5-history-after-restart.json)）。证据：[m5-restart-verification.json](./evidence/m5-restart-verification.json) | 更新证据并提交 |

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

## M1 配置与设置页

### 已落地

- **改名**：包名、bundle patch 的 id/name、`PLUGIN_ID`、Client loader 注册 id、locale namespace、
  `dsh-plugin.naming.json` 与 README 均改为 `dsh-eta-guard`。`dsh-limit-timeout` 只保留在
  上游来源文档和历史进度里。
- **Host 配置字段**（全部 `.volatile()`，`src/shared.ts`/`src/settings.ts`/`src/index.ts`）：
  - 原有 5 字段：`defaultLimitMs`、`hardLimitMs`、`allowEscalation`、`requireExplicitJobWaitMs`、`suppressRepeatToolReminders`；
  - 新增 9 字段：`enabled=true`、`factor=3`、`estimateStat=median`、`minSamples=3`、`tailFactor=1.5`、
    `minEstimateMs=5000`、`maxBudgetMs=1800000`、`sampleWindow=50`、`retentionDays=30`。
  - 单字段由 Schemastery schema 校验：有限数值、`.step(1)` 整数、`.min` 下界、统计量枚举；系数/尾部系数的
    有限性与正负、`minSamples ≥ 1`、`minEstimateMs ≤ maxBudgetMs`、`defaultLimitMs ≤ hardLimitMs` 等
    由 `validateLimitTimeoutSettings` 校验。
  - `apply()` 用 `{ prepend: true }` 注册 `internal/config` 钩子并在 `next()` 拿到 schema 解析后的候选后校验，
    因此设置保存（configEditor 调 `fiber.resolveConfig`）和 volatile 更新都会拒绝非法候选并抛出明确错误。
  - `readLimitTimeoutSettings(config)` 每次从 `Volatile.get()` 读取，不缓存旧值；设置读取测试覆盖。
- **Client 设置卡片**（`src/client/settings-form.ts`/`fields.tsx`/`settings-card.tsx`/`locales.ts`/`styles.ts`）：
  - 新增“ETA 守护（估计耗时）”分组（独立分隔与标题），字段顺序与工作流程 §3 一致；
  - 开关用官方 `Switch`；枚举用带语义 token 的原生 `select`（带覆盖/重置）；小数与整数输入用
    `SettingsValueField` 与自定义草稿解析约束；中英文文案、单位（毫秒/ms）、推荐范围与边界提示齐全；
  - 保存失败提示明确提醒检查范围与上下限关系，草稿保留；非法草稿在本地阻止保存（如 factor=0）；
  - 仍是草稿式保存（修改→保存→原子写；重新加载会丢弃未保存草稿）。
- **测试**：`tests/settings.test.ts` 覆盖默认解码、全部新字段、schema 拒绝 15 类非法单字段、
  `validateLimitTimeoutSettings` 的有限数/整数字段/枚举/上下限、`readLimitTimeoutSettings` 实时读取；
  `tests/runtime.test.ts` 增加 `internal/config` 跨字段拒绝与其他 fiber 不受影响的测试；
  `tests/limits.test.ts` 更新设置类型。`just verify` 全部通过。

### 真实宿主结果

见 [M1 真实宿主设置页验证记录](./evidence/m1-settings-verification.md) 与截图：
[初始值](./evidence/m1-settings-eta-initial.png)、
[保存失败提示](./evidence/m1-settings-eta-invalid.png)、
[重启后读回](./evidence/m1-settings-eta-after-restart.png)、
[热更新后](./evidence/m1-settings-eta-hotupdate.png)。

### 尚未覆盖 / 下一阶段

- `enabled=false` 的运行时效果（停止记录样本、停止 ETA 约束）要等 M3 把 ETA 逻辑接入后才能验证；
  M1 已验证该开关的保存、回读与重启保留。
- 历史账本、指纹、估算器与运行时 `timeoutMs` 约束属于 M2/M3，尚未在 M1 实现。
- 未对 `desktop` profile 做任何安装或修改；真实验证只使用 `.dsh-test` 隔离目录与临时端口 52891，
  测试结束已停止 scratch web 与无头 Edge。

## M2 历史账本与估算器

> 状态：纯模块与测试已完成（`just verify` exit 0，128 个测试通过）；**尚未接入 `src/index.ts`**，
> 不改变当前运行时行为、UI 或构建产物。M3 才接入 `tools/pre-execute` / `tools/execute` 与 `enabled` 门控。

### 文件

- `src/estimator.ts` + `tests/estimator.test.ts`（23 个测试）
- `src/history.ts` + `tests/history.test.ts`（29 个测试）

### 估算器契约（`src/estimator.ts`）

- 分位数明确采用**最近秩法**：升序样本第 `ceil(p × n)` 个值；偶数个样本的 median 取较低
  中位数（20 个样本时 median=第 10 个、p90=第 18 个、p95=第 19 个）；3 个样本的 p95 为最大值。
  无效/负数/非有限样本被忽略，不修改输入数组。
- `computeThreshold(samples, policy)`：
  - 有效样本少于 `minSamples`：只返回 `{status:'learning', sampleCount, requiredSamples}`，
    不返回估算/阈值；
  - 足够时返回 `{status:'ready', sampleCount, estimateMs, p95Ms, thresholdMs}`；
  - 计算：`factorTerm = round(factor × E)`；`tailFactor === 0 ? 0 : round(tailFactor × p95)`；
    `raw = max(factorTerm, tailTerm)`；`T = round(clamp(raw, minEstimateMs, maxBudgetMs))`；
  - `factor`/`tailFactor` 的极端乘积溢出为正无穷时由 `maxBudgetMs` 压回；
    测试覆盖 0/1/2/3 样本、三个统计量、factor/tailFactor、`tailFactor=0`、四舍五入、上下限相等、
    溢出/下溢和非法配置。
- `clamp`/其他非法配置抛出 `RangeError`；该模块无文件、网络或 Cordis 依赖。

### 账本契约（`src/history.ts`）

- **指纹**：`toolName + ":" + HMAC-SHA256(salt, normalizedCommand + "\n" + normalizedWorkdir)`。
  salt 为每个账本随机 32 字节（base64url），随账本保存。`normalizeCommand` 只统一
  CRLF/CR→LF、移除 BOM 与首尾空白；**不折叠内部空白、不改引号/字符串内容**。`normalizeWorkdir`
  对 Windows 盘符/UNC 路径统一分隔符、normpath、去尾斜杠并转小写；POSIX 保留大小写。
- **隐私**：磁盘 JSON 顶层只有 `version`、`salt`、`entries`；每个指纹条目只有 `samples`，
  每条样本只有 `durationMs`、`timestamp`。不存命令原文、workdir、stdout/stderr、凭据或输出；
  测试用带 `sk-...` 和敏感目录名的命令验证磁盘文件不含这些字符串。
- **位置**：`defaultHistoryPath()` 默认返回 `$DSH_HOME/eta-guard/history.json`（DSH_HOME 缺省时
  `~/.dsh/eta-guard/history.json`）；与 M0 文档的插件自有目录回退一致，路径可由测试/调用方覆盖。
- **读取/清理**：`lookup()`/`lookupDurations()` 每次读取当前策略（`policy` 可为读取函数），
  应用 `retentionDays` 与 `sampleWindow`；旧样本被过滤，不修改磁盘直到下一次写入。
- **写入**：`recordSuccess()` 在模块级按绝对路径的 Promise 队列中串行；每次读当前文件→清理→追加
  →应用上限→写同目录唯一临时文件→`fsync`→原子 `rename`。同路径并发（包括多个 store 实例）
  不丢样本；测试中 25 并发记录完整保留，无 `.tmp` 残留。
- **有界**：每指纹 `sampleWindow` 同时受固定上限 `MAX_SAMPLES_PER_FINGERPRINT=5000` 截断；
  整个库 `MAX_HISTORY_ENTRIES=2000`、`MAX_HISTORY_FILE_BYTES=2 MiB`。超出条目数时按最近时间
  丢弃最久未更新指纹；超出文件大小时优先保留最近指纹，必要时从最旧样本开始裁剪，仍保留最新样本。
  `maxEntries`/`maxFileBytes` 可在测试中注入更小值验证。
- **错误容忍**：缺文件查询返回 `[]` 且不创建文件；损坏 JSON、错误 version/salt/entries、超大文件、
  非普通文件或读取错误均降级为空并给出不含命令的警告；下一次成功写入重建/覆盖合法账本。
  非法耗时/输入返回 `{recorded:false, reason}`；写入失败（如路径被目录占用）返回
  `{recorded:false, reason:'io-error'}`，不抛出、不阻塞工具执行。

### M2 验证

- `just verify` exit 0：TypeScript 通过；构建、`check-client`、`pnpm pack --dry-run` 通过；
  8 个测试文件、128 个测试通过（estimator 23、history 29，原有 76 个无回归）。
- 完整日志：[m2-just-verify.txt](./evidence/m2-just-verify.txt)。
- 代码随本阶段提交落地；下一步 M3 从这里接入运行时。

## M3 运行时看门狗（路径 B）

### 已落地

- **运行时模块** `src/runtime-guard.ts`
  - `readShellCall` 只接受 `bash`/`pwsh` 且 command 非空的参数；记录 `background`、显式
    `timeoutMs` 与 `workdir`。
  - `resolveCallWorkdir` 与工具参数语义一致：有绝对 workdir 用它，相对 workdir 基于 session
    当前目录解析，缺省用 session 目录；无法确定时不查历史、不施加 ETA。
  - `evaluateEtaGuard` 是纯函数：
    - `enabled=false` 或非候选调用 → allow；
    - 样本不足 `minSamples` → learning、allow；
    - 样本足够 → `computeThreshold`；
    - `T > sessionLimitMs` → 不做 ETA 约束，交给现有等待上限流程；
    - `T <= 0` → 不做约束（避免要求无法满足的非正 `timeoutMs`）；
    - `T <= sessionLimitMs` → 必须显式给出有限正数 `timeoutMs ≤ T`（用户已确认允许小于 T）；
      否则 deny，理由包含工具名、样本数、E、p95、T、`timeoutMs` 重试示例与
      `run_in_background: true` 替代方案，不含命令原文/workdir/输出。
  - `successfulForegroundCwd(result)` 只在非错误、`kind:'foreground'`、`exitCode === 0`、
    `timedOut === false`、`aborted === false` 且无 `stopped` 时返回权威 `cwd`。
  - `createEtaRuntime` 返回两个监听器：
    - `beforeExecute`：先检查现有等待上限是否本来就会拒绝（若会，交给原监听器拒绝并记日志，
      ETA 不抢理由）；再检查设置/前台/workdir，查询 `history.lookupDurations` 并调用
      `evaluateEtaGuard`；任何查询或计算错误只记日志并继续 `next()`，不阻塞调用。
    - `aroundExecute`：只在 `enabled=true` 且是前台 bash/pwsh 时用局部变量测 `next()` 耗时；
      `next()` 正常返回后才在成功前台结果上调用 `history.recordSuccess`（用结果的 cwd 生成指纹）；
      失败、取消、`timedOut`、`stopped`、`promoted`、`background` 均不写样本；写账本失败/抛出只记日志，
      仍返回原工具结果。未使用定时器或全局 call 状态，因此并发调用互不串扰，卸载也无需清理
      资源（Cordis 自动移除 `ctx.on` 监听器）。
- **Host 接线** `src/index.ts`
  - 构造 `HistoryStore`：路径 `defaultHistoryPath()`，策略读取器每轮返回
    `{ sampleWindow, retentionDays }`，警告经 `ctx.logger.warn` 输出；
  - `sessionCwd` 每次调用从 `ctx.get('workingDirectory')` 取服务并调用无 I/O 的
    `workingDirectory.get(agent.session)`（不缓存可能后挂载的服务）；
  - ETA `tools/pre-execute` 注册为 `{ prepend: true }`（与现有等待上限监听器兼容，先后顺序
    不影响结果：ETA 先判断现有等待上限本应拒绝则交给它）；`tools/execute` 包装器注册为普通
    waterfall 监听器。原有 `tools/pre-execute` 等待上限、`ctx.tools.guard`、申请工具与提示
    全部保留。
  - M3 没有添加 UI 字段或修改设置页；没有新增运行时依赖/包。

### 测试与验证

- `tests/runtime-guard.test.ts`（39 个测试）覆盖：
  - `readShellCall`/`resolveCallWorkdir`/`successfulForegroundCwd` 的参数与结果判定；
  - `evaluateEtaGuard`：disabled、非候选、0/1/2 样本学习、`T > sessionLimit`、`T <= 0`、
    显式值等于/小于 T、缺失/0/负数/NaN/Infinity/超 T、factor/tailFactor/estimateStat 热切换；
  - pre-execute 监听器：学习中放行并查询正确指纹输入、拒绝理由、现有等待上限优先、enabled/
    后台/无 workdir/非 shell 跳过、历史查询失败放行；
  - execute 包装器：成功记录 cwd/耗时/命令、失败与取消/转后台不记、disabled 与执行中关闭
    enabled 不记、next 抛错不记、账本失败不影响结果、并发各自计时；
  - 与真实 `HistoryStore` + 假工具/假时钟的集成：三次成功学习 → 拒绝未传 timeout 的调用 →
    被拒绝调用不写样本 → `timeoutMs=1200` 重试成功写入第 4 个样本 → 失败命令不写 → 不同
    workdir 不混样本 → 后台不写。
- `tests/runtime.test.ts` 增至 7 个：确认新监听器/包装器已注册，且 `enabled=false` 时 ETA
  监听器直接放行。
- `just verify` exit 0：9 个测试文件、168 个测试通过；`check-client` 与
  `pnpm pack --dry-run` 通过；Host `lib/index.js` 已重新打包进新模块。
  完整日志：[m3-just-verify.txt](./evidence/m3-just-verify.txt)。

### 尚未覆盖 / 下一阶段

- M3 只运行了假工具/假时钟与真实账本集成测试；真实 0.3.0-rc.2 的 `pwsh` 转后台、
  `tools/execute` 实际结果形状与设置热更新留到 M4 隔离集成验证。
- `desktop` profile 仍未安装/修改；M4 只使用 `.dsh-test` 一次性 scratch profile。
- 路径 B 的到线结果仍是 DSH 原生 `[still running after Tms; moved to background job <jobId>]`，
  没有插件自定义的 call-id/E/样本数提醒；这是用户已确认的取舍。

## M4 隔离真宿主集成验证

### 环境与驱动

- `DSH_HOME` 指向 `.dsh-test`，在 scratch profile 用官方 CLI 重新 `remove` / `add file:` 当前本地包；
  安装后的 `lib/index.js` 哈希与仓库 `lib/index.js` 一致（M3 构建）。没有改动 `desktop` profile；
  2026-12-17 验证前后 5 个 desktop 快照文件 SHA-256 全部一致。
- 启动 scratch web 时用 `--patch` 临时加载测试探针（launcher 选项需在 `--port` 前）。
  探针不调用模型/不需要 API Key：先等 settings 中 `dsh-eta-guard` 可用，再通过
  `ctx.agents.create` 创建真实 Agent（`meta.agentPreset='standard'`，setup 中
  `ctx.agentPresets.mount(agentCtx, presetId)`），用该 Agent 的 `ctx.tools.execute` 实际执行
  `pwsh`、`job_output`，并真实 `dispose()`。真实工具列表包含 `pwsh`、`job_output` 与
  `request_wait_extension`。
- 首次用默认 `workspace-write` 运行真实 `pwsh` 时，Windows ACL 沙箱在测试工作目录的
  `SetNamedSecurityInfoW` 授权失败（`SANDBOX_PREPARATION_FAILED`，命令未运行、无样本）。
  根因是 scratch 测试目录的 ACL 授权；只在隔离 scratch 进程环境设
  `DSH_PERMISSION_MODE=danger-full-access` 后重跑成功。未改插件代码，也未改 desktop profile。
- 真宿主探针结果：**52 个检查全部通过，失败 0**；另做了一次同 `DSH_HOME` 的重启探针，确认历史
  4 条样本与设置跨重启保留。服务器 stderr 为 0 字节；验证后关闭 scratch web，52892 端口已释放。
  完整结果与未覆盖说明见 [m4-verification.md](./evidence/m4-verification.md)。

### 真宿主覆盖摘要

- 3 次真实成功 `pwsh` 学习样本（775/795/725 ms）写入 `history.json`；文件只有
  salt/指纹/耗时/时间戳，无命令原文/workdir/输出；缺省 timeout 被 ETA 拒绝（3 samples, T=1550 ms），
  被拒不写样本；显式 `timeoutMs=T` 重试成功写入第 4 条样本，下一次 T 变为 1450 ms。
- promotion 命令学习样本 495/476/491 ms（T=982 ms），flag 让同文本命令睡眠 `T+1200` 后带
  `timeoutMs=982` 调用：返回 `kind:'promoted'`、原生
  `[still running after 982ms; moved to background job pwsh-0c3aea0c37c54b21]`；promoted 不记样本，
  随后真实 `job_output` 返回 `eta-m4-promo` 和 `[status: completed, exit code: 0]`。
- 失败 exitCode 7 与真实 AbortController 取消（`AbortError/ABORTED`）都不写成功样本；
  同一命令在 `work` / `work-other` 两目录指纹不同且样本隔离。
- 既有等待上限仍先拒绝 `timeoutMs=70000`（60000 上限），不出现 ETA 理由；`timeoutMs=30000`
  在会话上限内但高于 T 时由 ETA 拒绝。`enabled=false` 时 ready 命令无 timeout 也成功、
  样本数不变、新命令不写历史，同时旧等待上限仍生效；重新 `enabled=true` 下一次立即恢复 ETA 拒绝。
- 无重启 hot update 后，下一次拒绝理由的 T 精确匹配独立公式：`factor=3` → 2175，
  `estimateStat=p95` → 2385，`factor=1+median+tail=1.5`（tail 主导）→ 1193，`tailFactor=0` → 725，
  `minEstimateMs=5000` → 5000，`maxBudgetMs=500` → 500。
- 重启探针读回设置（enabled=true, factor=1, median, maxBudget=500 等）并立即拒绝同一命令：
  `4 successful samples; E=725; T=500`；拒绝前后 history 文件哈希一致（未写样本）。
- `request_wait_extension` 在真实 Agent 工具列表中，但其用户审批点击链路未在本自动探针驱动；
  模型真实对话/自动重试也未驱动（tool-call 块由探针注入）。真实等待上限拒绝/优先级已实测，
  审批状态机与并发由 M3 的单元/假工具测试覆盖。`min>max` 保存拒绝由 M1 设置页真实测试覆盖。

### M4 证据

- [m4-verification.md](./evidence/m4-verification.md)、
  [m4-real-host-result.jsonl](./evidence/m4-real-host-result.jsonl)、
  [m4-real-host-summary.json](./evidence/m4-real-host-summary.json)、
  [m4-history-after.json](./evidence/m4-history-after.json)、
  [m4-restart-result.jsonl](./evidence/m4-restart-result.jsonl)、
  探针脚本 [m4-probe.mjs](./evidence/m4-probe.mjs) / [m4-restart-probe.mjs](./evidence/m4-restart-probe.mjs)。
- `just verify` exit 0（9 文件 168 测试；`check-client` 与 pack 预览通过），日志
  [m4-just-verify.txt](./evidence/m4-just-verify.txt)。

### 下一步

- M5 打包、安装与回滚：最终安装前需要用户确认；不要直接操作 desktop profile。当前 scratch 安装只用于 M4。

## M5 打包、安装与回滚

### 安装前

- 预检提交：`52abfa5c91d8cc147e29645c97ee89054d328461`（`feat/eta-guard`），工作树干净；
  `node --check lib/index.js` / `lib/client.js` 退出码 0；`pnpm pack --dry-run` 列出预期 10 项；
  manifest 的 `name/version/main/type/files/dsh.bundle.patch/engines.dsh/peerDependencies/dependencies`
  复核通过。详见 [m5-preflight.txt](./evidence/m5-preflight.txt)。
- 安装前备份 desktop 的 `package.json`、`cordis.patch.yml`、`pnpm-lock.yaml`（另存
  `cordis.yml`、`pnpm-workspace.yaml` 作安全备份）到忽略目录 `.tmp/m5-desktop-backup/`。
  5 个副本哈希均与原件一致；哈希基线为
  [desktop-profile-before-m5.sha256](./evidence/desktop-profile-before-m5.sha256)。
  安装前依赖 10、bundles 19，均无 `dsh-eta-guard` / `dsh-limit-timeout`；备份不含凭据/会话。

### 桌面端安装并启用

- 用户已在 M5 明确确认后，我通过 CUA 操作桌面窗口的「插件 → 添加插件」，填入本地目录
  `D:\Learning\College\self\神奇妙妙小道具\dsh-eta-guard`，点击「安装」；对话框显示已安装
  `dsh-eta-guard` 0.1.0，再点击「立即启用」。插件列表开关为开启，详情页显示运行中，
  当前会话系统提示出现本插件的 Wait budget 说明（当前上限 120000 ms / 硬天花板 1800000 ms）。
- 插件页的本地目录安装由宿主记录为
  `"dsh-eta-guard": "link:D:/Learning/College/self/神奇妙妙小道具/dsh-eta-guard"`；
  因此安装后的目录路径必须保留。desktop `package.json` 的 bundles 19→20，`pnpm-lock.yaml`
  更新；`cordis.patch.yml`/`cordis.yml`/`pnpm-workspace.yaml` 哈希未变（默认配置生效，
  无需写入 patch）。安装的 `node_modules/dsh-eta-guard/lib/index.js` 哈希与仓库当前
  M4 构建一致。详情摘要见 [m5-profile-after.json](./evidence/m5-profile-after.json)，
  设置卡截图 [m5-plugin-detail.webp](./evidence/m5-plugin-detail.webp)。

### 安装后验证

- 在当前 desktop 活动会话中，同一无害 `pwsh` 命令（`Start-Sleep -Milliseconds 250;
  Write-Output 'eta-m5-live'`，workdir 为工作区根目录）连续 3 次成功学习；第 4 次不带
  `timeoutMs` 被真实 ETA 在启动前拒绝：
  `ETA guard: this foreground pwsh call has 3 successful samples; E = 726 ms (median), p95 = 747 ms, ... T = 5000 ms ...`。
- 带 `timeoutMs: 5000` 重试成功，输出 `eta-m5-live`；desktop
  `C:\Users\mine1\.dsh\eta-guard\history.json` 中该指纹 4 条样本，耗时
  `747/726/724/740 ms`。history 只含 version/salt/指纹/耗时/时间戳，无命令原文/workdir/输出。
  记录见 [m5-live-verification.json](./evidence/m5-live-verification.json)、
  [m5-desktop-history-after.json](./evidence/m5-desktop-history-after.json)。
- 用户随后**手动重启了完整 desktop 应用**（新 Host 创建于 `2026-12-17 13:56:10 +08:00`）。
  重启后核对（[m5-restart-verification.json](./evidence/m5-restart-verification.json)）：旧
  main/host PID 28112/27620 已退出，新 main PID 3356、Host PID 16284（端口 59011）；
  desktop profile 仍含 `link:` 依赖和 `dsh-eta-guard` bundle（20 个），安装的 `lib/index.js`
  哈希与仓库一致；重启前 `history.json` 为 11 条/`eta-m5-live` 指纹 4 样本
  （`747/726/724/740ms`），重启后仍存在。重启后的同一命令缺省 `timeoutMs` 立即再次被
  ETA 拒绝（`4 successful samples; E=726ms; p95=747ms; T=5000ms`）；`timeoutMs=5000`
  重试再次成功，之后该指纹 5 条样本（`747/726/724/740/751ms`，
  [m5-history-after-restart.json](./evidence/m5-history-after-restart.json)）。
- 未在 desktop 重复执行 M4 的 52 项全矩阵；安装的 `lib/index.js` 与 M4 通过检查的构建哈希
  相同。实际卸载/禁用或恢复备份的回滚操作仍未执行，保留已安装并启用的交付状态。

### 回滚

- 详细步骤见 [m5-install-rollback.md](./evidence/m5-install-rollback.md)：优先在桌面插件页
  「查看 dsh-eta-guard → 卸载」或关闭启用开关；必要时退出应用后把 `.tmp/m5-desktop-backup/`
  中的 5 个文件复制回 `C:\Users\mine1\.dsh\profiles\desktop\`，重启后核对哈希与插件列表。
- **本次没有实际卸载已交付的 desktop 安装**（保留插件已安装并启用状态）；回滚备份已经核对
  可恢复，安装后只变更 `package.json`/`pnpm-lock.yaml`。实际未做“关闭活动 Host→恢复备份→
  重启”演练；隔离 scratch 上已做过 remove/add 重装与重启验证。可选的清理是删除本插件自有
  `C:\Users\mine1\.dsh\eta-guard\history.json`（不影响其他 profile 文件）。

### M5 证据

- [m5-install-rollback.md](./evidence/m5-install-rollback.md)、
  [m5-preflight.txt](./evidence/m5-preflight.txt)、
  [desktop-profile-before-m5.sha256](./evidence/desktop-profile-before-m5.sha256)、
  [m5-profile-after.json](./evidence/m5-profile-after.json)、
  [m5-live-verification.json](./evidence/m5-live-verification.json)、
  [m5-desktop-history-after.json](./evidence/m5-desktop-history-after.json)、
  [m5-plugin-detail.webp](./evidence/m5-plugin-detail.webp)。
- `just verify` exit 0（9 文件 168 测试；`check-client` 与 pack 预览通过），日志
  [m5-just-verify.txt](./evidence/m5-just-verify.txt)。
