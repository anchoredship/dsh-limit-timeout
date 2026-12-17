import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  HistoryStore,
  MAX_HISTORY_ENTRIES,
  MAX_HISTORY_FILE_BYTES,
  MAX_SAMPLES_PER_FINGERPRINT,
  commandFingerprint,
  defaultHistoryPath,
  normalizeCommand,
  normalizeWorkdir,
  parseHistoryFile,
  type FingerprintInput,
  type HistoryPolicy,
  type HistoryStoreOptions,
} from '../src/history.ts'

const DAY_MS = 86_400_000
const BASE_TIME = 1_700_000_000_000
const INPUT: FingerprintInput = {
  toolName: 'pwsh',
  command: 'pnpm build',
  workdir: 'D:\\Projects\\SampleApp',
}

let directory = ''
let filePath = ''
let clockNow = BASE_TIME

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'eta-guard-history-'))
  filePath = join(directory, 'nested', 'history.json')
  clockNow = BASE_TIME
})

afterEach(async () => {
  if (directory) await rm(directory, { recursive: true, force: true })
})

/** 以默认测试策略建一个指向临时文件的账本. */
function makeStore(options: Partial<HistoryStoreOptions> = {}): HistoryStore {
  return new HistoryStore({
    filePath,
    policy: { sampleWindow: 50, retentionDays: 30 },
    now: () => clockNow,
    ...options,
  })
}

/** 文件/目录是否存在. */
async function exists(target: string): Promise<boolean> {
  try {
    await stat(target)
    return true
  } catch {
    return false
  }
}

describe('normalizeCommand', () => {
  it('统一 CRLF/CR 为 LF, 移除 BOM 与首尾空白, 不折叠内部空白', () => {
    expect(normalizeCommand('\uFEFF  Write-Output "a  b"\r\n\r\nWrite-Output c  ')).toBe(
      'Write-Output "a  b"\n\nWrite-Output c',
    )
    expect(normalizeCommand('foo\rbar')).toBe('foo\nbar')
    expect(normalizeCommand('echo  "x  y"')).toBe('echo  "x  y"')
    expect(normalizeCommand("printf 'a  b\\n'   ")).toBe("printf 'a  b\\n'")
  })

  it('只改了外层空白/换行的命令规范化后相等, 改引号内空白的命令不相等', () => {
    expect(normalizeCommand('  pnpm   build\r\n')).toBe(normalizeCommand('pnpm   build\n'))
    expect(normalizeCommand('echo  "a  b"')).not.toBe(normalizeCommand('echo  "a b"'))
  })
})

describe('normalizeWorkdir', () => {
  it('Windows 路径统一斜杠/大小写/去尾斜杠并解析 . 与 ..', () => {
    expect(normalizeWorkdir('D:\\Projects\\SampleApp\\')).toBe('d:/projects/sampleapp')
    expect(normalizeWorkdir('d:/projects/./SampleApp')).toBe('d:/projects/sampleapp')
    expect(normalizeWorkdir('D:\\Projects\\Other\\..\\SampleApp')).toBe('d:/projects/sampleapp')
    expect(normalizeWorkdir('D:\\')).toBe('d:/')
  })

  it('POSIX 路径保留大小写', () => {
    expect(normalizeWorkdir('/tmp/Project/')).toBe('/tmp/Project')
    expect(normalizeWorkdir('/tmp/Project')).not.toBe(normalizeWorkdir('/tmp/project'))
    expect(normalizeWorkdir('./a/../b/')).toBe('b')
  })
})

