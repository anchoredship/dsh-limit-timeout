# M0 API 取证与路线决定

> 日期：2026-12-17  
> 目标宿主：Windows DSH Desktop `0.3.0-rc.2`  
> 取证版本：安装包 `D:\DSH\resources\app.asar\dsh\node_modules\@deepseek-ai\` 下的 `0.3.0-rc.2`
> 对应源码/README。当前运行宿主的 `cordis_inspect` `Runtime.getVersion` 也返回 `0.3.0-rc.2`。  
> 性质：只读调查；没有修改已安装的 DSH、没有安装开发副本、没有改动 `desktop` profile。
> 文中 `@deepseek-ai/...` 路径都相对于
> `D:\DSH\resources\app.asar\dsh\node_modules\`。

## 0. 结论摘要

1. **路线 A 不能满足“工具尚未返回时让模型看到检查提醒”。**
   `Agent.inject()` 与 `Agent.steer()` 都只是把一条消息放进下一次 pre-step 才领取的 inbox；
   agent loop 当前正在 `await tools.execute(...)`，在工具批次返回前到不了下一次 pre-step。
   因此消息最早只能在工具已经返回后的下一个模型步骤被看到，不能作为运行中提醒。
   提前返回 `tools/execute` 包装器来“制造”下一步违反工具管线要求的 quiescence，也不能采用。
2. **选择降级路线 B：`tools/pre-execute` 校验 + DSH 原生 `pwsh` 超时转后台。**
   样本足够且估算阈值 `T` 不超过当前会话等待上限时，对普通前台调用要求显式给出
   `timeoutMs: T`；未按要求给出则拒绝并提示改成 `timeoutMs: T` 或
   `run_in_background: true`。到点由 DSH 原生把仍运行的命令转后台并返回控制权给模型。
   **v1 不再实现自定义定时器与模型提醒注入。**
3. **包名与 entry id 采用 `dsh-eta-guard`**，作为包含等待上限逻辑的独立后继包，
   不沿用 `dsh-limit-timeout` 的包名/entry id，避免与上游安装项冲突。
   最终安装前仍需完成备份与用户确认，并确保不同时启用旧包和新包。
4. **设置持久化先沿用上游的 volatile Config + configForms 方案。**
   0.3.0-rc.2 的 settings 表单面向 active、唯一地址的 entry，支持 bundle 声明的 entry，
   写入落到 profile patch（或在 home patch 覆盖时落 home patch）。上游 `dsh-limit-timeout`
   的 id 与 bundle patch 行 id 一致，正好符合该机制。M1 必须实测“保存→重启保留→热生效”；
   若实测不成立，再改用插件自有原子 JSON 文件。
5. **路径 B 的契约后果需要在 M1 前向用户确认**：
   到线时模型看到的是 DSH 原生渲染
   `[still running after <T>ms; moved to background job <jobId>]`（可能带已有输出），
   它包含 `T` 与 job id，**不包含 call-id、E、样本数**；也不会出现插件自定义的提醒文本。
   若样本历史首次要求 `timeoutMs: T` 而模型未设置，会先收到一次拒绝，再重试；这是路径 B
   在“模型未按建议传参”时的固有额外步骤。

## 1. Tools hooks：签名、先后顺序与约束

### 1.1 实测的签名/合同

来源：`@deepseek-ai/dsh-tools/src/events.ts:8-49`、`src/contracts.ts:481-525`、`src/index.ts:556-600`。

| Hook / 注册 API | 0.3.0-rc.2 签名 | 合同要点 |
|---|---|---|
| `tools/pre-execute` | `(exec: ToolExecution, next: () => Promise<PreToolDecision>) => Promise<PreToolDecision>` | waterfall；可返回 `allow` / `deny` / `cancel` / `ask`；不是改写参数的地方（参数在策略前已经快照并记录） |
| `tools/execute` | `(exec: ToolDispatchExecution, next: () => Promise<ToolExecutionResult>) => Promise<ToolExecutionResult>` | 包在工具真正执行外的 waterfall；只能替换 `exec.signal`，不能改 call 身份；包装器必须恢复 signal 并等内层达到 quiescence |
| `tools/post-execute` | `(exec: ToolExecution, result: Readonly<ToolExecutionResult>, next: () => Promise<PostToolDecision>) => Promise<PostToolDecision>` | 对执行结果做接受/替换/阻断的 waterfall；工具抛出错误也会走到这里 |
| `tools/result` | `(exec: Readonly<ToolExecution>, result: Readonly<ToolExecutionResult>) => undefined` | 最终结果的 emit 观察器；监听器错误会被包含，不改变工具结果 |
| `ctx.tools.guard(guard)` | `guard: (execution: Readonly<ToolExecution>) => string \| ToolGuardDenial \| undefined` | 单调拒绝守卫，无“允许”结果；按 global → 各层 scope guard 顺序，第一个非 undefined 生效 |

`PreToolDecision` 的四个分支（`contracts.ts:481-485`）：
`{kind:'allow'}`、`{kind:'deny', reason, info?}`、`{kind:'cancel'}`、
`{kind:'ask', reason?, displayReason?}`。
守卫只返回拒绝理由（或带 `info` 的拒绝）或 `undefined`（`contracts.ts:517-525`）。

### 1.2 实际执行顺序（0.3.0-rc.2）

来源：`@deepseek-ai/dsh-tools/src/pipeline.ts`。

1. `prepare()` 创建执行对象：查找定义、检查不可改写的拒绝、快照/冻结参数；调用方已取消则直接结算（`pipeline.ts:182-311`）。
2. `tools/pre-execute` waterfall（`pipeline.ts:314-317`）。
3. 如果返回 `ask`，调用 `ctx.approval.request(...)`；没有 approval 通道时退化为拒绝（`pipeline.ts:318-320`, `568-609`）。
4. 若决定是 `allow`，执行 `tools.checkGuards(exec)`；任何守卫拒绝即产生错误结果（`pipeline.ts:328-340`，`index.ts:592-600`）。
5. 再次检查原始调用方取消（`pipeline.ts:341-343`），然后进入 `dispatch()`。
6. `tools/execute` waterfall 包住 `dispatchToolBody()`；内层才真正 `tool.execute(args, exec)`，随后规范化结果（`pipeline.ts:378-407`, `421-450`）。
7. 进入 `complete()` 后运行 `tools/post-execute`，再物化/最终化结果并调用 `tools/result` 观察器（`pipeline.ts:471-523`, `622-659`）。

因此：

- `tools/pre-execute`、审批、`tools.guard` 都在 `tools/execute` wrapper **之前**。
- `tools/execute` wrapper 开始执行时，调用已经通过所有允许/拒绝策略；若它在这里拒绝已经太晚，
  也不能阻止调用（只能不调用 `next()`，但那不符合正常包装合同，不应采用）。
- `ctx.tools.guard` 适合“策略监听器提前 allow 后，以最新配置再拒绝”的最终守卫；
  它不提供执行外包装、不负责计时。
- 上游现有接线见 `dsh-eta-guard/src/index.ts:75-82`：`tools/pre-execute`（prepend） +
  `ctx.tools.guard(...)`；现有行为保持为先查等待上限，再由 guard 按最新预算复核。

## 2. 执行期间向当前会话通知模型：Spike 结果

### 2.1 公开 API 与真实时序

来源：`@deepseek-ai/dsh-agent/src/runtime-types.ts:190-272`、
`@deepseek-ai/dsh-agent-loop/src/agent.ts`。

- `Agent` 暴露 `session`、`inbox`、`status`、`ctx` 以及：
  - `followup(message)`：排队到下一个 turn 并唤醒 driver；
  - `steer(message)`：排到 `next-step`，running driver 在下一个 step 边界消费，idle driver 才能开新 turn；
  - `inject(message)`：排到 `next-step`，**不唤醒**，running driver 在最近的下一个 step 边界领取。
- `inject` 的 JSDoc 明说：“Queue model-facing context for the next pre-step without waking the driver.
  A running driver claims it at the nearest later step boundary; idle drivers leave it pending …
  It may miss a request whose pre-step already claimed its batch.”（`runtime-types.ts:263-271`）
- `steer` 的 JSDoc：“a running driver consumes it at its next step boundary.”（`runtime-types.ts:254-261`）
- agent loop 的 `preStep()` 才调用 `this.inbox.claim(target, …)`（`agent.ts:286-312`）；
  `steer()`/`inject()` 走 `send()` 后若目标是运行中的 phase，`wakeDriver()` 只返回，不会中断当前运行
  （`agent.ts:168-187`, `232-254`）。
- 现在的工具批次由 `step()` 中 `await this.loopCtx.tools.execute({...})` 等待（`agent.ts:572-579`）。
  只有它返回后，`turn()` 才会进入下一次循环并调用 `preStep('next-step', ...)`（`agent.ts:332-384`）。

**结论：** 工具执行期间调用 `exec.agent.inject(...)` / `steer(...)` 在内存和 session
projection 里确实会产生一条待领取消息，但 agent loop 卡在 `await tools.execute`，
模型在命令仍在运行时不会收到新的消息/新的模型请求。消息最早在工具批次结束后的下一 step
才进入模型请求。对“提前完成零消息”的事后通知也无意义，因此不满足 v1 “到线检查提醒”的目标。

另一种看似可行的做法是让 `tools/execute` 包装器用 `Promise.race` 提前返回，但这违反
`events.ts:20-29` 的合同（包装器必须恢复 signal 并达到 quiescence），会留下仍在跑的内层调用
和悬空 promise，不能作为 v1 方案。

### 2.2 最小 API 示例（仅证明可用，不选作提醒路径）

Host TS 中需要先扩展消息来源联合类型（模式同 `dsh-tool-jobs/src/index.ts:27-31`）：

```ts
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { ContextFormed } from '@deepseek-ai/dsh-llm'

declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    'eta-guard': { kind: 'eta-guard' } & ContextFormed
  }
}

function queueEtaContext(exec: ToolDispatchExecution, text: string): void {
  exec.agent?.inject(createUserMessage({
    content: [{ type: 'text', text }],
    source: { kind: 'eta-guard', form: 'notice', summary: 'ETA check' },
  }))
}
```

调用本身合法且会入 durable inbox；但它只在工具返回后的下一 pre-step 被领取。
若把它安排在定时器里，只会变成“调用结束后才送达”的消息，不能检查仍在运行的命令。

### 2.3 实际观察（当前 0.3.0-rc.2 会话）

工作流要求核对 `pwsh` 原生超时的确切格式，因此在当前会话做了两条无害命令：

| 调用 | 观察到的模型可见结果 |
|---|---|
| `pwsh`：`Start-Sleep -Milliseconds 2000; Write-Output 'eta-probe-done'`，`timeoutMs: 800` | 约 0.8s 返回：`[still running after 800ms; moved to background job pwsh-d33ad1f16e50493c]` |
| 随后 `job_output(job_id, wait: true, timeout_ms: 5000)` | `eta-probe-done` 与 `[status: completed, exit code: 0]` |
| `pwsh`：`Start-Sleep -Milliseconds 300; Write-Output 'eta-bg-probe-done'`，`run_in_background: true` | 立即返回：`started background job pwsh-da48cddcee6240c5` |
| 随后 `job_output(job_id, wait: true, timeout_ms: 5000)` | `eta-bg-probe-done` 与 `[status: completed, exit code: 0]` |

两条探测进程均已收取结果并结束，没有遗留运行中的 job。结果证明 Path B 依赖的原生转后台路径
在当前宿主真实可用；模型随后可调用 `job_output`/`job_kill` 检查或处理该 job。

## 3. `pwsh` 的 `timeoutMs` 与 `run_in_background` 精确语义

来源：`@deepseek-ai/dsh-tool-pwsh/src/index.ts`、`src/render.ts`、
`@deepseek-ai/dsh-pwsh-local/src/index.ts`。

### 3.1 配置与限制

- `dsh-tool-pwsh` 有 `enableRunInBackground`（默认 `true`）与 `promoteOnTimeout`（默认 `true`）
  （`dsh-tool-pwsh/src/index.ts:56-78`）。只有 job registry 存在且 `promoteOnTimeout` 为真时，
  前台调用才挂在一个 job 上等待；等待过期且进程仍运行时走 promotion（`index.ts:580-589`, `waitOnJob` `353-427`）。
- `dsh-pwsh-local` 的默认前台超时 `timeoutMs = 120_000`，每次调用的上限
  `maxTimeoutMs = 600_000`（`dsh-pwsh-local/src/index.ts:126-134`）。
  `resolve()` 对 per-call `timeoutMs` 做 clamp（同文件 `163-190`）。宿主 profile 可覆盖这两个保守默认值；
  当前会话 800ms 的观察说明 per-call 覆盖被正常接受。
- `timeoutMs` 是模型可控参数，仅对前台调用有意义；`run_in_background: true` 时
  `resolve({ onExpiry: 'none' })`，没有 deadline（`dsh-tool-pwsh/src/index.ts:566-574`）。

### 3.2 三种 canonical 结果与模型文本

`dsh-tool-pwsh/src/index.ts:466-545` 的 output schema 是三分支联合；`render` 在 `536-543`：

| 情形 | canonical value 形状 | 模型看到的文本 |
|---|---|---|
| 前台正常/错误退出 | `{ kind:'foreground', cwd, exitCode, signal, timedOut, aborted, timeoutMs, stdout, stderr, sandbox?, stopped? }` | stdout/stderr、`[exit code: N]`、`[timed out after …ms]` 等（`renderPwshResult`, `render.ts:48-86`） |
| 前台等待到 `timeoutMs` 仍未结束 | `{ kind:'promoted', cwd, jobId, timeoutMs, output }` | 已有输出（如有）后接 `[still running after <timeoutMs>ms; moved to background job <jobId>]`（`renderPwshPromoted`, `render.ts:88-102`） |
| 一开始就指定 `run_in_background: true` | `{ kind:'background', jobId, cwd }` | `started background job <jobId>`（`index.ts:536-543`） |

Promotion 是**成功返回的工具结果**（不是 `isError`）；它不杀进程，而是把控制权交回模型，
模型下一步应调用 `job_output` 查看后续输出或 `job_kill`。`run_in_background` 则立即返回，
不等待、不套用超时。

## 4. Settings 持久化（bundle Config）在 0.3.0-rc.2 的工作方式

### 4.1 目标宿主源码事实

- `@deepseek-ai/dsh-settings/README.md:12` 写明：
  “Changes persist through the active profile’s Cordis patch, or through the Harness home patch
  when it overrides the config of an entry declared by a bundle or the profile patch.”
  同 README `33` 行：表单只暴露 active、唯一地址 entry 的 `.volatile()` 字段。
- `dsh-settings/src/index.ts:304-342` 的 `describe()` 遍历 `configEditor.configuration()` 的
  active entry 与 schema，只对 `volatileForm(schema)` 非空的 entry 生成 namespace，
  namespace 就是 `entry.options.id`；值是 `plainConfig(entry.fiber.effectiveConfig)` 的投影。
- `dsh-settings/src/index.ts:380-425` 的 `write()` 按 `entry.options.id === ns` 找 entry，
  校验字段是 volatile，然后调用 `configEditor.edit(entry, change)`。
- `dsh-config-editor/src/index.ts:64-72` 的 `entries()` 返回 root Include 内 id 唯一的 active entry；
  `81-106` 的 `configuration()` 准备各 entry 的 inherited/override 层；
  `117-129` 的 `target()` 在 entry 由 bundle/下层声明且 home patch 覆盖 config 时写 home patch，
  否则写当前 profile 的 `cordis.patch.yml`；`136-140` 的 `edit()` 负责持久化并让 Loader 重新应用。
- 客户端路径：`src/client/index.ts:29-44` 用 `ctx.configForms.get<LimitTimeoutSettings>(PLUGIN_ID)`
  并只在 `whileServed([PLUGIN_ID])` 时注册插件页卡片。`dsh-client-ui-settings/src/client/config-form.ts:129-147`
  的 `mutate()` 通过 `remote.settings.mutate(namespace, ops, revision)` 写 Host；
  `280-293` 的 namespace 就是 `entryId`。保存成功要等 Host 接受，草稿式 UI 由
  `SettingsFormModel`/`SettingsForm` 管理。

### 4.2 上游当前实现与结论

- 上游 `src/settings.ts:22-38` 用 `Volatile<...>` 字段和 `.volatile()` 声明全部已有字段；
  `src/index.ts:42-48` 的 `readSettings()` 每次判断时调用 `config.<field>.get()` 读当前生效值；
  Config 的 schema 声明的 range 与跨字段 `validateLimitTimeoutSettings` 参与写时校验。
- 上游 `PLUGIN_ID = 'dsh-limit-timeout'`（`src/shared.ts:7-8`）同时用于 bundle patch 行 id
  （`cordis.patch.yml:5-7`）、client `configForms` namespace、locale 注册。0.3.0-rc.2 的
  configEditor 会把这个 bundle 声明且唯一的 entry 纳入持久化。
- **所以 M1 可先沿用上游配置方式，不需要立即改用自定义 JSON。**
  但这仍是待实测结论：M1 必须验证（1）保存成功返回 ok，（2）重启/重载后值仍保留，
  （3）下一次工具调用读到新值，（4）非法值在保存时报错而不是静默回退。
  如果 0.3.0-rc.2 实际运行与源码结论不符（例如 entry id 不唯一或配置未进桌面 patch），
  再按工作流程改用 `$DSH_HOME/eta-guard/` 下的原子 JSON 存储。
- 注意 `dsh-plugin-dev` skill 对“bundle 插件没有可写入 entry”的泛化提醒，与 0.3.0-rc.2
  安装包的 settings/config-editor 源码及 README 不一致。本结论以**目标宿主安装包代码**为准，
  并把安装态重启验证列为 M1 的退出条件；不把 `settings.mutate` 当作任意键值存储。
- 包名/entry id 决定改用 `dsh-eta-guard` 后，M1 必须把 `PLUGIN_ID`、bundle patch id/name、
  `package.json#name`、client `configForms.get(id)`/`whileServed([id])`、locale namespace
  与测试预期一并改为新 id，否则配置卡片不会与 Host entry 对上。

