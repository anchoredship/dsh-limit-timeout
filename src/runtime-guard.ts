/**
 * ETA 守护的运行时逻辑（路径 B）。
 *
 * - `tools/pre-execute`: 在现有等待上限检查之后，对普通前台 bash/pwsh 调用按当前
 *   历史与设置计算阈值 T；样本足够且 T 不超过会话等待上限时，要求显式传入
 *   `timeoutMs ≤ T`（或改用 `run_in_background: true`），否则不启动调用。
 * - `tools/execute`: 仅在调用真正执行时测量耗时；只有非错误、前台、exitCode=0
 *   且未超时/未取消/未停止的调用才写入成功样本。路径 B 不需要定时器、中途注入
 *   或自定义提醒。
 *
 * 本模块不依赖文件写入：历史通过 deps.history 注入，测试可替换为假实现。
 * @module dsh-eta-guard/runtime-guard
 */

import { isAbsolute, resolve } from 'node:path'
import type {
  PreToolDecision,
  ToolDispatchExecution,
  ToolExecution,
  ToolExecutionResult,
} from '@deepseek-ai/dsh-tools'
import { computeThreshold } from './estimator.ts'
import type { FingerprintInput, RecordSuccessInput, RecordSuccessResult } from './history.ts'
import { evaluateWaitGuard } from './limits.ts'
import type { WaitGuardDeps } from './intercept.ts'
import type { SessionWaitLimits } from './session-limits.ts'
import type { LimitTimeoutSettings } from './shared.ts'

/** 受 ETA 守护约束的 shell 工具名. */
export type ShellToolName = 'bash' | 'pwsh'

const SHELL_TOOLS = new Set<string>(['bash', 'pwsh'])

/** 从 bash/pwsh 参数里解析出的调用信息（未解析 workdir 前）. */
export interface ShellCall {
  toolName: ShellToolName
  /** 原生命令文本; 只在内存中用于指纹, 不进入 URL/日志/持久化. */
  command: string
  /** `run_in_background: true` 时跳过 ETA 约束与采集. */
  background: boolean
  /** 模型显式声明的 timeoutMs; 缺失/非法时为 undefined. */
  timeoutMs: number | undefined
  /** 模型的 workdir 参数原文; 缺失时为 undefined. */
  requestedWorkdir: string | undefined
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  return value as Record<string, unknown>
}

/**
 * 读取 ETA 关心的 shell 调用信息. 非 bash/pwsh、缺少非空 command 或参数不是对象时返回 undefined.
 * @param toolName - 工具名.
 * @param args - 工具调用的已解析参数.
 * @returns 调用信息或 undefined.
 */
export function readShellCall(toolName: string, args: unknown): ShellCall | undefined {
  if (!SHELL_TOOLS.has(toolName)) return undefined
  const record = asRecord(args)
  if (record === undefined) return undefined
  if (typeof record.command !== 'string' || record.command.trim().length === 0) return undefined
  const rawTimeout = record.timeoutMs
  const rawWorkdir = record.workdir
  return {
    toolName: toolName as ShellToolName,
    command: record.command,
    background: record.run_in_background === true,
    timeoutMs: typeof rawTimeout === 'number' ? rawTimeout : undefined,
    requestedWorkdir: typeof rawWorkdir === 'string' ? rawWorkdir : undefined,
  }
}

/**
 * 解析本次调用实际会使用的 workdir. 与 bash/pwsh 的参数语义一致:
 * 相对 workdir 基于 session 当前目录解析; 缺省使用 session 目录; 无法确定时返回 undefined.
 * @param call - 已解析的调用.
 * @param sessionCwd - 调用方读取的 session 当前目录（无文件 I/O）.
 * @returns 绝对或已规范化的 workdir; 未知时 undefined（此调用跳过 ETA 指纹）.
 */
