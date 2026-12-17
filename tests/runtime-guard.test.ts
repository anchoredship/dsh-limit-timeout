import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type {
  PreToolDecision,
  ToolDispatchExecution,
  ToolExecution,
  ToolExecutionResult,
} from '@deepseek-ai/dsh-tools'
import { HistoryStore } from '../src/history.ts'
import {
  createEtaRuntime,
  evaluateEtaGuard,
  readShellCall,
  resolveCallWorkdir,
  successfulForegroundCwd,
  type EtaHistory,
  type EtaRuntimeDeps,
} from '../src/runtime-guard.ts'
import { SessionWaitLimits } from '../src/session-limits.ts'
import {
  DEFAULT_SETTINGS,
  type LimitTimeoutSettings,
} from '../src/shared.ts'
import type {
  FingerprintInput,
  RecordSuccessInput,
  RecordSuccessResult,
} from '../src/history.ts'

const BASE_SETTINGS: LimitTimeoutSettings = {
  ...DEFAULT_SETTINGS,
  defaultLimitMs: 60_000,
  hardLimitMs: 90_000,
  factor: 1,
  tailFactor: 0,
  minSamples: 3,
  minEstimateMs: 0,
  maxBudgetMs: 60_000,
  enabled: true,
}

const SESSION_CWD = 'D:\\Projects\\App'

function settings(overrides: Partial<LimitTimeoutSettings> = {}): LimitTimeoutSettings {
  return { ...BASE_SETTINGS, ...overrides }
}

function foregroundValue(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    kind: 'foreground',
    cwd: SESSION_CWD,
    exitCode: 0,
    timedOut: false,
    aborted: false,
    timeoutMs: 1_000,
    signal: null,
    stdout: { text: '', truncated: false },
    stderr: { text: '', truncated: false },
    ...overrides,
  }
}

function resultOf(value: unknown, isError = false): ToolExecutionResult {
  return (isError
    ? { isError: true, error: { message: 'boom' }, content: [] }
    : { isError: false, value, content: [] }) as unknown as ToolExecutionResult
}

function successResult(cwd: string = SESSION_CWD): ToolExecutionResult {
  return resultOf(foregroundValue({ cwd }))
}

function shellExec(
  args: Record<string, unknown> = {},
  options: { name?: string; callId?: string; sessionId?: string } = {},
): ToolExecution {
  return {
    callId: options.callId ?? 'call-1',
    name: options.name ?? 'bash',
    arguments: {
      command: 'pnpm build',
      description: 'Build the project',
      ...args,
    },
    agent: { session: { id: options.sessionId ?? 'session-1' } },
    signal: new AbortController().signal,
  } as unknown as ToolExecution
}

interface FixtureOptions {
  /** undefined 使用默认目录; null 表示无法读取 session cwd. */
  sessionCwd?: string | null
  lookupDurations?: number[]
}

/** 创建带假历史、假时钟与真实 SessionWaitLimits 的 ETA 运行时. */
function createFixture(initial: Partial<LimitTimeoutSettings> = {}, options: FixtureOptions = {}) {
  const currentSettings: LimitTimeoutSettings = settings(initial)
  const sessionLimits = new SessionWaitLimits()
  const logs: string[] = []
  const lookups: FingerprintInput[] = []
  const records: RecordSuccessInput[] = []
  const clock = { value: 0 }
  let lookupDurations = options.lookupDurations ?? []
  let lookupError: Error | undefined
  let recordResult: RecordSuccessResult = { recorded: true, fingerprint: `bash:${'a'.repeat(64)}` }
  let recordError: Error | undefined
  const sessionCwdValue = options.sessionCwd === undefined ? SESSION_CWD : options.sessionCwd

  const history: EtaHistory = {
    async lookupDurations(input) {
      lookups.push(input)
      if (lookupError) throw lookupError
      return [...lookupDurations]
    },
    async recordSuccess(input) {
      records.push(input)
      if (recordError) throw recordError
      return recordResult
    },
  }
  const deps: EtaRuntimeDeps = {
    settings: () => currentSettings,
    history,
    sessionLimits,
    waitPolicy: {
      settings: () => currentSettings,
      sessionLimits,
      log: message => { logs.push(message) },
    },
    sessionCwd: () => sessionCwdValue ?? undefined,
    now: () => clock.value,
    log: message => { logs.push(message) },
  }
  const runtime = createEtaRuntime(deps)

  return {
    runtime,
    currentSettings,
    sessionLimits,
    logs,
    lookups,
    records,
    clock,
    setLookupDurations(value: number[]) { lookupDurations = value },
    setLookupError(value: Error | undefined) { lookupError = value },
    setRecordResult(value: RecordSuccessResult) { recordResult = value },
    setRecordError(value: Error | undefined) { recordError = value },
  }
}