describe('commandFingerprint', () => {
  const salt = 'unit-test-salt-with-enough-randomness'

  it('包含工具名与 64 位 HMAC-SHA256, 不包含命令/workdir 原文', () => {
    const fingerprint = commandFingerprint({ ...INPUT, salt })
    expect(fingerprint).toMatch(/^pwsh:[0-9a-f]{64}$/)
    expect(fingerprint).not.toContain('pnpm')
    expect(fingerprint).not.toContain('Projects')
    expect(fingerprint).not.toContain('SampleApp')
  })

  it('换行/首尾空白/Windows 路径写法等价时指纹相同', () => {
    const base = commandFingerprint({ ...INPUT, salt })
    expect(commandFingerprint({
      ...INPUT,
      command: '  pnpm build\r\n',
      workdir: 'd:/projects/sampleapp/',
      salt,
    })).toBe(base)
  })

  it('命令、workdir、工具名或 salt 不同则指纹不同', () => {
    const base = commandFingerprint({ ...INPUT, salt })
    expect(commandFingerprint({ ...INPUT, command: 'pnpm test', salt })).not.toBe(base)
    expect(commandFingerprint({ ...INPUT, workdir: 'D:\\Projects\\AnotherApp', salt })).not.toBe(base)
    expect(commandFingerprint({ ...INPUT, toolName: 'bash', salt })).not.toBe(base)
    expect(commandFingerprint({ ...INPUT, salt: 'another-salt-value' })).not.toBe(base)
  })

  it('非法工具名/空 salt 抛 TypeError', () => {
    expect(() => commandFingerprint({ ...INPUT, toolName: '', salt })).toThrow(TypeError)
    expect(() => commandFingerprint({ ...INPUT, toolName: 'bad name', salt })).toThrow(TypeError)
    expect(() => commandFingerprint({ ...INPUT, salt: '' })).toThrow(TypeError)
  })
})

describe('defaultHistoryPath', () => {
  it('优先使用 DSH_HOME 下的 eta-guard/history.json', () => {
    expect(defaultHistoryPath({ DSH_HOME: 'D:\\DSHHome' }, 'C:\\Users\\me')).toBe(
      join('D:\\DSHHome', 'eta-guard', 'history.json'),
    )
  })

  it('DSH_HOME 缺失/空白时退回 ~/.dsh/eta-guard/history.json', () => {
    expect(defaultHistoryPath({}, 'C:\\Users\\me')).toBe(
      join('C:\\Users\\me', '.dsh', 'eta-guard', 'history.json'),
    )
    expect(defaultHistoryPath({ DSH_HOME: '   ' }, 'C:\\Users\\me')).toBe(
      join('C:\\Users\\me', '.dsh', 'eta-guard', 'history.json'),
    )
  })
})

describe('parseHistoryFile', () => {
  it('丢弃坏条目并清洗单条样本, 保留合法数据', () => {
    const salt = 'A'.repeat(43)
    const goodKey = `pwsh:${'a'.repeat(64)}`
    const raw = JSON.stringify({
      version: 1,
      salt,
      entries: {
        [goodKey]: {
          samples: [
            { durationMs: 100, timestamp: 1_000 },
            { durationMs: -1, timestamp: 2_000 },
            { durationMs: 1.5, timestamp: 2_500 },
            { durationMs: 200, timestamp: 3_000 },
          ],
        },
        'bad key': { samples: [{ durationMs: 1, timestamp: 1 }] },
        [`pwsh:${'b'.repeat(64)}`]: { samples: [] },
      },
    })
    expect(parseHistoryFile(raw)).toEqual({
      version: 1,
      salt,
      entries: { [goodKey]: { samples: [{ durationMs: 100, timestamp: 1_000 }, { durationMs: 200, timestamp: 3_000 }] } },
    })
  })

  it('顶层损坏或版本/salt/entries 不合法时返回 undefined', () => {
    expect(parseHistoryFile('not json')).toBeUndefined()
    expect(parseHistoryFile('[]')).toBeUndefined()
    expect(parseHistoryFile(JSON.stringify({ version: 2, salt: 'A'.repeat(43), entries: {} }))).toBeUndefined()
    expect(parseHistoryFile(JSON.stringify({ version: 1, salt: 'bad', entries: {} }))).toBeUndefined()
    expect(parseHistoryFile(JSON.stringify({ version: 1, salt: 'A'.repeat(43), entries: [] }))).toBeUndefined()
  })
})