export function resolveCallWorkdir(call: ShellCall, sessionCwd: string | undefined): string | undefined {
  const requested = call.requestedWorkdir
  if (requested !== undefined && requested.length > 0) {
    if (isAbsolute(requested)) return requested
    if (sessionCwd === undefined || sessionCwd.length === 0) return undefined
    return resolve(sessionCwd, requested)
  }
  return sessionCwd !== undefined && sessionCwd.length > 0 ? sessionCwd : undefined
}

/** ETA 判定输入. */
export interface EtaGuardInput {
  settings: LimitTimeoutSettings
  /** 是否是普通前台 bash/pwsh 调用且已解析 workdir（否则不应用 ETA 约束）. */
  eligible: boolean
  /** 工具名, 用于拒绝理由. */
  toolName: string
  /** 模型显式传入的 timeoutMs; 缺失/非法时为 undefined. */
  timeoutMs: number | undefined
  /** 当前指纹的耗时样本（毫秒）. */
  samples: readonly number[]
  /** 当前会话允许的最长等待（默认值/硬上限/批准提升后的生效值）. */
  sessionLimitMs: number
}

/** ETA 运行时判定. */
export type EtaGuardDecision =
  | {
    kind: 'allow'
    reason:
      | 'disabled'
      | 'not-applicable'
      | 'learning'
      | 'threshold-over-limit'
      | 'threshold-nonpositive'
      | 'timeout-within-threshold'
    requiredSamples?: number
    sampleCount?: number
    thresholdMs?: number
    estimateMs?: number
    p95Ms?: number
  }
  | {
    kind: 'deny'
    reason: string
    /** 估算阈值 T（毫秒整数）. */
    thresholdMs: number
    sampleCount: number
    estimateMs: number
    p95Ms: number
  }

/** 生成模型可见的 ETA 拒绝理由（不包含命令原文/workdir/输出）. */
function etaDenyReason(
  input: EtaGuardInput,
  threshold: { thresholdMs: number; sampleCount: number; estimateMs: number; p95Ms: number },
): string {
  const requested = input.timeoutMs
  const requestedText = typeof requested === 'number' && Number.isFinite(requested) && requested > 0
    ? `The requested \`timeoutMs\` (${String(requested)} ms) is above T. `
    : 'No valid `timeoutMs` was given. '
  return `ETA guard: this foreground \`${input.toolName}\` call has ${threshold.sampleCount} successful samples; `
    + `E = ${threshold.estimateMs} ms (${input.settings.estimateStat}), p95 = ${threshold.p95Ms} ms, `
    + `and estimated threshold T = ${threshold.thresholdMs} ms. ${requestedText}`
    + `Retry with an explicit \`timeoutMs\` at or below ${threshold.thresholdMs} ms `
    + `(for example \`timeoutMs: ${threshold.thresholdMs}\`), or run it with \`run_in_background: true\`. `
    + 'The call was not started, and no sample was recorded.'
}

/**
 * 纯 ETA 判定: 根据当前设置、样本、会话上限与模型 timeoutMs 决定是否要求调整.
 *
 * 跳过规则:
 * - `enabled=false` 或 `eligible=false`: 不施加 ETA 约束;
 * - 样本少于 minSamples: 学习中, 放行;
 * - `T > sessionLimitMs`: 不施加 ETA 约束, 由现有等待上限流程处理;
 * - `T <= 0`: 无法用正 timeoutMs 满足, 不施加约束.
 * 否则必须带有限正数 `timeoutMs ≤ T`; 用户已确认允许小于 T.
 * @param input - 设置、调用信息与样本.
 * @returns 允许（附原因）或带理由的拒绝.
 */