describe('readShellCall / resolveCallWorkdir', () => {
  it('只接受带非空 command 的 bash/pwsh 参数对象', () => {
    expect(readShellCall('bash', { command: 'echo hi' })).toEqual({
      toolName: 'bash',
      command: 'echo hi',
      background: false,
      timeoutMs: undefined,
      requestedWorkdir: undefined,
    })
    expect(readShellCall('pwsh', { command: 'Get-ChildItem', timeoutMs: 5_000, workdir: 'sub', run_in_background: true }))
      .toEqual({
        toolName: 'pwsh',
        command: 'Get-ChildItem',
        background: true,
        timeoutMs: 5_000,
        requestedWorkdir: 'sub',
      })
    expect(readShellCall('job_output', { command: 'ignored' })).toBeUndefined()
    expect(readShellCall('bash', null)).toBeUndefined()
    expect(readShellCall('bash', [])).toBeUndefined()
    expect(readShellCall('bash', { command: '' })).toBeUndefined()
    expect(readShellCall('bash', { command: '   ' })).toBeUndefined()
    expect(readShellCall('bash', { command: 'echo hi', timeoutMs: '5000' })?.timeoutMs).toBeUndefined()
  })

  it('workdir 解析遵循缺省/绝对/相对规则, 无法确定时返回 undefined', () => {
    expect(resolveCallWorkdir({
      toolName: 'bash', command: 'x', background: false, timeoutMs: undefined, requestedWorkdir: undefined,
    }, SESSION_CWD)).toBe(SESSION_CWD)
    expect(resolveCallWorkdir({
      toolName: 'bash', command: 'x', background: false, timeoutMs: undefined, requestedWorkdir: 'D:\\Other\\Dir',
    }, SESSION_CWD)).toBe('D:\\Other\\Dir')
    expect(resolveCallWorkdir({
      toolName: 'bash', command: 'x', background: false, timeoutMs: undefined, requestedWorkdir: 'sub',
    }, SESSION_CWD)).toBe(resolve(SESSION_CWD, 'sub'))
    expect(resolveCallWorkdir({
      toolName: 'bash', command: 'x', background: false, timeoutMs: undefined, requestedWorkdir: 'sub',
    }, undefined)).toBeUndefined()
    expect(resolveCallWorkdir({
      toolName: 'bash', command: 'x', background: false, timeoutMs: undefined, requestedWorkdir: undefined,
    }, undefined)).toBeUndefined()
  })
})