describe('HistoryStore 读写与隐私', () => {
  it('缺文件时查询返回空且不创建文件', async () => {
    const store = makeStore()
    expect(await store.lookup(INPUT)).toEqual([])
    expect(await store.lookupDurations(INPUT)).toEqual([])
    expect(await exists(filePath)).toBe(false)
  })

  it('只保存 salt、指纹、耗时、时间戳; 不保存命令/workdir/输出/凭据', async () => {
    const warnings: string[] = []
    const store = makeStore({ warn: message => warnings.push(message) })
    const sensitive = {
      toolName: 'pwsh',
      command: '$env:API_KEY="sk-test-super-secret"; Write-Output "secret-output"',
      workdir: 'D:\\Clients\\TopSecretProject',
    }
    clockNow += 1000
    const result = await store.recordSuccess({ ...sensitive, durationMs: 1234.6 })
    expect(result.recorded).toBe(true)
    expect(result.fingerprint).toMatch(/^pwsh:[0-9a-f]{64}$/)

    const raw = await readFile(filePath, 'utf8')
    for (const forbidden of ['sk-test-super-secret', 'secret-output', 'API_KEY', 'TopSecretProject', 'Write-Output']) {
      expect(raw).not.toContain(forbidden)
    }
    const parsed = JSON.parse(raw) as {
      version: number
      salt: string
      entries: Record<string, { samples: Array<Record<string, unknown>> }>
    }
    expect(Object.keys(parsed).sort()).toEqual(['entries', 'salt', 'version'])
    expect(parsed.version).toBe(1)
    expect(parsed.salt).toMatch(/^[A-Za-z0-9_-]{43}$/)
    const entry = parsed.entries[result.fingerprint!]
    expect(entry).toBeDefined()
    expect(Object.keys(entry!)).toEqual(['samples'])
    expect(entry!.samples).toEqual([{ durationMs: 1235, timestamp: clockNow }])
    expect(Object.keys(entry!.samples[0]!).sort()).toEqual(['durationMs', 'timestamp'])
    expect(await store.lookup(sensitive)).toEqual([{ durationMs: 1235, timestamp: clockNow }])
    expect(warnings).toEqual([])
  })

  it('同一命令不同 workdir 不混样本; Windows 同一目录的不同写法共样本', async () => {
    const store = makeStore()
    await store.recordSuccess({ ...INPUT, workdir: 'D:\\Projects\\Alpha', durationMs: 100 })
    clockNow += 1000
    await store.recordSuccess({ ...INPUT, workdir: 'D:\\Projects\\Beta', durationMs: 200 })

    expect(await store.lookupDurations({ ...INPUT, workdir: 'D:\\Projects\\Alpha' })).toEqual([100])
    expect(await store.lookupDurations({ ...INPUT, workdir: 'D:\\Projects\\Beta' })).toEqual([200])
    expect(await store.lookupDurations({ ...INPUT, workdir: 'D:\\Projects\\Gamma' })).toEqual([])
    expect(await store.lookupDurations({ ...INPUT, workdir: 'd:/projects/alpha/' })).toEqual([100])
    expect(await store.lookupDurations({ ...INPUT, command: 'pnpm test', workdir: 'D:\\Projects\\Alpha' })).toEqual([])
  })

  it('拒绝非法输入/耗时; 非法记录不创建文件', async () => {
    const store = makeStore()
    expect(await store.recordSuccess({ ...INPUT, durationMs: Number.NaN })).toEqual({
      recorded: false,
      reason: 'invalid-duration',
    })
    expect(await store.recordSuccess({ ...INPUT, durationMs: -1 })).toEqual({
      recorded: false,
      reason: 'invalid-duration',
    })
    expect(await store.recordSuccess({ ...INPUT, durationMs: Number.POSITIVE_INFINITY })).toEqual({
      recorded: false,
      reason: 'invalid-duration',
    })
    expect(await store.recordSuccess({ ...INPUT, toolName: '', durationMs: 10 })).toEqual({
      recorded: false,
      reason: 'invalid-input',
    })
    expect(await store.lookup({ ...INPUT, command: 123 as never })).toEqual([])
    expect(await exists(filePath)).toBe(false)
  })
})