## 5. 路线决定与后续实现边界

### 5.1 决定

**采用路线 B（降级）**：把 ETA 阈值 `T` 转成对普通前台 `pwsh`/`bash` 调用的
`timeoutMs` 约束，由 DSH 原生超时转后台把控制权交回模型。路径 A 的 inbox 注入仅能作为
工具结束后的下一步上下文，不能作为运行中告警，故不选。

### 5.2 对原计划的调整（M1/M3 实现时落实）

- `runtime-guard.ts` 的按 call-id 定时器、`watchdog-notify.ts` 的提醒投递在 v1 路线 B 下
  **不需要**；不要先写一套没用的定时器与注入通道。保留/改写为：
  - 在宿主侧的 pre-execute 策略中先让现有 `dsh-limit-timeout` 等待上限检查生效；
  - 对样本足够的普通前台 `pwsh`/`bash` 调用读当前配置与历史，得到 `T`；
  - 若 `T > 当前会话允许等待上限`：不做 ETA 约束，完全交给现有上限逻辑；
  - 若 `run_in_background: true`：不做 ETA 约束（v1 不覆盖长期后台任务）；
  - 否则要求调用显式带 `timeoutMs` 且等于 `T`（或明确采用“不超过 T”的放宽，见 §5.3）；
    未满足则拒绝，理由包含当前估算阈值、样本数、要求重试的 `timeoutMs` 与
    `run_in_background: true` 替代方案，不记录为成功样本；
  - 接受后模型会按原生机制在 `T` 到达且命令仍在跑时收到
    `[still running after Tms; moved to background job <jobId>]`，随后自行 `job_output`/`job_kill`。