describe('successfulForegroundCwd', () => {
  it('仅非错误、前台、exitCode=0、未超时/取消/停止时返回 cwd', () => {
    expect(successfulForegroundCwd(successResult())).toBe(SESSION_CWD)
    expect(successfulForegroundCwd(resultOf(foregroundValue({ cwd: 'D:\\Other' })))).toBe('D:\\Other')
  })

  it.each([
    ['exitCode=1', foregroundValue({ exitCode: 1 })],
    ['exitCode=null', foregroundValue({ exitCode: null })],
    ['timedOut', foregroundValue({ timedOut: true })],
    ['aborted', foregroundValue({ aborted: true })],
    ['stopped', foregroundValue({ stopped: 'user' })],
    ['promoted', { kind: 'promoted', cwd: SESSION_CWD, jobId: 'job-1', timeoutMs: 1_000, output: '' }],
    ['background', { kind: 'background', cwd: SESSION_CWD, jobId: 'job-1' }],
    ['缺少 cwd', foregroundValue({ cwd: undefined })],
    ['非对象值', 'done'],
  ])('不是成功前台时返回 undefined: %s', (_label, value) => {
    expect(successfulForegroundCwd(resultOf(value))).toBeUndefined()
  })

  it('工具错误结果不计入', () => {
    expect(successfulForegroundCwd(resultOf(foregroundValue(), true))).toBeUndefined()
  })
})

describe('evaluateEtaGuard 纯判定', () => {
  const readySamples = [1_000, 1_000, 1_000]

  it('禁用或非候选调用直接放行', () => {
    expect(evaluateEtaGuard({
      settings: settings({ enabled: false }),
      eligible: true,
      toolName: 'bash',
      timeoutMs: undefined,
      samples: readySamples,
      sessionLimitMs: 60_000,
    })).toEqual({ kind: 'allow', reason: 'disabled' })
    expect(evaluateEtaGuard({
      settings: settings(),
      eligible: false,
      toolName: 'bash',
      timeoutMs: undefined,
      samples: readySamples,
      sessionLimitMs: 60_000,
    })).toEqual({ kind: 'allow', reason: 'not-applicable' })
  })

  it('0/1/2 个样本是学习中, 不施加约束', () => {
    for (const [samples, count] of [[[], 0], [[1_000], 1], [[1_000, 2_000], 2]] as const) {
      const outcome = evaluateEtaGuard({
        settings: settings({ minSamples: 3 }),
        eligible: true,
        toolName: 'bash',
        timeoutMs: undefined,
        samples,
        sessionLimitMs: 60_000,
      })
      expect(outcome).toEqual({ kind: 'allow', reason: 'learning', sampleCount: count, requiredSamples: 3 })
      expect(outcome).not.toHaveProperty('thresholdMs')
    }
  })

  it('T 超过会话等待上限时不做 ETA 约束', () => {
    const outcome = evaluateEtaGuard({
      settings: settings({ defaultLimitMs: 1_000, hardLimitMs: 1_000, factor: 1, minSamples: 3 }),
      eligible: true,
      toolName: 'pwsh',
      timeoutMs: undefined,
      samples: [2_000, 2_000, 2_000],
      sessionLimitMs: 1_000,
    })
    expect(outcome).toMatchObject({ kind: 'allow', reason: 'threshold-over-limit', thresholdMs: 2_000 })
  })

  it('T <= 0 时无法用正 timeoutMs 满足, 不阻塞调用', () => {
    const outcome = evaluateEtaGuard({
      settings: settings({ factor: 1, tailFactor: 0, minEstimateMs: 0, maxBudgetMs: 60_000 }),
      eligible: true,
      toolName: 'bash',
      timeoutMs: undefined,
      samples: [0, 0, 0],
      sessionLimitMs: 60_000,
    })
    expect(outcome).toMatchObject({ kind: 'allow', reason: 'threshold-nonpositive', thresholdMs: 0 })
  })

  it('样本足够时必须显式给 timeoutMs, 且 <=T 即允许 (等于或更小)', () => {
    const base = {
      settings: settings(),
      eligible: true,
      toolName: 'bash',
      samples: readySamples,
      sessionLimitMs: 60_000,
    }
    expect(evaluateEtaGuard({ ...base, timeoutMs: 1_000 })).toMatchObject({
      kind: 'allow', reason: 'timeout-within-threshold', thresholdMs: 1_000, sampleCount: 3,
    })
    expect(evaluateEtaGuard({ ...base, timeoutMs: 400 })).toMatchObject({
      kind: 'allow', reason: 'timeout-within-threshold',
    })

    const missing = evaluateEtaGuard({ ...base, timeoutMs: undefined })
    expect(missing.kind).toBe('deny')
    if (missing.kind !== 'deny') throw new Error('expected deny')
    expect(missing).toMatchObject({ thresholdMs: 1_000, sampleCount: 3, estimateMs: 1_000, p95Ms: 1_000 })
    expect(missing.reason).toContain('`bash`')
    expect(missing.reason).toContain('3 successful samples')
    expect(missing.reason).toContain('T = 1000 ms')
    expect(missing.reason).toContain('`timeoutMs`')
    expect(missing.reason).toContain('`run_in_background: true`')
    expect(missing.reason).toContain('was not started')

    for (const invalid of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(evaluateEtaGuard({ ...base, timeoutMs: invalid }).kind).toBe('deny')
    }
    expect(evaluateEtaGuard({ ...base, timeoutMs: 1_001 }).kind).toBe('deny')
    const over = evaluateEtaGuard({ ...base, timeoutMs: 1_001 })
    if (over.kind !== 'deny') throw new Error('expected deny')
    expect(over.reason).toContain('requested `timeoutMs` (1001 ms) is above T')
  })

  it('estimateStat / factor / tailFactor 改变后下一次判定按新阈值生效', () => {
    const samples = [1_000, 2_000, 3_000, 4_000, 20_000]
    const base = {
      eligible: true,
      toolName: 'bash',
      samples,
      sessionLimitMs: 60_000,
      timeoutMs: 10_000,
    }
    const factorOff = evaluateEtaGuard({
      ...base,
      settings: settings({ factor: 1, tailFactor: 0, estimateStat: 'median' }),
    })
    expect(factorOff).toMatchObject({ thresholdMs: 3_000 })
    expect(factorOff.kind).toBe('deny')

    const tailOn = evaluateEtaGuard({
      ...base,
      settings: settings({ factor: 1, tailFactor: 1.5, estimateStat: 'median' }),
    })
    expect(tailOn).toMatchObject({ kind: 'allow', thresholdMs: 30_000 })

    const p95 = evaluateEtaGuard({
      ...base,
      settings: settings({ factor: 1, tailFactor: 0, estimateStat: 'p95' }),
    })
    // p95=20000 > sessionLimit 60000? 不, 60000 上限: T=20000, timeout 10000 仍允许.
    expect(p95).toMatchObject({ kind: 'allow', thresholdMs: 20_000 })
  })
})