describe('HistoryStore 窗口、保留天数与设置热更新', () => {
  it('每个指纹只保留当前 sampleWindow 条最近样本', async () => {
    const policy: HistoryPolicy = { sampleWindow: 3, retentionDays: 30 }
    const store = makeStore({ policy })
    for (let duration = 1; duration <= 5; duration += 1) {
      clockNow += 1000
      expect((await store.recordSuccess({ ...INPUT, durationMs: duration })).recorded).toBe(true)
    }
    expect(await store.lookupDurations(INPUT)).toEqual([3, 4, 5])
    const raw = JSON.parse(await readFile(filePath, 'utf8')) as { entries: Record<string, { samples: unknown[] }> }
    expect(Object.values(raw.entries)[0]!.samples).toHaveLength(3)
  })

  it('策略读取器变小时, 下一次查询/写入立即生效', async () => {
    const policy: HistoryPolicy = { sampleWindow: 3, retentionDays: 30 }
    const store = makeStore({ policy })
    for (let duration = 1; duration <= 5; duration += 1) {
      clockNow += 1000
      await store.recordSuccess({ ...INPUT, durationMs: duration })
    }
    policy.sampleWindow = 2
    expect(await store.lookupDurations(INPUT)).toEqual([4, 5])
    clockNow += 1000
    await store.recordSuccess({ ...INPUT, durationMs: 6 })
    expect(await store.lookupDurations(INPUT)).toEqual([5, 6])
    const raw = JSON.parse(await readFile(filePath, 'utf8')) as { entries: Record<string, { samples: unknown[] }> }
    expect(Object.values(raw.entries)[0]!.samples).toHaveLength(2)
  })

  it('按 retentionDays 清理过期样本, 边界时刻仍保留', async () => {
    const store = makeStore({ policy: { sampleWindow: 50, retentionDays: 30 } })
    await store.recordSuccess({ ...INPUT, durationMs: 100 })
    clockNow += 10 * DAY_MS
    await store.recordSuccess({ ...INPUT, durationMs: 200 })
    clockNow += 30 * DAY_MS
    await store.recordSuccess({ ...INPUT, durationMs: 300 })
    // 第一条已过期(40 天); 第二条刚好 30 天仍保留; 第三条新样本.
    expect(await store.lookupDurations(INPUT)).toEqual([200, 300])
    clockNow += DAY_MS
    expect(await store.lookupDurations(INPUT)).toEqual([300])
  })

  it('retentionDays 调小后下一次读取即不再返回旧样本', async () => {
    const policy: HistoryPolicy = { sampleWindow: 50, retentionDays: 30 }
    const store = makeStore({ policy })
    await store.recordSuccess({ ...INPUT, durationMs: 100 })
    clockNow += 10 * DAY_MS
    await store.recordSuccess({ ...INPUT, durationMs: 200 })
    policy.retentionDays = 7
    expect(await store.lookupDurations(INPUT)).toEqual([200])
    clockNow += 1000
    await store.recordSuccess({ ...INPUT, durationMs: 300 })
    const raw = JSON.parse(await readFile(filePath, 'utf8')) as { entries: Record<string, { samples: unknown[] }> }
    expect(Object.values(raw.entries)[0]!.samples).toHaveLength(2)
  })
})

describe('HistoryStore 损坏与异常降级', () => {
  it('损坏 JSON 可安全查询, 下次成功记录会重建账本', async () => {
    await mkdir(dirname(filePath), { recursive: true })
    await writeFile(filePath, '{ this is not valid json', 'utf8')
    const warnings: string[] = []
    const store = makeStore({ warn: message => warnings.push(message) })
    expect(await store.lookup(INPUT)).toEqual([])
    expect(warnings.some(message => /corrupt/.test(message))).toBe(true)

    const result = await store.recordSuccess({ ...INPUT, durationMs: 321 })
    expect(result.recorded).toBe(true)
    expect(await store.lookupDurations(INPUT)).toEqual([321])
    expect(JSON.parse(await readFile(filePath, 'utf8'))).toMatchObject({ version: 1 })
  })

  it('salt/版本非法的文件也会被忽略并可重新学习', async () => {
    await mkdir(dirname(filePath), { recursive: true })
    await writeFile(filePath, JSON.stringify({ version: 1, salt: 'bad', entries: {} }), 'utf8')
    const store = makeStore()
    expect(await store.lookup(INPUT)).toEqual([])
    expect((await store.recordSuccess({ ...INPUT, durationMs: 99 })).recorded).toBe(true)
    expect(await store.lookupDurations(INPUT)).toEqual([99])
  })

  it('超过大小上限的旧文件被忽略, 新写入受上限约束', async () => {
    const maxFileBytes = 800
    await mkdir(dirname(filePath), { recursive: true })
    await writeFile(filePath, 'x'.repeat(maxFileBytes + 100), 'utf8')
    const warnings: string[] = []
    const store = makeStore({ maxFileBytes, warn: message => warnings.push(message) })
    expect(await store.lookup(INPUT)).toEqual([])
    expect(warnings.some(message => /size limit/.test(message))).toBe(true)
    expect((await store.recordSuccess({ ...INPUT, durationMs: 55 })).recorded).toBe(true)
    expect((await stat(filePath)).size).toBeLessThanOrEqual(maxFileBytes)
    expect(await store.lookupDurations(INPUT)).toEqual([55])
  })

  it('文件路径被目录占用时读取为空、写入返回 io-error 而不抛出', async () => {
    await mkdir(filePath, { recursive: true })
    const warnings: string[] = []
    const store = makeStore({ warn: message => warnings.push(message) })
    expect(await store.lookup(INPUT)).toEqual([])
    expect(warnings.some(message => /not a regular file/.test(message))).toBe(true)
    const result = await store.recordSuccess({ ...INPUT, durationMs: 10 })
    expect(result).toEqual({ recorded: false, reason: 'io-error' })
    expect(warnings.some(message => /write failed/.test(message))).toBe(true)
    expect((await readdir(dirname(filePath))).filter(name => name.endsWith('.tmp'))).toEqual([])
  })
})

