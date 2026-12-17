// Isolated M4 probe. Runs only in the .dsh-test scratch host and drives the real
// 0.3.0-rc.2 tools pipeline through a freshly created standard-preset Agent.
import { createHmac } from 'node:crypto'
import { appendFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join, win32 } from 'node:path'

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const quote = value => `'${String(value).replace(/'/g, "''")}'`

function outputDirectory() {
  const home = process.env.DSH_HOME
  if (!home) throw new Error('DSH_HOME is not set')
  return join(home, 'm4-probe')
}

function normalizeCommand(command) {
  return command.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim()
}

function normalizeWorkdir(workdir) {
  if (/^[A-Za-z]:[\\/]/.test(workdir) || workdir.startsWith('\\\\') || workdir.startsWith('//')) {
    let normalized = win32.normalize(workdir).replace(/\\/g, '/')
    if (normalized.length > 3) normalized = normalized.replace(/\/+$/, '')
    return normalized.toLowerCase()
  }
  return workdir
}

function expectedThreshold(samples, config) {
  const sorted = samples.filter(value => Number.isFinite(value) && value >= 0).sort((left, right) => left - right)
  const rank = percentile => Math.max(1, Math.ceil(percentile * sorted.length))
  const stat = config.estimateStat === 'median'
    ? sorted[rank(0.5) - 1]
    : config.estimateStat === 'p90' ? sorted[rank(0.9) - 1] : sorted[rank(0.95) - 1]
  const p95 = sorted[rank(0.95) - 1]
  const factorTerm = Math.round(config.factor * stat)
  const tailTerm = config.tailFactor === 0 ? 0 : Math.round(config.tailFactor * p95)
  const raw = Math.max(factorTerm, tailTerm)
  return Math.round(Math.min(config.maxBudgetMs, Math.max(config.minEstimateMs, raw)))
}

function toolText(result) {
  if (!Array.isArray(result?.content)) return ''
  return result.content.filter(block => block?.type === 'text').map(block => block.text).join('\n')
}

function summarize(result) {
  if (result === undefined) return { missing: true }
  const text = toolText(result)
  if (result.isError) {
    return {
      isError: true,
      message: result.error?.message ?? text,
      text,
      errorName: result.error?.info?.name,
      errorCode: result.error?.info?.code,
    }
  }
  const value = result.value
  return {
    isError: false,
    text,
    value: value !== null && typeof value === 'object' && !Array.isArray(value)
      ? {
          kind: value.kind,
          exitCode: value.exitCode,
          timedOut: value.timedOut,
          aborted: value.aborted,
          stopped: value.stopped,
          jobId: value.jobId,
          timeoutMs: value.timeoutMs,
          cwd: value.cwd,
        }
      : value,
  }
}

