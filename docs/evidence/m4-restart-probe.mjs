// Isolated post-restart check: same DSH_HOME, same workdir, same command as the
// final M4 run. Existing history + settings should enforce ETA immediately.
import { appendFile, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

function outputDirectory() {
  const home = process.env.DSH_HOME
  if (!home) throw new Error('DSH_HOME is not set')
  return join(home, 'm4-restart-probe')
}

async function main(sctx, ctx) {
  const directory = outputDirectory()
  await mkdir(directory, { recursive: true })
  const resultsPath = join(directory, 'result.jsonl')
  await writeFile(resultsPath, '', 'utf8')
  const log = async (event) => {
    const line = JSON.stringify({ at: new Date().toISOString(), ...event })
    await appendFile(resultsPath, `${line}\n`, 'utf8')
    ctx.logger.info('m4-restart-probe: %s', line)
  }
  const settings = ctx.get('settings')
  const agents = ctx.get('agents')
  const presets = ctx.get('agentPresets')
  const tools = ctx.get('tools')
  for (let index = 0; index < 150; index += 1) {
    if (settings?.describe().some(row => row.ns === 'dsh-eta-guard')) break
    await sleep(100)
  }
  if (!settings || !agents || !presets || !tools) throw new Error('required services unavailable')
  await sleep(1000)
  const descriptor = settings.describe().find(row => row.ns === 'dsh-eta-guard')
  await log({ phase: 'settings-after-restart', value: descriptor?.value })

  const workdir = join(process.env.DSH_HOME, 'm4-probe', 'work')
  const presetId = presets.defaultId
  const handle = await agents.create({
    sessionId: `m4-restart-${Date.now()}`,
    meta: { cwd: workdir, agentPreset: presetId },
    setup: async (agentCtx) => { await presets.mount(agentCtx, presetId) },
  })
  try {
    const command = "Start-Sleep -Milliseconds 250; Write-Output 'eta-m4-learning'"
    const call = {
      type: 'tool-call',
      id: 'm4-restart-1',
      name: 'pwsh',
      arguments: JSON.stringify({ command, description: 'M4 post-restart ETA check', workdir }),
    }
    const batch = await tools.execute({ calls: [call], signal: AbortSignal.timeout(30_000), agent: handle.agent })
    const result = batch.results[0]?.result
    await log({
      phase: 'post-restart-call',
      result: result === undefined ? undefined : result.isError
        ? { isError: true, message: result.error?.message, text: result.content?.map(block => block.text).join('\n') }
        : { isError: false, value: result.value },
    })
    await writeFile(join(directory, 'done.json'), JSON.stringify({ ok: true }), 'utf8')
  } finally {
    await handle.dispose()
  }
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
          phase: 'fatal', error: error instanceof Error ? error.stack ?? error.message : String(error),
        })}\n`, 'utf8')
      } catch {}
      ctx.logger.error('m4-restart-probe failed: %s', error instanceof Error ? error.stack ?? error.message : String(error))
    })
  })
}