describe('HistoryStore 并发与总上限', () => {
  it('同一实例 25 个并发记录不丢样本, 不残留临时文件', async () => {
    const store = makeStore({ policy: { sampleWindow: 100, retentionDays: 30 } })
    const results = await Promise.all(
      Array.from({ length: 25 }, (_, index) => store.recordSuccess({ ...INPUT, durationMs: index + 1 })),
    )
    expect(results.every(result => result.recorded)).toBe(true)
    expect(results.every(result => result.fingerprint === results[0]!.fingerprint)).toBe(true)
    expect((await store.lookupDurations(INPUT)).sort((left, right) => left - right))
      .toEqual(Array.from({ length: 25 }, (_, index) => index + 1))
    expect((await readdir(dirname(filePath))).filter(name => name.endsWith('.tmp'))).toEqual([])
    const raw = JSON.parse(await readFile(filePath, 'utf8')) as { entries: Record<string, { samples: unknown[] }> }
    expect(Object.values(raw.entries)[0]!.samples).toHaveLength(25)
    expect(await readdir(dirname(filePath))).toEqual(['history.json'])
  })

  it('两个实例同路径并发写入也不丢样本', async () => {
    const policy = { sampleWindow: 100, retentionDays: 30 }
    const first = makeStore({ policy })
    const second = makeStore({ policy })
    await Promise.all([
      ...Array.from({ length: 10 }, (_, index) => first.recordSuccess({ ...INPUT, durationMs: index + 1 })),
      ...Array.from({ length: 10 }, (_, index) => second.recordSuccess({ ...INPUT, durationMs: index + 11 })),
    ])
    expect((await first.lookupDurations(INPUT)).sort((left, right) => left - right))
      .toEqual(Array.from({ length: 20 }, (_, index) => index + 1))
  })

  it('条目数超过 maxEntries 时丢弃最久未更新的指纹', async () => {
    const store = makeStore({ policy: { sampleWindow: 10, retentionDays: 30 }, maxEntries: 3 })
    for (let index = 1; index <= 5; index += 1) {
      clockNow += 1000
      const result = await store.recordSuccess({ ...INPUT, command: `command-${index}`, durationMs: index })
      expect(result.recorded).toBe(true)
    }
    const raw = JSON.parse(await readFile(filePath, 'utf8')) as { entries: Record<string, unknown> }
    expect(Object.keys(raw.entries)).toHaveLength(3)
    const found = await Promise.all(
      [1, 2, 3, 4, 5].map(index => store.lookupDurations({ ...INPUT, command: `command-${index}` })),
    )
    expect(found.slice(0, 2)).toEqual([[], []])
    expect(found.slice(2)).toEqual([[3], [4], [5]])
  })

  it('文件大小超过 maxFileBytes 时按策略裁掉旧样本/旧条目并保留最新样本', async () => {
    const maxFileBytes = 900
    const store = makeStore({ policy: { sampleWindow: 100, retentionDays: 30 }, maxFileBytes })
    for (let index = 1; index <= 40; index += 1) {
      clockNow += 1000
      expect((await store.recordSuccess({ ...INPUT, durationMs: index * 100 })).recorded).toBe(true)
      expect((await stat(filePath)).size).toBeLessThanOrEqual(maxFileBytes)
    }
    const durations = await store.lookupDurations(INPUT)
    expect(durations.length).toBeGreaterThan(0)
    expect(durations.length).toBeLessThan(40)
    expect(durations.at(-1)).toBe(4000)
    expect(durations).toEqual([...durations].sort((left, right) => left - right))
  })

  it('固定的默认安全上限存在且足够宽松', () => {
    expect(MAX_HISTORY_ENTRIES).toBe(2_000)
    expect(MAX_HISTORY_FILE_BYTES).toBe(2 * 1024 * 1024)
    expect(MAX_SAMPLES_PER_FINGERPRINT).toBe(5_000)
    const store = makeStore()
    expect(store.filePath).toBe(filePath)
  })
})