describe('createEtaRuntime pre-execute 监听器', () => {
  const allowNext = async (): Promise<PreToolDecision> => ({ kind: 'allow' })

  it('学习中放行, 并用 toolName/command/workdir 查询历史', async () => {
    const fixture = createFixture({}, { lookupDurations: [1_000, 2_000] })
    let nextCalls = 0
    const exec = shellExec({ workdir: 'sub' }, { name: 'pwsh', callId: 'call-learn' })
    const decision = await fixture.runtime.beforeExecute(exec, async () => {
      nextCalls += 1
      return { kind: 'allow' }
    })
    expect(decision).toEqual({ kind: 'allow' })
    expect(nextCalls).toBe(1)
    expect(fixture.lookups).toEqual([{
      toolName: 'pwsh',
      command: 'pnpm build',
      workdir: resolve(SESSION_CWD, 'sub'),
    }])
  })

  it('样本足够且缺少/超出 timeoutMs 时拒绝; 同阈值内显式值放行', async () => {
    const fixture = createFixture({}, { lookupDurations: [1_000, 1_000, 1_000] })
    let nextCalls = 0
    const next = async (): Promise<PreToolDecision> => {
      nextCalls += 1
      return { kind: 'allow' }
    }

    const denied = await fixture.runtime.beforeExecute(
      shellExec({}, { callId: 'call-denied', name: 'bash' }),
      next,
    )
    expect(denied.kind).toBe('deny')
    if (denied.kind !== 'deny') throw new Error('expected deny')
    expect(denied.reason).toContain('T = 1000 ms')
    expect(denied.reason).toContain('3 successful samples')
    expect(denied.reason).toContain('run_in_background: true')
    expect(nextCalls).toBe(0)
    expect(fixture.logs.join(' ')).toContain('call-denied')
    expect(fixture.logs.join(' ')).not.toContain('pnpm build')

    const tooHigh = await fixture.runtime.beforeExecute(
      shellExec({ timeoutMs: 1_001 }, { callId: 'call-too-high' }),
      next,
    )
    expect(tooHigh.kind).toBe('deny')
    expect(nextCalls).toBe(0)

    for (const timeoutMs of [1_000, 400]) {
      const allowed = await fixture.runtime.beforeExecute(
        shellExec({ timeoutMs }, { callId: `call-allowed-${String(timeoutMs)}` }),
        next,
      )
      expect(allowed).toEqual({ kind: 'allow' })
    }
    expect(nextCalls).toBe(2)
  })

  it('现有等待上限本来会拒绝时不抢先给 ETA 理由', async () => {
    const fixture = createFixture({}, { lookupDurations: [1_000, 1_000, 1_000] })
    let nextCalls = 0
    const exec = shellExec({ timeoutMs: 70_000 }, { callId: 'call-wait-limit' })
    const existingDeny: PreToolDecision = { kind: 'deny', reason: 'existing wait limit denial' }
    const outcome = await fixture.runtime.beforeExecute(exec, async () => {
      nextCalls += 1
      return existingDeny
    })
    expect(outcome).toEqual(existingDeny)
    expect(nextCalls).toBe(1)
    // 没有把 ETA 的审计拒绝日志写入; 由现有等待上限监听器负责记录.
    expect(fixture.logs.filter(message => message.includes('eta denied'))).toEqual([])
  })

  it('enabled=false / 后台调用 / 无法确定 workdir / 非 bash/pwsh 都不查历史', async () => {
    const disabled = createFixture({ enabled: false }, { lookupDurations: [1, 1, 1] })
    expect(await disabled.runtime.beforeExecute(shellExec(), allowNext)).toEqual({ kind: 'allow' })
    expect(disabled.lookups).toHaveLength(0)

    const background = createFixture({}, { lookupDurations: [1, 1, 1] })
    expect(await background.runtime.beforeExecute(
      shellExec({ run_in_background: true }),
      allowNext,
    )).toEqual({ kind: 'allow' })
    expect(background.lookups).toHaveLength(0)

    const noCwd = createFixture({}, { lookupDurations: [1, 1, 1], sessionCwd: null })
    expect(await noCwd.runtime.beforeExecute(shellExec(), allowNext)).toEqual({ kind: 'allow' })
    expect(noCwd.lookups).toHaveLength(0)

    const otherTool = createFixture({}, { lookupDurations: [1, 1, 1] })
    expect(await otherTool.runtime.beforeExecute(
      shellExec({}, { name: 'job_output' }),
      allowNext,
    )).toEqual({ kind: 'allow' })
    expect(otherTool.lookups).toHaveLength(0)
  })

  it('历史查询失败时记录并放行, 不阻塞工具执行', async () => {
    const fixture = createFixture({}, { lookupDurations: [1, 1, 1] })
    fixture.setLookupError(new Error('history read exploded'))
    const outcome = await fixture.runtime.beforeExecute(shellExec(), allowNext)
    expect(outcome).toEqual({ kind: 'allow' })
    expect(fixture.logs.some(message => message.includes('eta guard skipped'))).toBe(true)
    expect(fixture.logs.join(' ')).not.toContain('pnpm build')
  })

  it('T 超过会话上限时跳过, 不要求 timeoutMs', async () => {
    const fixture = createFixture(
      { defaultLimitMs: 1_000, hardLimitMs: 1_000, factor: 1, minSamples: 3 },
      { lookupDurations: [2_000, 2_000, 2_000] },
    )
    const outcome = await fixture.runtime.beforeExecute(shellExec(), allowNext)
    expect(outcome).toEqual({ kind: 'allow' })
  })
})