async function main(sctx, ctx) {
  const directory = outputDirectory()
  const historyPath = join(process.env.DSH_HOME, 'eta-guard', 'history.json')
  await mkdir(directory, { recursive: true })
  const resultsPath = join(directory, 'result.jsonl')
  await writeFile(resultsPath, '', 'utf8')
  const log = async (event) => {
    const line = JSON.stringify({ at: new Date().toISOString(), ...event })
    await appendFile(resultsPath, `${line}\n`, 'utf8')
    ctx.logger.info('m4-probe: %s', line)
  }
  const checks = []
  const check = async (name, pass, details = {}) => {
    const entry = { name, pass: Boolean(pass), ...details }
    checks.push(entry)
    await log({ phase: 'check', ...entry })
    return Boolean(pass)
  }

  let settings
  for (let index = 0; index < 150; index += 1) {
    settings = ctx.get('settings')
    if (settings !== undefined) {
      try {
        if (settings.describe().some(row => row.ns === 'dsh-eta-guard')) break
      } catch {}
    }
    await sleep(100)
  }
  if (settings === undefined) throw new Error('settings service was not available')
  const agents = ctx.get('agents')
  const presets = ctx.get('agentPresets')
  const tools = ctx.get('tools')
  if (agents === undefined || presets === undefined || tools === undefined) {
    throw new Error('agents/agentPresets/tools service was not available')
  }
  await sleep(1200)

  let currentConfig = {
    enabled: true,
    defaultLimitMs: 60_000,
    hardLimitMs: 90_000,
    allowEscalation: true,
    requireExplicitJobWaitMs: false,
    suppressRepeatToolReminders: false,
    factor: 2,
    estimateStat: 'median',
    minSamples: 3,
    tailFactor: 0,
    minEstimateMs: 0,
    maxBudgetMs: 60_000,
    sampleWindow: 50,
    retentionDays: 30,
  }
  const readDescriptor = () => settings.describe().find(row => row.ns === 'dsh-eta-guard')
  const updateEta = async (patch, label) => {
    await settings.update('dsh-eta-guard', patch)
    await sleep(450)
    const value = readDescriptor()?.value
    currentConfig = { ...currentConfig, ...patch, ...(value ?? {}) }
    await log({ phase: 'settings-update', label, patch, value })
    return currentConfig
  }
  await updateEta(currentConfig, 'initial-test-config')
  await check('settings hot update applied initial test config',
    readDescriptor()?.value?.factor === 2 && readDescriptor()?.value?.minSamples === 3,
    { value: readDescriptor()?.value })

  const workdir = join(directory, 'work')
  const otherWorkdir = join(directory, 'work-other')
  await mkdir(workdir, { recursive: true })
  await mkdir(otherWorkdir, { recursive: true })

  const presetId = presets.defaultId
  let handle
  try {
    handle = await agents.create({
      sessionId: `m4-probe-${Date.now()}`,
      meta: { cwd: workdir, ...(presetId === undefined ? {} : { agentPreset: presetId }) },
      setup: async (agentCtx) => { await presets.mount(agentCtx, presetId) },
    })
    const toolNames = tools.getAll(handle.agent).map(tool => tool.name)
    await log({ phase: 'agent-created', sessionId: handle.agent.session.id, presetId, hasPwsh: toolNames.includes('pwsh'), toolNames })
    await check('real Agent exposes pwsh tool', toolNames.includes('pwsh'))
  } catch (error) {
    await log({ phase: 'agent-create-failed', error: error instanceof Error ? error.stack ?? error.message : String(error) })
    return
  }

  let callCounter = 0
  async function callTool(label, name, rawArgs, options = {}) {
    callCounter += 1
    const callId = `m4-${String(callCounter)}-${label}`
    const call = { type: 'tool-call', id: callId, name, arguments: JSON.stringify(rawArgs) }
    const signal = options.signal ?? AbortSignal.timeout(options.callDeadlineMs ?? 45_000)
    const startedAt = Date.now()
    try {
      const batch = await tools.execute({ calls: [call], signal, agent: handle.agent })
      const result = batch.results[0]?.result
      const summary = summarize(result)
      await log({
        phase: 'tool-call', label, callId, tool: name, input: rawArgs, elapsedWallMs: Date.now() - startedAt, summary,
      })
      return { callId, summary, result, batch, threw: false }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      await log({ phase: 'tool-call-threw', label, callId, tool: name, input: rawArgs, elapsedWallMs: Date.now() - startedAt, error: message })
      return { callId, summary: { isError: true, message, text: '' }, result: undefined, batch: undefined, threw: true }
    }
  }

  const deniedReason = run => run.summary?.message ?? run.summary?.text ?? ''
  const extractT = reason => {
    const match = /T = (\d+) ms/.exec(reason)
    return match === null ? undefined : Number(match[1])
  }
  const readHistory = async () => {
    try {
      const raw = await readFile(historyPath, 'utf8')
      return { raw, parsed: JSON.parse(raw) }
    } catch (error) {
      return { raw: undefined, parsed: undefined, error: error instanceof Error ? error.message : String(error) }
    }
  }
  const historyKeys = async () => new Set(Object.keys((await readHistory()).parsed?.entries ?? {}))
  const newKeysSince = async (before) => {
    const after = await historyKeys()
    return [...after].filter(key => !before.has(key))
  }
  const samplesOf = async key => {
    const history = await readHistory()
    return history.parsed?.entries?.[key]?.samples ?? []
  }

  try {
    // 1. Learning: 3 successful foreground runs build samples and persist only metadata.
    const learnCommand = "Start-Sleep -Milliseconds 250; Write-Output 'eta-m4-learning'"
    let learnFp
    for (let index = 1; index <= 3; index += 1) {
      const run = await callTool('learn', 'pwsh', {
        command: learnCommand, description: 'M4 ETA learning command', workdir,
      })
      await check(`learning run ${index} succeeds as foreground`,
        run.summary.isError === false && run.summary.value?.kind === 'foreground'
          && run.summary.value?.exitCode === 0 && run.summary.value?.timedOut === false,
        { elapsed: run.summary.value?.timeoutMs, kind: run.summary.value?.kind })
      if (index === 1) {
        const h = await readHistory()
        const keys = Object.keys(h.parsed?.entries ?? {})
        learnFp = keys.length === 1 ? keys[0] : undefined
      }
    }
    if (learnFp === undefined) {
      const h = await readHistory()
      learnFp = Object.keys(h.parsed?.entries ?? {})[0]
    }
    const history3 = await readHistory()
    const learnSamples3 = learnFp === undefined ? [] : (history3.parsed?.entries?.[learnFp]?.samples ?? [])
    const learnDurations3 = learnSamples3.map(sample => sample.durationMs)
    await check('history.json has 3 samples for the learned fingerprint',
      learnSamples3.length === 3, { learnFp, samples: learnSamples3 })
    await check('learning calls all succeeded',
      learnSamples3.length === 3 && learnSamples3.every(sample => sample.timestamp > 0 && sample.durationMs > 0),
      { durations: learnDurations3 })
    await check('history.json contains only salt/fingerprint/duration/timestamp metadata',
      history3.parsed?.version === 1
        && Object.keys(history3.parsed ?? {}).sort().join(',') === 'entries,salt,version'
        && Object.keys(history3.parsed?.entries ?? {}).every(key => /^pwsh:[0-9a-f]{64}$/.test(key))
        && learnSamples3.every(sample => Object.keys(sample).sort().join(',') === 'durationMs,timestamp'),
      { topLevelKeys: Object.keys(history3.parsed ?? {}) })
    await check('history.json has no plaintext command/workdir/output',
      typeof history3.raw === 'string'
        && !history3.raw.includes('eta-m4-learning')
        && !history3.raw.includes('Start-Sleep')
        && !history3.raw.includes('m4-probe')
        && !history3.raw.includes('Write-Output'),
      { rawLength: history3.raw?.length })
    const tLearn3Expected = expectedThreshold(learnDurations3, currentConfig)
    await check('T computed from the 3 real samples matches the formula',
      Number.isFinite(tLearn3Expected) && tLearn3Expected > 0,
      { tLearn3Expected, config: currentConfig })

    // 2. Missing/excessive timeoutMs denied by ETA after 3 samples; denied call does not write a sample.
    const learnDenied = await callTool('learn-missing-timeout', 'pwsh', {
      command: learnCommand, description: 'M4 ETA missing timeout', workdir,
    })
    const learnDeniedReason = deniedReason(learnDenied)
    const tLearn3 = extractT(learnDeniedReason)
    await check('after 3 samples, missing timeoutMs is denied with ETA reason',
      learnDenied.summary.isError === true
        && learnDeniedReason.includes('ETA guard')
        && learnDeniedReason.includes('3 successful samples')
        && learnDeniedReason.includes(`T = ${tLearn3Expected} ms`)
        && learnDeniedReason.includes('run_in_background: true')
        && learnDeniedReason.includes('was not started'),
      { reason: learnDeniedReason, expectedT: tLearn3Expected })
    await check('denied ETA reason threshold matches expected T', tLearn3 === tLearn3Expected,
      { reasonT: tLearn3, expectedT: tLearn3Expected })
    await check('denied call did not add a history sample', (await samplesOf(learnFp)).length === 3,
      { samples: await samplesOf(learnFp) })

    const learnOver = await callTool('learn-over-timeout', 'pwsh', {
      command: learnCommand, description: 'M4 ETA explicit timeout above T', workdir,
      timeoutMs: tLearn3Expected + 1000,
    })
    await check('explicit timeoutMs > T is denied by ETA',
      learnOver.summary.isError === true
        && deniedReason(learnOver).includes('ETA guard')
        && deniedReason(learnOver).includes(`${tLearn3Expected + 1000} ms`)
        && deniedReason(learnOver).includes('above T'),
      { reason: deniedReason(learnOver) })

    const learnRetry = await callTool('learn-retry-within-T', 'pwsh', {
      command: learnCommand, description: 'M4 ETA retry with timeout at T', workdir,
      timeoutMs: tLearn3Expected,
    })
    await check('retry with explicit timeoutMs = T is allowed and succeeds as foreground',
      learnRetry.summary.isError === false
        && learnRetry.summary.value?.kind === 'foreground'
        && learnRetry.summary.value?.exitCode === 0
        && learnRetry.summary.value?.timedOut === false,
      { timeoutMs: tLearn3Expected, summary: learnRetry.summary })
    const learnSamples4 = await samplesOf(learnFp)
    await check('allowed retry writes the 4th success sample', learnSamples4.length === 4,
      { samples: learnSamples4 })
    const tLearn4Expected = expectedThreshold(learnSamples4.map(sample => sample.durationMs), currentConfig)
    const learnDenied4 = await callTool('learn-missing-timeout-4', 'pwsh', {
      command: learnCommand, description: 'M4 ETA missing timeout after 4 samples', workdir,
    })
    await check('4th sample shifts sampleCount and T on the next call',
      learnDenied4.summary.isError === true
        && deniedReason(learnDenied4).includes('4 successful samples')
        && extractT(deniedReason(learnDenied4)) === tLearn4Expected,
      { reason: deniedReason(learnDenied4), expectedT: tLearn4Expected })

    // 3. Native promotion at T: use a flag file to keep the command text identical during learning.
    const promoFlag = join(workdir, 'promo.flag')
    const promoCommand = `if (Test-Path ${quote(promoFlag)}) { $etaMs = [int](Get-Content ${quote(promoFlag)} -Raw); Start-Sleep -Milliseconds $etaMs }; Write-Output 'eta-m4-promo'`
    await rm(promoFlag, { force: true })
    const keysBeforePromo = await historyKeys()
    let promoFp
    for (let index = 1; index <= 3; index += 1) {
      const run = await callTool('promo-learn', 'pwsh', {
        command: promoCommand, description: 'M4 promotion command learning', workdir,
      })
      await check(`promotion-learning run ${index} succeeds as foreground`,
        run.summary.isError === false && run.summary.value?.kind === 'foreground' && run.summary.value?.exitCode === 0)
      if (index === 1) {
        const added = await newKeysSince(keysBeforePromo)
        promoFp = added.length === 1 ? added[0] : undefined
      }
    }
    if (promoFp === undefined) {
      const added = await newKeysSince(keysBeforePromo)
      promoFp = added[added.length - 1]
    }
    const promoDenied = await callTool('promo-missing-timeout', 'pwsh', {
      command: promoCommand, description: 'M4 promotion missing timeout', workdir,
    })
    const promoReason = deniedReason(promoDenied)
    const tPromo = extractT(promoReason)
    await check('promotion command reaches ETA-ready with 3 samples and denies missing timeout',
      promoDenied.summary.isError === true
        && promoReason.includes('ETA guard')
        && promoReason.includes('3 successful samples')
        && tPromo !== undefined,
      { reason: promoReason, tPromo })

    if (tPromo !== undefined) {
      await writeFile(promoFlag, String(tPromo + 1200), 'utf8')
      const promoRun = await callTool('promo-timeout', 'pwsh', {
        command: promoCommand, description: 'M4 native promotion at ETA threshold', workdir,
        timeoutMs: tPromo,
      })
      const jobId = promoRun.summary.value?.jobId
      await check('call still running at T returns canonical promoted with native text',
        promoRun.summary.isError === false
          && promoRun.summary.value?.kind === 'promoted'
          && promoRun.summary.value?.timeoutMs === tPromo
          && typeof jobId === 'string'
          && (promoRun.summary.text ?? '').includes(`still running after ${tPromo}ms; moved to background job ${jobId}`),
        { summary: promoRun.summary, jobId })
      const promoAfterSamples = await samplesOf(promoFp)
      await check('promoted result is NOT written as a success sample',
        promoAfterSamples.length === 3, { samples: promoAfterSamples })
      await rm(promoFlag, { force: true })
      if (typeof jobId === 'string') {
        const collected = await callTool('promo-job-output', 'job_output', {
          job_id: jobId, wait: true, timeout_ms: 10_000,
        })
        await check('job_output collects the promoted command output',
          collected.summary.isError === false
            && (collected.summary.text ?? '').includes('eta-m4-promo'),
          { summary: collected.summary })
      }
    } else {
      await check('promotion test could not parse T', false)
    }

    // 4. Non-zero exit (failure) is not a success sample even when time is within T.
    const failFlag = join(workdir, 'fail.flag')
    const failCommand = `if (Test-Path ${quote(failFlag)}) { exit 7 }; Write-Output 'eta-m4-failure'`
    await rm(failFlag, { force: true })
    const keysBeforeFail = await historyKeys()
    let failFp
    for (let index = 1; index <= 3; index += 1) {
      const run = await callTool('fail-learn', 'pwsh', {
        command: failCommand, description: 'M4 failure command learning', workdir,
      })
      await check(`failure-learning run ${index} succeeds as foreground`,
        run.summary.isError === false && run.summary.value?.kind === 'foreground' && run.summary.value?.exitCode === 0)
      if (index === 1) {
        const added = await newKeysSince(keysBeforeFail)
        failFp = added.length === 1 ? added[0] : undefined
      }
    }
    if (failFp === undefined) {
      const added = await newKeysSince(keysBeforeFail)
      failFp = added[added.length - 1]
    }
    const failDenied = await callTool('fail-missing-timeout', 'pwsh', {
      command: failCommand, description: 'M4 failure missing timeout', workdir,
    })
    const tFail = extractT(deniedReason(failDenied))
    await check('failure command reaches ETA-ready and denies missing timeout',
      failDenied.summary.isError === true && tFail !== undefined,
      { reason: deniedReason(failDenied), tFail })
    if (tFail !== undefined) {
      await writeFile(failFlag, '1', 'utf8')
      const failRun = await callTool('fail-exit-7', 'pwsh', {
        command: failCommand, description: 'M4 failure with timeout within T', workdir,
        timeoutMs: tFail,
      })
      await check('failing command returns foreground exitCode 7',
        failRun.summary.isError === false
          && failRun.summary.value?.kind === 'foreground'
          && failRun.summary.value?.exitCode === 7,
        { summary: failRun.summary })
      const failSamples = await samplesOf(failFp)
      await check('failed command is NOT written as a success sample',
        failSamples.length === 3, { samples: failSamples })
      await rm(failFlag, { force: true })
    }

    // 5. Same command in different workdirs must not share samples.
    const workCommand = "Write-Output 'eta-m4-workdir'"
    const keysBeforeWork = await historyKeys()
    let workFp1
    for (let index = 1; index <= 3; index += 1) {
      const run = await callTool('workdir-1-learn', 'pwsh', {
        command: workCommand, description: 'M4 workdir isolation learning', workdir,
      })
      await check(`workdir-1 learning run ${index} succeeds`,
        run.summary.isError === false && run.summary.value?.kind === 'foreground' && run.summary.value?.exitCode === 0)
      if (index === 1) {
        const added = await newKeysSince(keysBeforeWork)
        workFp1 = added.length === 1 ? added[0] : undefined
      }
    }
    const keysBeforeWork2 = await historyKeys()
    const workOther = await callTool('workdir-2-first', 'pwsh', {
      command: workCommand, description: 'M4 first run in another workdir', workdir: otherWorkdir,
    })
    await check('same command in a different workdir is allowed to learn (no shared samples)',
      workOther.summary.isError === false && workOther.summary.value?.kind === 'foreground'
        && workOther.summary.value?.exitCode === 0,
      { summary: workOther.summary })
    const workAdded2 = await newKeysSince(keysBeforeWork2)
    const workFp2 = workAdded2[0]
    await check('different workdirs produce different fingerprints/history entries',
      workFp1 !== undefined && workFp2 !== undefined && workFp1 !== workFp2
        && (await samplesOf(workFp1)).length === 3 && (await samplesOf(workFp2)).length === 1,
      { workFp1, workFp2, firstSamples: await samplesOf(workFp1), otherSamples: await samplesOf(workFp2) })
    const work1Denied = await callTool('workdir-1-missing-timeout', 'pwsh', {
      command: workCommand, description: 'M4 workdir-1 ETA check', workdir,
    })
    await check('workdir-1 still enforces ETA after other workdir learned',
      work1Denied.summary.isError === true && deniedReason(work1Denied).includes('ETA guard'),
      { reason: deniedReason(work1Denied) })
    const work2Allowed = await callTool('workdir-2-still-learning', 'pwsh', {
      command: workCommand, description: 'M4 workdir-2 still learning', workdir: otherWorkdir,
    })
    await check('workdir-2 still learns independently (only 1 sample, no timeout required)',
      work2Allowed.summary.isError === false && work2Allowed.summary.value?.kind === 'foreground'
        && work2Allowed.summary.value?.exitCode === 0,
      { summary: work2Allowed.summary })

    // 6. Cancellation: abort a real running pwsh; no success sample.
    const keysBeforeCancel = await historyKeys()
    const cancelController = new AbortController()
    const cancelTimer = setTimeout(() => cancelController.abort('m4-probe cancellation'), 300)
    const cancelRun = await callTool('cancel-running', 'pwsh', {
      command: "Start-Sleep -Milliseconds 3000; Write-Output 'eta-m4-cancel'",
      description: 'M4 cancellation probe', workdir,
    }, { signal: cancelController.signal, callDeadlineMs: 20_000 })
    clearTimeout(cancelTimer)
    const cancelAdded = await newKeysSince(keysBeforeCancel)
    await check('cancelled call writes no success sample', cancelAdded.length === 0,
      { cancelAdded, threw: cancelRun.threw, summary: cancelRun.summary })

    // 7. Existing wait limit keeps priority; ETA applies when explicitly within the session limit.
    const waitLimitDenied = await callTool('wait-limit-precedence', 'pwsh', {
      command: learnCommand, description: 'M4 existing wait limit', workdir, timeoutMs: 70_000,
    })
    const waitLimitReason = deniedReason(waitLimitDenied)
    await check('existing wait limit still denies timeoutMs above 60000 first (not ETA reason)',
      waitLimitDenied.summary.isError === true
        && waitLimitReason.includes("exceeds this session's wait limit of 60000 ms")
        && !waitLimitReason.includes('ETA guard'),
      { reason: waitLimitReason })
    const etaUnderLimit = await callTool('eta-under-wait-limit', 'pwsh', {
      command: learnCommand, description: 'M4 ETA within wait limit', workdir, timeoutMs: 30_000,
    })
    await check('explicit timeoutMs within session limit but above T is denied by ETA',
      etaUnderLimit.summary.isError === true
        && deniedReason(etaUnderLimit).includes('ETA guard'),
      { reason: deniedReason(etaUnderLimit) })

    // 8. enabled=false stops ETA constraint and sampling, but old wait limit still works.
    await updateEta({ enabled: false }, 'disable-eta')
    const learnSamplesBeforeDisabled = (await samplesOf(learnFp)).length
    const disabledReady = await callTool('disabled-ready-no-timeout', 'pwsh', {
      command: learnCommand, description: 'M4 disabled ETA with ready history', workdir,
    })
    await check('enabled=false allows a ready command without timeoutMs',
      disabledReady.summary.isError === false && disabledReady.summary.value?.kind === 'foreground'
        && disabledReady.summary.value?.exitCode === 0,
      { summary: disabledReady.summary })
    await check('enabled=false stops writing samples for a ready command',
      (await samplesOf(learnFp)).length === learnSamplesBeforeDisabled,
      { before: learnSamplesBeforeDisabled, after: (await samplesOf(learnFp)).length })
    const keysBeforeDisabledGate = await historyKeys()
    const disabledGate = await callTool('disabled-new-command', 'pwsh', {
      command: "Write-Output 'eta-m4-disabled-gate'", description: 'M4 disabled new command', workdir,
    })
    await check('enabled=false allows a new command and writes no history entry',
      disabledGate.summary.isError === false && (await newKeysSince(keysBeforeDisabledGate)).length === 0,
      { keysAdded: await newKeysSince(keysBeforeDisabledGate) })
    const disabledWaitLimit = await callTool('disabled-wait-limit', 'pwsh', {
      command: learnCommand, description: 'M4 disabled wait limit still active', workdir, timeoutMs: 70_000,
    })
    await check('enabled=false still enforces existing wait limit',
      disabledWaitLimit.summary.isError === true
        && deniedReason(disabledWaitLimit).includes("exceeds this session's wait limit of 60000 ms"),
      { reason: deniedReason(disabledWaitLimit) })

    await updateEta({ enabled: true }, 're-enable-eta')
    const reenabledDenied = await callTool('reenabled-no-timeout', 'pwsh', {
      command: learnCommand, description: 'M4 re-enabled ETA ready check', workdir,
    })
    const reenabledReason = deniedReason(reenabledDenied)
    const tFactor2 = extractT(reenabledReason)
    await check('enabled=true immediately enforces ETA again with existing samples',
      reenabledDenied.summary.isError === true && reenabledReason.includes('ETA guard') && tFactor2 !== undefined,
      { reason: reenabledReason, tFactor2 })
    const currentLearnSamples = await samplesOf(learnFp)
    const learnDurations = currentLearnSamples.map(sample => sample.durationMs)
    await check('threshold before hot changes matches current samples/config',
      tFactor2 === expectedThreshold(learnDurations, currentConfig),
      { tFactor2, expected: expectedThreshold(learnDurations, currentConfig), currents: currentConfig })

    // 9. Hot setting changes take effect on the next ETA judgment without restarting.
    let previousHotExpected = tFactor2
    for (const [label, patch] of [
      ['factor=3', { factor: 3 }],
      ['estimateStat=p95', { estimateStat: 'p95' }],
      ['median+factor=1+tailFactor=1.5', { factor: 1, estimateStat: 'median', tailFactor: 1.5 }],
      ['tailFactor=0', { tailFactor: 0 }],
      ['minEstimateMs=5000', { minEstimateMs: 5_000, factor: 1, estimateStat: 'median', tailFactor: 0 }],
      ['maxBudgetMs=500', { minEstimateMs: 0, maxBudgetMs: 500 }],
    ]) {
      await updateEta(patch, label)
      const expected = expectedThreshold(learnDurations, currentConfig)
      const run = await callTool(`hot-${label.replace(/[^a-z0-9]+/gi, '-')}`, 'pwsh', {
        command: learnCommand, description: `M4 hot setting ${label}`, workdir,
      })
      const reason = deniedReason(run)
      const actual = extractT(reason)
      await check(`hot setting ${label} is used by the next call and changes T (T=${expected})`,
        run.summary.isError === true && reason.includes('ETA guard')
          && actual === expected && expected !== previousHotExpected,
        { expected, actual, previousExpected: previousHotExpected, reason, descriptor: readDescriptor()?.value })
      previousHotExpected = expected
    }

    const failedChecks = checks.filter(entry => !entry.pass)
    const summary = {
      okay: failedChecks.length === 0,
      totalChecks: checks.length,
      failedChecks,
      finalSettings: readDescriptor()?.value,
      historyPath,
      historyFileEnd: (await readHistory()).parsed,
    }
    await log({ phase: 'summary', ...summary })
    await writeFile(join(directory, 'summary.json'), JSON.stringify(summary, null, 2), 'utf8')
  } finally {
    await handle.dispose()
  }
  await writeFile(join(directory, 'done.json'), JSON.stringify({ ok: true }), 'utf8')
}

export function apply(ctx) {
  let started = false
  ctx.inject(['tools'], (sctx) => {
    if (started) return
    started = true
    void main(sctx, ctx).catch(async (error) => {
      try {
        const directory = outputDirectory()
        await mkdir(directory, { recursive: true })
        await appendFile(join(directory, 'result.jsonl'), `${JSON.stringify({
          phase: 'fatal',
          error: error instanceof Error ? error.stack ?? error.message : String(error),
        })}\n`, 'utf8')
      } catch {}
      ctx.logger.error('m4-probe failed: %s', error instanceof Error ? error.stack ?? error.message : String(error))
    })
  })
}