export function evaluateEtaGuard(input: EtaGuardInput): EtaGuardDecision {
  if (!input.settings.enabled) return { kind: 'allow', reason: 'disabled' }
  if (!input.eligible) return { kind: 'allow', reason: 'not-applicable' }

  const threshold = computeThreshold(input.samples, input.settings)
  if (threshold.status === 'learning') {
    return {
      kind: 'allow',
      reason: 'learning',
      sampleCount: threshold.sampleCount,
      requiredSamples: threshold.requiredSamples,
    }
  }
  const base = {
    thresholdMs: threshold.thresholdMs,
    sampleCount: threshold.sampleCount,
    estimateMs: threshold.estimateMs,
    p95Ms: threshold.p95Ms,
  }
  if (threshold.thresholdMs > input.sessionLimitMs) {
    return { kind: 'allow', reason: 'threshold-over-limit', ...base }
  }
  if (threshold.thresholdMs <= 0) {
    return { kind: 'allow', reason: 'threshold-nonpositive', ...base }
  }
  const timeoutMs = input.timeoutMs
  if (typeof timeoutMs === 'number' && Number.isFinite(timeoutMs) && timeoutMs > 0
    && timeoutMs <= threshold.thresholdMs) {
    return { kind: 'allow', reason: 'timeout-within-threshold', ...base }
  }
  return { kind: 'deny', reason: etaDenyReason(input, threshold), ...base }
}

/**
 * 若工具结果是成功的前台 shell 结果, 返回权威的 cwd; 否则 undefined.
 * 仅 `kind:'foreground'`、非错误、`exitCode:0`、`timedOut:false`、`aborted:false`
 * 且没有 `stopped` 的结果才计入成功样本. promoted/background 不记样本.
 * @param result - tools/execute 的最终结果.
 * @returns 成功时实际 cwd, 否则 undefined.
 */
export function successfulForegroundCwd(result: ToolExecutionResult): string | undefined {
  if (result.isError) return undefined
  const value = asRecord(result.value)
  if (value === undefined) return undefined
  if (value.kind !== 'foreground') return undefined
  if (value.exitCode !== 0) return undefined
  if (value.timedOut !== false || value.aborted !== false) return undefined
  if (value.stopped !== undefined) return undefined
  return typeof value.cwd === 'string' && value.cwd.length > 0 ? value.cwd : undefined
}

/** 运行时需要的账本能力（真实 HistoryStore 或测试替身）. */
export interface EtaHistory {
  lookupDurations(input: FingerprintInput): Promise<number[]>
  recordSuccess(input: RecordSuccessInput): Promise<RecordSuccessResult>
}

/** ETA 运行时依赖. */
export interface EtaRuntimeDeps {
  /** 每次读取实时配置. */
  settings: () => LimitTimeoutSettings
  /** 历史账本（读样本与写成功耗时）. */
  history: EtaHistory
  /** 会话级等待上限提升记录. */
  sessionLimits: SessionWaitLimits
  /** 现有等待上限逻辑的依赖, 用来在 ETA 判定前确认现有策略不会先拒绝. */
  waitPolicy: WaitGuardDeps
  /** 从调用中读取 session 当前目录（无 I/O）; 缺失时返回 undefined. */
  sessionCwd: (exec: ToolExecution) => string | undefined
  /** 单调/普通毫秒时钟; 默认 Date.now. */
  now?: () => number
  /** 审计日志; 不接收命令原文. */
  log: (message: string) => void
}

/** 两个运行时监听器. */
export interface EtaRuntime {
  /** tools/pre-execute waterfall 监听器. */
  beforeExecute: (exec: ToolExecution, next: () => Promise<PreToolDecision>) => Promise<PreToolDecision>
  /** tools/execute waterfall 包装器. */
  aroundExecute: (exec: ToolDispatchExecution, next: () => Promise<ToolExecutionResult>) => Promise<ToolExecutionResult>
}

/**
 * 创建 ETA 运行时监听器。
 * 不保留定时器或按 call-id 的全局状态；每次调用用局部闭包计时，因此并发调用互不串扰，
 * 也不需要在卸载时清理. 配置/账本错误只记录并放行, 不阻塞工具执行.
 * @param deps - 设置、历史、会话上限与日志.
 * @returns pre-execute 与 execute 监听器.
 */