- 样本采集仍需在 Host 侧完成：用 `tools/execute` wrapper 在 `await next()` 前后测真实耗时
  （不阻止调用、不提前返回），但**只**把 `pwsh`/`bash` 普通前台调用的实际成功完成计入样本：
  canonical `value.kind === 'foreground'`、非错误、`exitCode === 0`、未 `timedOut`/`aborted`/`stopped`；
  失败、取消、`kind === 'promoted'`（只是转后台，命令尚未完成）、`kind === 'background'`
  都不应算成功耗时样本。是否把 promoted 的 `timeoutMs` 记作下界另议，v1 先不记以免污染。
- 在进入 M1 前需确认：原生 promotion 文本不含 call-id/E/样本数，因此原验证矩阵中
  “提醒内容包含 call-id/E/样本数/T”的条目在路径 B 下改为
  “模型能看到原生 `still running after Tms; moved to background job <jobId>`，没有插件自定义提醒”。
  M3 的假计时器测试也相应改为“pre-execute 的放行/拒绝/边界”测试；真实时序留到 M4 核验。
- M1 配置字段与默认值清单保持工作流程 §3 草案（`enabled=true`、`factor=3`、`estimateStat=median`、
  `minSamples=3`、`tailFactor=1.5`、`minEstimateMs=5000`、`maxBudgetMs=1800000`、`sampleWindow=50`、
  `retentionDays=30`）；所有阈值/窗口/保留期均走 Host Config 字段，不硬编码。