describe('createEtaRuntime tools/execute 包装器', () => {
  it('成功前台调用记录真实耗时、结果 cwd 与命令指纹输入, 并返回原结果', async () => {
    const fixture = createFixture()
    fixture.clock.value = 100
    const exec = shellExec({ command: 'pnpm build', workdir: 'ignored-by-record' })
    const result = successResult('D:\\Projects\\ActualCwd')
    const wrapped = fixture.runtime.aroundExecute(
      exec as unknown as ToolDispatchExecution,
      async () => {
        fixture.clock.value = 1_123
        return result
      },
    )
    await expect(wrapped).resolves.toBe(result)
    expect(fixture.records).toEqual([{
      toolName: 'bash',
      command: 'pnpm build',
      workdir: 'D:\\Projects\\ActualCwd',
      durationMs: 1_023,
    }])
  })

  it.each([
    ['错误结果', resultOf(foregroundValue(), true)],
    ['exitCode=1', resultOf(foregroundValue({ exitCode: 1 }))],
    ['timedOut', resultOf(foregroundValue({ timedOut: true }))],
    ['aborted', resultOf(foregroundValue({ aborted: true }))],
    ['stopped', resultOf(foregroundValue({ stopped: 'user' }))],
    ['promoted', resultOf({ kind: 'promoted', cwd: SESSION_CWD, jobId: 'j', timeoutMs: 1, output: '' })],
    ['background 结果', resultOf({ kind: 'background', cwd: SESSION_CWD, jobId: 'j' })],
  ])('失败/取消/转后台/后台结果不写样本: %s', async (_label, result) => {
    const fixture = createFixture()
    fixture.clock.value = 10
    await fixture.runtime.aroundExecute(
      shellExec() as unknown as ToolDispatchExecution,
      async () => {
        fixture.clock.value = 20
        return result
      },
    )
    expect(fixture.records).toEqual([])
  })

  it('enabled=false 时不开始计时; 执行中关闭 enabled 也不写样本', async () => {
    const disabled = createFixture({ enabled: false })
    let nextCalls = 0
    await disabled.runtime.aroundExecute(
      shellExec() as unknown as ToolDispatchExecution,
      async () => {
        nextCalls += 1
        return successResult()
      },
    )
    expect(nextCalls).toBe(1)
    expect(disabled.records).toEqual([])

    const flips = createFixture()
    flips.clock.value = 10
    await flips.runtime.aroundExecute(
      shellExec() as unknown as ToolDispatchExecution,
      async () => {
        flips.clock.value = 20
        flips.currentSettings.enabled = false
        return successResult()
      },
    )
    expect(flips.records).toEqual([])
  })

  it('后台调用与非 shell 工具不写样本, 但仍继续 next', async () => {
    const fixture = createFixture()
    let nextCalls = 0
    await fixture.runtime.aroundExecute(
      shellExec({ run_in_background: true }) as unknown as ToolDispatchExecution,
      async () => {
        nextCalls += 1
        return successResult()
      },
    )
    await fixture.runtime.aroundExecute(
      shellExec({}, { name: 'job_output' }) as unknown as ToolDispatchExecution,
      async () => {
        nextCalls += 1
        return successResult()
      },
    )
    expect(nextCalls).toBe(2)
    expect(fixture.records).toEqual([])
  })

  it('next 抛错时不写样本并把错误原样抛出', async () => {
    const fixture = createFixture()
    const failure = new Error('tool exploded')
    await expect(fixture.runtime.aroundExecute(
      shellExec() as unknown as ToolDispatchExecution,
      async () => { throw failure },
    )).rejects.toBe(failure)
    expect(fixture.records).toEqual([])
  })

  it('写账本失败或抛出时仍返回工具结果并不阻塞', async () => {
    const failed = createFixture()
    failed.setRecordResult({ recorded: false, reason: 'io-error' })
    const okResult = successResult()
    await expect(failed.runtime.aroundExecute(
      shellExec() as unknown as ToolDispatchExecution,
      async () => okResult,
    )).resolves.toBe(okResult)
    expect(failed.logs.some(message => message.includes('io-error'))).toBe(true)

    const thrown = createFixture()
    thrown.setRecordError(new Error('disk exploded'))
    await expect(thrown.runtime.aroundExecute(
      shellExec() as unknown as ToolDispatchExecution,
      async () => okResult,
    )).resolves.toBe(okResult)
    expect(thrown.logs.some(message => message.includes('eta sample error'))).toBe(true)
  })

  it('两个并发调用各自计时与记录, 不串扰', async () => {
    const fixture = createFixture()
    const firstResult = successResult('D:\\Projects\\First')
    const secondResult = successResult('D:\\Projects\\Second')
    let releaseFirst!: () => void
    let releaseSecond!: () => void
    const firstGate = new Promise<void>(done => { releaseFirst = done })
    const secondGate = new Promise<void>(done => { releaseSecond = done })

    fixture.clock.value = 0
    const first = fixture.runtime.aroundExecute(
      shellExec({ command: 'first-command' }, { callId: 'call-first' }) as unknown as ToolDispatchExecution,
      async () => {
        await firstGate
        return firstResult
      },
    )
    fixture.clock.value = 10
    const second = fixture.runtime.aroundExecute(
      shellExec({ command: 'second-command' }, { callId: 'call-second' }) as unknown as ToolDispatchExecution,
      async () => {
        await secondGate
        return secondResult
      },
    )

    fixture.clock.value = 40
    releaseSecond()
    await second
    fixture.clock.value = 105
    releaseFirst()
    await first

    const byCommand = Object.fromEntries(fixture.records.map(record => [record.command, record]))
    expect(byCommand['first-command']).toMatchObject({
      workdir: 'D:\\Projects\\First',
      durationMs: 105,
    })
    expect(byCommand['second-command']).toMatchObject({
      workdir: 'D:\\Projects\\Second',
      durationMs: 30,
    })
  })
})

