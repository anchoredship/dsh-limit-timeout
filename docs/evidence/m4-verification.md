# M4 隔离真宿主集成验证记录

> 日期：2026-12-17  
> 宿主：Windows DSH Desktop `0.3.0-rc.2`（安装包内 `@deepseek-ai/*` 版本同）  
> 隔离位置：`dsh-eta-guard/.dsh-test/`（`DSH_HOME` 单独指向；`.gitignore` 忽略）。
> **没有安装、修改或驱动 `desktop` profile**；5 个快照文件的 SHA-256 校验在验证前后均一致。

## 隔离环境与驱动方式

- `scratch` profile 由 `web` 模板创建，`manifest.bundles` 包含 `dsh-eta-guard`；通过
  `dsh plugin --profile scratch remove dsh-eta-guard` 后重新
  `add file:D:/…/dsh-eta-guard` 刷成本仓库当前 `lib`。验证时安装的
  `node_modules/dsh-eta-guard/lib/index.js` SHA-256 与本仓库 `lib/index.js` 一致
  （`409bb4e4…`，M3 构建）。相同的 scratch `DSH_HOME` 保留了 M1 的配置并在本次运行中
  被测试探针通过真实 `settings.update()` 热更新。
- 启动命令为
  `dsh --profile scratch --patch <临时探针 patch> --port 52892 --no-open`；
  `--patch` 是 launcher 选项，必须放在 `--port` 等应用参数之前。探针是临时 `.tmp/` 文件，
  不随插件发布、不写入 scratch profile 的持久依赖。
- 探针不依赖模型凭据，也不发起模型对话。它通过 `ctx.inject(['tools'])` 启动，等待
  `dsh-eta-guard` 的 settings 描述可用；通过发布配置里的真实 `ctx.agents.create()` 创建
  一个隔离 Agent（`meta.agentPreset: standard`，setup 中调用
  `ctx.agentPresets.mount(agentCtx, presetId)`）；再用该 Agent 的
  `ctx.tools.execute({ calls, signal, agent })` 送入真实 `tool-call` 块，实际执行 `pwsh`
  和 `job_output`。这驱动了真实 0.3.0-rc.2 的 tools 管线、真实 Windows 子进程、原生
  promotion/job 机制、我们的 pre-execute/execute hooks、HistoryStore 与实时设置路径。
  每个 Agent 在场景结束时 `dispose()`。
- 首次以默认 `workspace-write` 启动时，探针目录在 Windows ACL 沙箱的
  `SetNamedSecurityInfoW` 授权阶段失败（`SANDBOX_PREPARATION_FAILED`），**命令没有运行、
  没有写样本**。根因是 scratch 测试工作目录的 ACL 授权失败；把**仅此隔离进程**的
  `DSH_PERMISSION_MODE` 设为 `danger-full-access` 后重跑。没有修改插件代码或 `desktop`
  profile；最终测试记录使用 danger-full-access 的 scratch 进程，命令为无害的
  `Start-Sleep`/`Write-Output`/`exit 7`。
- 探针的每个场景都由 `ctx.settings.update('dsh-eta-guard', patch)` 写入并确认
  `settings.describe()` 已返回新值；未重启进程即验证下一次调用的热生效。服务器日志
  stderr 为空（0 字节）。验证结束已停止 scratch web 与探针，52892 端口关闭。

## 结果摘要

- 探针共记录 **52 个检查，全部通过，失败 0**（见
  [m4-real-host-summary.json](./m4-real-host-summary.json) 与
  [m4-real-host-result.jsonl](./m4-real-host-result.jsonl)）。
- 一条额外的同 DSH_HOME 重启检查（[m4-restart-result.jsonl](./m4-restart-result.jsonl)）
  通过：重启后历史 4 个样本和设置仍被读取，下一次缺省 `timeoutMs` 调用立即被 ETA 拒绝。
- 没有出现自定义中途提醒；原生 promotion 文本与 M0 观察一致：
  `[still running after 982ms; moved to background job pwsh-0c3aea0c37c54b21]`。

## 真宿主关键结果

基础测试配置（由探针通过 settings 服务写入）：

```text
enabled=true, defaultLimitMs=60000, hardLimitMs=90000,
allowEscalation=true, requireExplicitJobWaitMs=false,
factor=2, estimateStat=median, minSamples=3, tailFactor=0,
minEstimateMs=0, maxBudgetMs=60000, sampleWindow=50, retentionDays=30
```

### 学习、隐私与 ETA 拒绝/重试