### 5.3 待用户确认的点

1. 接受降级路径 B 及其后果：到线提示是 DSH 原生 promotion 文本（含 `T`/job id，不含 call-id/E/样本数），
   并且模型第一次漏传 `timeoutMs` 时会多一次拒绝→重试的工具往返。
2. `timeoutMs` 是严格要求 `=== T`，还是允许 `<= T`（更小值会由原生更早转后台，不会延迟交还控制权）？
   本文档默认按工作流程原意写“等于 T”；若用户同意放宽，M3 实现为“显式设置且 ≤ T”更少打扰模型。
3. 确认采用新包名/entry id `dsh-eta-guard`；M5 安装前会再单独确认，不会直接装进 `desktop`。

## 6. 只读取证文件与位置索引

以下均可在安装包中直接复核（行号以 0.3.0-rc.2 安装包为准）：

| 事实 | 文件与位置 |
|---|---|
| hook 声明与合同 | `@deepseek-ai/dsh-tools/src/events.ts:8-49`、`src/contracts.ts:481-525` |
| pre-execute → approval → guard → execute 顺序 | `@deepseek-ai/dsh-tools/src/pipeline.ts:305-348`, `421-450`, `471-523` |
| guard 注册/检查 | `@deepseek-ai/dsh-tools/src/index.ts:578-600` |
| Agent 的 send/followup/steer/inject | `@deepseek-ai/dsh-agent/src/runtime-types.ts:190-272`（尤其 `254-271`） |
| wakeDriver 运行中不争抢当前 phase | `@deepseek-ai/dsh-agent-loop/src/agent.ts:232-254` |
| 当前工具批次阻塞在 `await tools.execute` | `@deepseek-ai/dsh-agent-loop/src/agent.ts:568-579` |
| 下一 step 才领取 inbox | `@deepseek-ai/dsh-agent-loop/src/agent.ts:286-312`, `332-384` |
| createUserMessage 与消息来源类型 | `@deepseek-ai/dsh-llm/src/message.ts:128-189`, `241-278` |
| pwsh 参数与 output 联合/渲染 | `@deepseek-ai/dsh-tool-pwsh/src/index.ts:429-545` |
| pwsh execute 的三条路径 | `@deepseek-ai/dsh-tool-pwsh/src/index.ts:547-599` |
| 前台超时 promotion 与 job id | `@deepseek-ai/dsh-tool-pwsh/src/index.ts:353-427`、`src/render.ts:88-102` |
| pwsh-local 默认/上限超时 | `@deepseek-ai/dsh-pwsh-local/src/index.ts:126-134`, `163-190` |
| Config volatile / 实时读取 | `dsh-eta-guard/src/settings.ts:22-38`、`src/index.ts:42-48` |
| SettingsForms 的 entry/volatile/写入 | `@deepseek-ai/dsh-settings/src/index.ts:304-342`, `380-425` |
| config editor 的 entry 选择与写层 | `@deepseek-ai/dsh-config-editor/src/index.ts:64-72`, `117-129`, `136-140` |
| Client configForms 写路径 | `@deepseek-ai/dsh-client-ui-settings/src/client/config-form.ts:129-147`, `280-293`, `308-327` |
| 0.3.0-rc.2 关于 bundle entry 持久化的文字说明 | `@deepseek-ai/dsh-settings/README.md:12`, `33` |

## 7. 本次只读取证未做的事

- 没有把 `dsh-eta-guard` 或任何开发版安装进 `web`/`desktop` profile；M4 才使用一次性 scratch
  profile 做真实集成。
- 没有修改 `src/`、`lib/`（基线构建后已恢复上游产物）、`package.json` 或 settings UI。
- 没有调用 `settings.update/mutate` 来实际写配置（M0 只读）；持久化结论来自安装包源码/README，
  实际保存与重启保留留到 M1 验证。