export function createEtaRuntime(deps: EtaRuntimeDeps): EtaRuntime {
  const now = deps.now ?? (() => Date.now())

  /** 现有等待上限是否本来就会拒绝此调用（不重复记录它的审计日志）. */
  const existingWaitWouldDeny = (exec: ToolExecution): boolean => {
    const settings = deps.waitPolicy.settings()
    const limitMs = deps.sessionLimits.limitOf(exec.agent?.session, settings.defaultLimitMs, settings.hardLimitMs)
    return evaluateWaitGuard({
      toolName: exec.name,
      args: exec.arguments,
      limitMs,
      hardLimitMs: settings.hardLimitMs,
      allowEscalation: settings.allowEscalation,
      requireExplicitJobWaitMs: settings.requireExplicitJobWaitMs,
    }).kind === 'deny'
  }

  const beforeExecute: EtaRuntime['beforeExecute'] = async (exec, next) => {
    // 现有等待上限策略优先: 若它会拒绝, 交给它生成原有理由, 不在 ETA 侧重复记日志.
    if (existingWaitWouldDeny(exec)) return next()
    const settings = deps.settings()
    if (!settings.enabled) return next()
    const call = readShellCall(exec.name, exec.arguments)
    if (call === undefined || call.background) return next()

    let workdir: string | undefined
    try {
      workdir = resolveCallWorkdir(call, deps.sessionCwd(exec))
    } catch {
      return next()
    }
    if (workdir === undefined) return next()

    let decision: EtaGuardDecision
    try {
      const samples = await deps.history.lookupDurations({
        toolName: call.toolName,
        command: call.command,
        workdir,
      })
      const sessionLimitMs = deps.sessionLimits.limitOf(
        exec.agent?.session,
        settings.defaultLimitMs,
        settings.hardLimitMs,
      )
      decision = evaluateEtaGuard({
        settings,
        eligible: true,
        toolName: call.toolName,
        timeoutMs: call.timeoutMs,
        samples,
        sessionLimitMs,
      })
    } catch (error) {
      deps.log(`eta guard skipped for ${call.toolName} (call ${exec.callId}): ${error instanceof Error ? error.message : String(error)}`)
      return next()
    }
    if (decision.kind === 'deny') {
      deps.log(
        `eta denied ${call.toolName} (call ${exec.callId}): T=${decision.thresholdMs}ms, `
        + `samples=${decision.sampleCount}, E=${decision.estimateMs}ms`,
      )
      return { kind: 'deny', reason: decision.reason }
    }
    return next()
  }

  const aroundExecute: EtaRuntime['aroundExecute'] = async (exec, next) => {
    const call = readShellCall(exec.name, exec.arguments)
    if (call === undefined || call.background) return next()
    let settings: LimitTimeoutSettings
    try {
      settings = deps.settings()
    } catch (error) {
      deps.log(`eta sampling skipped for ${call.toolName} (call ${exec.callId}): ${error instanceof Error ? error.message : String(error)}`)
      return next()
    }
    if (!settings.enabled) return next()

    const startedAt = now()
    const result = await next()
    try {
      if (!deps.settings().enabled) return result
      const workdir = successfulForegroundCwd(result)
      if (workdir === undefined) return result
      const elapsed = Math.max(0, now() - startedAt)
      const recorded = await deps.history.recordSuccess({
        toolName: call.toolName,
        command: call.command,
        workdir,
        durationMs: elapsed,
      })
      if (!recorded.recorded) {
        deps.log(`eta sample not recorded for ${call.toolName} (call ${exec.callId}): ${recorded.reason ?? 'unknown'}`)
      }
    } catch (error) {
      deps.log(`eta sample error for ${call.toolName} (call ${exec.callId}): ${error instanceof Error ? error.message : String(error)}`)
    }
    return result
  }

  return { beforeExecute, aroundExecute }
}