- 同一 `pwsh` 成功前台命令连续 3 次运行，实际写入
  `history.json` 的耗时为 `775/795/725 ms`；历史文件有 3 条样本，且样本数足够后
  缺省 `timeoutMs` 的第 4 次调用被拒：
  `ETA guard: this foreground pwsh call has 3 successful samples; E = 775 ms (median), p95 = 795 ms, and estimated threshold T = 1550 ms. ...`
  拒绝结果 `isError=true`，调用未启动；被拒绝后 history 仍为 3 条。
- 显式传 `timeoutMs = T + 1000` 也被 ETA 拒绝并提示 requested timeout 高于 T。
- 以 `timeoutMs = 1550` 重试被允许，实际返回
  `kind:'foreground', exitCode:0, timedOut:false`，并写入第 4 个样本（`720 ms`）；
  下一次缺省 timeout 调用显示 `4 successful samples`、`E=725`、`T=1450 ms`，
  与探针按公式计算的值一致。
- `history.json` 顶层只有 `version/salt/entries`，每条样本只有 `durationMs/timestamp`；
  原始文件不含命令文本（`eta-m4-learning`、`Start-Sleep`、`Write-Output`）或函数路径；
  指纹键为 `pwsh:<64 hex>`。

### 原生转后台（路径 B）

- 以 flag 文件保持命令文本不变：学习时命令快速成功（样本 `495/476/491 ms` → `T=982 ms`），
  写入 flag 后同一命令按 `T+1200 ms` 睡眠，带 `timeoutMs=T` 调用。
- 结果：`isError=false`、`value.kind='promoted'`、`value.jobId='pwsh-0c3aea0c37c54b21'`、
  `value.timeoutMs=982`，内容为
  `[still running after 982ms; moved to background job pwsh-0c3aea0c37c54b21]`。
- promotion 后该指纹仍只有 3 条成功样本（promoted 不记成功）；随后真实
  `job_output(job_id, wait:true, timeout_ms:10000)` 返回
  `eta-m4-promo\r\n[status: completed, exit code: 0]`，job 完成且没有留下运行中任务。

### 失败、取消、workdir 隔离

- 带 flag 的 `exit 7` 命令在 `timeoutMs=T` 内执行并返回
  `kind:'foreground', exitCode:7`；该指纹仍只有原 3 条成功样本（失败不记成功）。
- 用真实 `AbortController` 在 300 ms 时取消正在运行、睡眠 3 秒的 `pwsh`：返回
  `isError=true`, `AbortError/ABORTED`, `tool call aborted`；前后 history 指纹键集合不变，
  取消调用不写样本。
- 同一 `Write-Output 'eta-m4-workdir'` 命令在 `work` 与 `work-other` 两个绝对目录
  分别得到不同指纹：前者 3 条样本，后者第 1 次调用（没有 timeoutMs）被允许并写入第 1 条；
  之后前者缺省 timeout 被 ETA 拒绝，后者仍处于学习中而允许。写入记录的 cwd 来自真实
  pwsh 结果的 cwd。

### 既有等待上限回归与 enabled 门控

- `timeoutMs=70000`（会话上限 60000）被原有等待上限监听器拒绝，理由为
  "`timeoutMs` 70000 ms exceeds this session's wait limit of 60000 ms ..."，不包含 ETA 理由；
  说明原有等待上限仍优先，且 `run_in_background: true`/`request_wait_extension` 替代说明仍保留。
- `timeoutMs=30000`（≤60000、> 当前 T）则由 ETA 拒绝；`enabled=false` 时，即使某命令
  已有 4 个样本，缺省 timeout 的前台调用也成功执行，样本数保持 4，新命令被允许且不写历史；
  同时 `timeoutMs=70000` 仍被原有等待上限拒绝。重新 `enabled=true` 后下一次缺省 timeout
  调用立即回到 ETA 拒绝（`E=725, T=1450`）。`request_wait_extension` 在真实 Agent 的
  `getAll()` 工具列表中仍存在；实际用户审批点击链路未在本自动化探针中驱动（由现有
  `tests/runtime.test.ts` 状态机测试覆盖）。

### 设置热更新（无重启）

每次更新均由真实 `settings.update` 触发；下一条缺省 timeout 调用被拒理由里的 T 与探针
根据当前历史样本/新配置独立计算的值相等，且相对上一步发生变化：

| 设置变更（在已就绪 4 样本上） | 下一次拒绝理由的 T |
|---|---:|
| 初始 `factor=2, median, tail=0`（重新启用后） | 1450 ms |
| `factor=3` | 2175 ms |
| `estimateStat=p95` | 2385 ms |
| `factor=1, median, tailFactor=1.5`（tail 主导） | 1193 ms |
| `tailFactor=0` | 725 ms |
| `minEstimateMs=5000` | 5000 ms |
| `maxBudgetMs=500` | 500 ms |