describe('运行时与真实 HistoryStore 集成 (假工具/假时钟)', () => {
  it('学习样本完成三次后约束 timeoutMs, 拒绝不写样本, 重试成功继续学习', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'eta-guard-m3-'))
    try {
      const currentSettings = settings({
        factor: 1.2,
        tailFactor: 0,
        minSamples: 3,
        minEstimateMs: 0,
        maxBudgetMs: 60_000,
        defaultLimitMs: 60_000,
        hardLimitMs: 90_000,
      })
      const sessionLimits = new SessionWaitLimits()
      const logs: string[] = []
      const clock = { value: 0 }
      const history = new HistoryStore({
        filePath: join(directory, 'history.json'),
        policy: () => ({ sampleWindow: 50, retentionDays: 30 }),
        now: () => 1_700_000_000_000 + clock.value,
        warn: message => { logs.push(message) },
      })
      const runtime = createEtaRuntime({
        settings: () => currentSettings,
        history,
        sessionLimits,
        waitPolicy: { settings: () => currentSettings, sessionLimits, log: message => { logs.push(message) } },
        sessionCwd: () => SESSION_CWD,
        now: () => clock.value,
        log: message => { logs.push(message) },
      })

      let callNumber = 0
      async function runCall(input: {
        command?: string
        timeoutMs?: number
        durationMs: number
        workdir?: string
        success?: boolean
      }) {
        callNumber += 1
        const args: Record<string, unknown> = {
          command: input.command ?? 'pnpm build',
          ...input.workdir !== undefined ? { workdir: input.workdir } : {},
          ...input.timeoutMs !== undefined ? { timeoutMs: input.timeoutMs } : {},
        }
        const exec = shellExec(args, { callId: `call-${String(callNumber)}` })
        const pre = await runtime.beforeExecute(exec, async () => ({ kind: 'allow' }))
        if (pre.kind === 'deny') return { pre }
        const result = input.success === false
          ? resultOf(foregroundValue({ exitCode: 1 }))
          : successResult(input.workdir ?? SESSION_CWD)
        const after = await runtime.aroundExecute(
          exec as unknown as ToolDispatchExecution,
          async () => {
            clock.value += input.durationMs
            return result
          },
        )
        return { pre, after }
      }

      // 0/1/2 个样本: 只学习, 不约束, 每次都写成功样本.
      for (let index = 0; index < 3; index += 1) {
        const run = await runCall({ durationMs: 1_000 })
        expect(run.pre).toEqual({ kind: 'allow' })
      }
      expect(await history.lookupDurations({
        toolName: 'bash', command: 'pnpm build', workdir: SESSION_CWD,
      })).toEqual([1_000, 1_000, 1_000])

      // 3 个样本: T = round(1.2 × median 1000) = 1200; 未传 timeoutMs 被拒绝.
      const denied = await runCall({ durationMs: 1_000 })
      expect(denied.pre.kind).toBe('deny')
      if (denied.pre.kind !== 'deny') throw new Error('expected deny')
      expect(denied.pre.reason).toContain('3 successful samples')
      expect(denied.pre.reason).toContain('T = 1200 ms')
      expect(await history.lookupDurations({
        toolName: 'bash', command: 'pnpm build', workdir: SESSION_CWD,
      })).toHaveLength(3)

      // 显式 timeoutMs=1200 且成功: 记录第 4 个样本.
      const allowed = await runCall({ timeoutMs: 1_200, durationMs: 1_100 })
      expect(allowed.pre).toEqual({ kind: 'allow' })
      expect(await history.lookupDurations({
        toolName: 'bash', command: 'pnpm build', workdir: SESSION_CWD,
      })).toEqual([1_000, 1_000, 1_000, 1_100])

      // 失败命令即使显式给 timeoutMs 也不写成功样本.
      const failed = await runCall({ timeoutMs: 1_200, durationMs: 500, success: false })
      expect(failed.pre).toEqual({ kind: 'allow' })
      expect(await history.lookupDurations({
        toolName: 'bash', command: 'pnpm build', workdir: SESSION_CWD,
      })).toEqual([1_000, 1_000, 1_000, 1_100])

      // 同一命令不同绝对 workdir 不混样本: 全新目录仍只是学习.
      const otherWorkdir = 'D:\\Projects\\Other'
      const other = await runCall({ workdir: otherWorkdir, durationMs: 777 })
      expect(other.pre).toEqual({ kind: 'allow' })
      expect(await history.lookupDurations({
        toolName: 'bash', command: 'pnpm build', workdir: otherWorkdir,
      })).toEqual([777])

      // 后台调用既不约束也不写样本.
      callNumber += 1
      const bgExec = shellExec({ run_in_background: true }, { callId: `call-${String(callNumber)}` })
      expect(await runtime.beforeExecute(bgExec, async () => ({ kind: 'allow' }))).toEqual({ kind: 'allow' })
      await runtime.aroundExecute(
        bgExec as unknown as ToolDispatchExecution,
        async () => resultOf({ kind: 'background', cwd: SESSION_CWD, jobId: 'j' }),
      )
      expect(await history.lookupDurations({
        toolName: 'bash', command: 'pnpm build', workdir: SESSION_CWD,
      })).toEqual([1_000, 1_000, 1_000, 1_100])
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })
})