上表验证了 factor/estimateStat/tailFactor/min/max 在真实运行时的下一次判定立即生效；
`tailFactor=1.5` 与 `tailFactor=0` 的差值直接体现 tail 项。`minEstimateMs > maxBudgetMs`
的保存拒绝仍由 M1 的真实设置页验证与 Host 校验测试覆盖（M4 探针只发送合法候选）。

### 重启后历史和设置仍生效

- 停止 snapshot 的 scratch web，用相同 `.dsh-test`、同一已安装包、同一工作目录与同一命令
  重新启动（加载临时重启探针）。新进程读回的设置仍为
  `enabled=true, factor=1, median, minSamples=3, tailFactor=0, minEstimateMs=0, maxBudgetMs=500, defaultLimitMs=60000, hardLimitMs=90000`。
- 启动后**没有重新学习**，缺省 `timeoutMs` 的同一命令立即被拒：
  `4 successful samples; E = 725 ms (median), p95 = 795 ms, T = 500 ms`。
  拒绝前已存在 4 条样本；拒绝后 `.dsh-test/eta-guard/history.json` 的 SHA-256 与重启前
  证据副本一致（拒绝不写样本），说明历史与学习状态在真实重启后保留。

## 与工作流程第 7 节矩阵的对应

| 矩阵项 | M4 证据 / 说明 |
|---|---|
| 无历史/样本不足只记录、不预测 | 真宿主 3 次学习调用均成功；达到 3 条前没有 ETA 拒绝（M3 0/1/2 单测亦覆盖） |
| 正常完成 (<T) 取消/无提醒并写样本 | 真宿主学习与 `timeoutMs=T` 成功，样本落盘；路径 B 无自定义定时器/提醒 |
| 实际耗时 >T 仍未返回 | 真宿主原生 `kind:'promoted'` + `[still running after 982ms; moved to background job …]` |
| 提醒后不重复；成功仍更新样本 | 路径 B 无自定义重复提醒；promoted 不记样本，后续真实 `job_output` 成功回收（**v1 不把 promoted 计成功**） |
| 工具失败/取消 | 真宿主 exitCode 7 与 AbortError 均不写成功样本 |
| factor/tailFactor/estimateStat 改变 | 真宿主热更新上表 6 个步骤逐一匹配新 T |
| minEstimateMs/maxBudgetMs 边界 | 真宿主热更新 clamp 到 5000/500；非法 min>max 的拒绝见 M1 真实验证与单测 |
| T > 当前等待上限 | M3 假工具/纯函数测试覆盖；真宿主已验证现有等待上限优先拒绝 |
| 同一命令不同 workdir | 真宿主两个绝对目录独立样本，ETA 仅在已学习目录拒绝 |
| 重启 DSH | 真宿主重启探针：历史 4 条与设置保留，下一次调用立即 ETA 拒绝 |
| 取消/卸载/会话结束 | 真宿主取消返回 ABORTED 且无新样本；路径 B 无定时器/全局 call 状态，Agent 销毁后探针正常结束；卸载清理结构上无需额外资源 |
| 两个命令同时跑 | M3 并发假工具测试各自计时；M4 真宿主场景均顺序执行，未做并行压测 |
| 存储损坏/写失败 | M2 单元测试覆盖损坏/超限/目录占位；M4 未注入损坏文件（保留给已有单测） |

未覆盖的真实对话面：本 M4 的 tool-call 块由探针注入，未驱动真实模型对话或模型自动重试；
`request_wait_extension` 的真实用户审批点击与 UI 流程未在 M4 中重放。它们不改变本次已验证的
工具管线/存储/设置事实；真实模型使用体验留待最终安装后人工确认。

## 证据文件

- [m4-real-host-result.jsonl](./m4-real-host-result.jsonl)：52 个真实宿主检查与每次
  tool-call 的脱敏摘要（完整本地工作路径、无害命令和 ETA 理由；无入口 token、无凭据）；
- [m4-real-host-summary.json](./m4-real-host-summary.json)：`okay: true`、`totalChecks: 52`、
  `failedChecks: []`、最终设置与 history 摘要；
- [m4-history-after.json](./m4-history-after.json)：最终真实 `history.json` 副本（仅
  salt/加盐指纹/耗时/时间戳）；
- [m4-restart-result.jsonl](./m4-restart-result.jsonl)：同 DSH_HOME 重启后的设置读回与立即 ETA 拒绝；
- [m4-probe.mjs](./m4-probe.mjs)、[m4-restart-probe.mjs](./m4-restart-probe.mjs)：本次使用的
  隔离探针源码（通过 `--patch` 临时加载，不随包发布）。
