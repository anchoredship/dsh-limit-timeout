/**
 * ETA 历史账本: 加盐指纹、有界样本存储、过期清理与原子写入.
 *
 * 文件只保存随机 salt、加盐 HMAC 指纹、耗时和采集时间, 不保存命令原文、workdir、
 * stdout/stderr、凭据或任何输出内容. 读取/解析失败一律降级为空账本, 不阻塞工具执行.
 * @module dsh-eta-guard/history
 */

import { createHmac, randomBytes } from 'node:crypto'
import { mkdir, open, readFile, rename, rm, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, posix, resolve, win32 } from 'node:path'
import { DEFAULT_RETENTION_DAYS, DEFAULT_SAMPLE_WINDOW } from './shared.ts'

/** 磁盘/内存账本格式版本. */
export const HISTORY_VERSION = 1

/** 账本文件名. */
export const HISTORY_FILE_NAME = 'history.json'

/** DSH_HOME 下的插件自有目录名. */
export const HISTORY_DIRECTORY_NAME = 'eta-guard'

/** 整个账本容纳的指纹条目上限 (固定异常保护). */
export const MAX_HISTORY_ENTRIES = 2_000

/** 账本文件大小上限: 2 MiB (固定异常保护). */
export const MAX_HISTORY_FILE_BYTES = 2 * 1024 * 1024

/** 单个指纹的有效样本窗口上限 (固定异常保护; 配置更大时也只保留这么多). */
export const MAX_SAMPLES_PER_FINGERPRINT = 5_000

/** 随机 salt 的字节数. */
export const SALT_BYTES = 32

const DAY_MS = 86_400_000
const SALT_PATTERN = /^[A-Za-z0-9_-]{32,128}$/
const FINGERPRINT_KEY_PATTERN = /^[^\s:]+:[0-9a-f]{64}$/

/** 一条成功耗时样本. */
export interface DurationSample {
  /** 实际耗时 (毫秒整数). */
  durationMs: number
  /** 采集时间 (epoch 毫秒整数). */
  timestamp: number
}

/** 一个指纹的样本集合, 按时间升序保存. */
export interface HistoryEntry {
  samples: DurationSample[]
}

/** history.json 的完整结构. */
export interface HistoryFile {
  version: typeof HISTORY_VERSION
  /** 随机生成并持久化的 HMAC salt (base64url). */
  salt: string
  /** fingerprint → 该指纹的有界样本. */
  entries: Record<string, HistoryEntry>
}

/** 打分/采集成功样本所需的输入. */
export interface FingerprintInput {
  /** 工具名, 例如 pwsh / bash. */
  toolName: string
  /** 原生命令文本; 只在内存中用于指纹, 不落盘. */
  command: string
  /** 生效的绝对工作目录; 只在内存中用于指纹, 不落盘. */
  workdir: string
}

/** 样本窗口与过期策略; 可来自插件当前的实时配置. */
export interface HistoryPolicy {
  /** 每个指纹保留的最近成功样本数 (会被固定安全上限截断). */
  sampleWindow: number
  /** 样本保留天数. */
  retentionDays: number
}

/** 写入一条成功耗时的输入. */
export interface RecordSuccessInput extends FingerprintInput {
  /** 本次命令的成功耗时 (毫秒). 非有限或负数会被拒绝. */
  durationMs: number
}

/** 一次写入的结果; 正常工具执行不应因这里的失败而中断. */
export interface RecordSuccessResult {
  recorded: boolean
  fingerprint?: string
  reason?: 'invalid-input' | 'invalid-duration' | 'io-error'
}

/** HistoryStore 的构造选项. */
export interface HistoryStoreOptions {
  /** history.json 的绝对/相对路径. */
  filePath: string
  /** 当前策略或策略读取函数; 每次 lookup/record 都会重新取, 使设置热更新生效. */
  policy: HistoryPolicy | (() => HistoryPolicy)
  /** 可注入时钟 (epoch 毫秒); 默认 Date.now. */
  now?: () => number
  /** 总条目上限; 默认 MAX_HISTORY_ENTRIES. */
  maxEntries?: number
  /** 文件大小上限 (UTF-8 字节); 默认 MAX_HISTORY_FILE_BYTES. */
  maxFileBytes?: number
  /** 读取损坏/写入失败时的可选诊断回调; 不接收命令内容. */
  warn?: (message: string) => void
}

/**
 * 解析默认账本路径: 优先 `$DSH_HOME/eta-guard/history.json`,
 * 未设置 DSH_HOME 时退回 `~/.dsh/eta-guard/history.json`.
 * @param env - 环境变量来源 (默认 process.env).
 * @param homeDirectory - 用户主目录 (默认 os.homedir()).
 * @returns history.json 路径.
 */
export function defaultHistoryPath(
  env: NodeJS.ProcessEnv = process.env,
  homeDirectory: string = homedir(),
): string {
  const configured = typeof env.DSH_HOME === 'string' ? env.DSH_HOME.trim() : ''
  const base = configured.length > 0 ? configured : join(homeDirectory, '.dsh')
  return join(base, HISTORY_DIRECTORY_NAME, HISTORY_FILE_NAME)
}

/**
 * 规范化命令: 统一 CRLF/CR 为 LF, 移除外层首尾空白与 BOM.
 * 不折叠内部空白、不删除/改写引号内容或任何语义字符.
 * @param command - 原生命令.
 * @returns 规范化后的命令 (仅用于内存指纹计算).
 */
export function normalizeCommand(command: string): string {
  if (typeof command !== 'string') throw new TypeError('command must be a string')
  return command.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim()
}

/**
 * 规范化 workdir 以便同一目录的不同写法得到同一指纹.
 * Windows 盘符/UNC 路径: 统一分隔符、normpath、去尾斜杠并在大小写不敏感平台语义下转小写;
 * 其他路径保持大小写 (POSIX 区分大小写) 且只做 normpath/去尾斜杠.
 * @param workdir - 调用方解析后的生效工作目录.
 * @returns 规范化后的 workdir (仅用于内存指纹计算).
 */
export function normalizeWorkdir(workdir: string): string {
  if (typeof workdir !== 'string') throw new TypeError('workdir must be a string')
  if (workdir.length === 0) return ''
  const windowsStyle = /^[A-Za-z]:[\\/]/.test(workdir) || workdir.startsWith('\\\\') || workdir.startsWith('//')
  if (windowsStyle) {
    let normalized = win32.normalize(workdir).replace(/\\/g, '/')
    if (normalized.length > 3) normalized = normalized.replace(/\/+$/, '')
    return normalized.toLowerCase()
  }
  const normalized = posix.normalize(workdir)
  return normalized.length > 1 ? normalized.replace(/\/+$/, '') : normalized
}

/**
 * 计算加盐命令指纹: `toolName:HMAC-SHA256(salt, normalizedCommand + "\n" + normalizedWorkdir)`.
 * 命令/workdir 只在此内存函数里参与 HMAC, 不进入结果或持久化数据.
 * @param input - 工具名、命令、workdir 与账本 salt.
 * @returns 可持久化的不透明指纹字符串.
 */
export function commandFingerprint(input: FingerprintInput & { salt: string }): string {
  const toolName = typeof input.toolName === 'string' ? input.toolName.trim() : ''
  if (toolName.length === 0 || /[\s:]/.test(toolName)) {
    throw new TypeError('toolName must be a non-empty tool identifier without whitespace or colons')
  }
  if (typeof input.salt !== 'string' || input.salt.length === 0) {
    throw new TypeError('salt must be a non-empty string')
  }
  const digest = createHmac('sha256', input.salt)
    .update(normalizeCommand(input.command))
    .update('\n')
    .update(normalizeWorkdir(input.workdir))
    .digest('hex')
  return `${toolName}:${digest}`
}

/** 建立带新随机 salt 的空账本. */
function freshHistory(): HistoryFile {
  return {
    version: HISTORY_VERSION,
    salt: randomBytes(SALT_BYTES).toString('base64url'),
    entries: {},
  }
}

/** 是否普通对象. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** 读取时允许的耗时整数. */
function isStoredDuration(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
    && Number.isInteger(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER
}

/** 读取时允许的时间戳整数. */
function isStoredTimestamp(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
    && Number.isInteger(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER
}

/** 清洗样本数组: 只保留结构合法且数值合法的样本, 按时间升序并遵守单指纹窗口上限. */
function sanitizeSamples(value: unknown): DurationSample[] {
  if (!Array.isArray(value)) return []
  const samples: DurationSample[] = []
  for (const item of value) {
    if (!isRecord(item) || !isStoredDuration(item.durationMs) || !isStoredTimestamp(item.timestamp)) continue
    samples.push({ durationMs: item.durationMs, timestamp: item.timestamp })
  }
  samples.sort((left, right) => left.timestamp - right.timestamp)
  return samples.slice(-MAX_SAMPLES_PER_FINGERPRINT)
}

/**
 * 解析并校验 history.json 文本. 顶层损坏返回 undefined; 个别坏条目会被丢弃.
 * @param raw - 文件原文.
 * @returns 清洗后的账本, 或无法恢复的损坏标记 undefined.
 */
export function parseHistoryFile(raw: string): HistoryFile | undefined {
  if (typeof raw !== 'string' || raw.length > MAX_HISTORY_FILE_BYTES) return undefined
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return undefined
  }
  if (!isRecord(parsed) || parsed.version !== HISTORY_VERSION) return undefined
  if (typeof parsed.salt !== 'string' || !SALT_PATTERN.test(parsed.salt)) return undefined
  if (!isRecord(parsed.entries)) return undefined
  const entries: Record<string, HistoryEntry> = {}
  let count = 0
  for (const [key, value] of Object.entries(parsed.entries)) {
    if (count >= MAX_HISTORY_ENTRIES) break
    if (!FINGERPRINT_KEY_PATTERN.test(key) || !isRecord(value)) continue
    const samples = sanitizeSamples(value.samples)
    if (samples.length === 0) continue
    entries[key] = { samples }
    count += 1
  }
  return { version: HISTORY_VERSION, salt: parsed.salt, entries }
}

/** 读取账本; 文件不存在、过大、损坏或 IO 失败时降级为空账本 (带新 salt). */
async function loadHistoryFile(
  filePath: string,
  maxFileBytes: number,
  warn: (message: string) => void,
): Promise<HistoryFile> {
  let info
  try {
    info = await stat(filePath)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException | undefined)?.code
    if (code !== 'ENOENT') warn(`history unavailable; starting empty (${code ?? 'read-error'})`)
    return freshHistory()
  }
  if (!info.isFile()) {
    warn('history path is not a regular file; starting empty')
    return freshHistory()
  }
  if (info.size > maxFileBytes) {
    warn('history file exceeds the size limit; ignoring it and starting empty')
    return freshHistory()
  }
  let raw: string
  try {
    raw = await readFile(filePath, 'utf8')
  } catch (error) {
    const code = (error as NodeJS.ErrnoException | undefined)?.code
    warn(`history read failed; starting empty (${code ?? 'read-error'})`)
    return freshHistory()
  }
  const parsed = parseHistoryFile(raw)
  if (parsed === undefined) {
    warn('history file is corrupt; ignoring it and starting empty')
    return freshHistory()
  }
  return parsed
}

/** 规范化策略: 配置非法或过大时按固定上限保护. */
function effectivePolicy(policy: HistoryPolicy): { sampleWindow: number; retentionDays: number } {
  const sampleWindow = Number.isFinite(policy.sampleWindow)
    ? Math.max(1, Math.min(MAX_SAMPLES_PER_FINGERPRINT, Math.floor(policy.sampleWindow)))
    : DEFAULT_SAMPLE_WINDOW
  const retentionDays = Number.isFinite(policy.retentionDays)
    ? Math.max(1, Math.floor(policy.retentionDays))
    : DEFAULT_RETENTION_DAYS
  return { sampleWindow, retentionDays }
}

/** 对单个指纹的样本应用时间截断、排序与窗口裁剪. */
function pruneSamples(
  samples: readonly DurationSample[],
  sampleWindow: number,
  retentionDays: number,
  now: number,
): DurationSample[] {
  const cutoff = now - retentionDays * DAY_MS
  return samples
    .filter(sample => sample.timestamp >= cutoff)
    .slice()
    .sort((left, right) => left.timestamp - right.timestamp)
    .slice(-sampleWindow)
    .map(sample => ({ ...sample }))
}

/** 对全部条目应用当前策略. */
function pruneByPolicy(
  state: HistoryFile,
  sampleWindow: number,
  retentionDays: number,
  now: number,
): HistoryFile {
  const entries: Record<string, HistoryEntry> = {}
  for (const [fingerprint, entry] of Object.entries(state.entries)) {
    const samples = pruneSamples(entry.samples, sampleWindow, retentionDays, now)
    if (samples.length > 0) entries[fingerprint] = { samples }
  }
  return { version: HISTORY_VERSION, salt: state.salt, entries }
}

/** 条目最近一次样本的时间 (无样本时 0). */
function latestTimestamp(entry: HistoryEntry): number {
  return entry.samples.length === 0 ? 0 : entry.samples[entry.samples.length - 1]!.timestamp
}

/** 紧凑序列化 (末尾换行). */
function serializeHistory(state: HistoryFile): string {
  return `${JSON.stringify(state)}\n`
}

/** UTF-8 字节数. */
function byteLength(text: string): number {
  return Buffer.byteLength(text, 'utf8')
}

/**
 * 应用总条目与文件大小上限. 超出时优先丢弃最久未更新的整条指纹;
 * 若仅最新的一条本身就超限, 再从它最旧的样本开始裁到上限内.
 */
function enforceHistoryCaps(
  state: HistoryFile,
  sampleWindow: number,
  retentionDays: number,
  now: number,
  maxEntries: number,
  maxFileBytes: number,
): HistoryFile {
  const pruned = pruneByPolicy(state, sampleWindow, retentionDays, now)
  const all = Object.entries(pruned.entries)
  if (all.length > maxEntries) {
    all.sort((left, right) => latestTimestamp(left[1]) - latestTimestamp(right[1])
      || left[0].localeCompare(right[0]))
    for (let index = 0; index < all.length - maxEntries; index += 1) {
      delete pruned.entries[all[index]![0]]
    }
  }
  if (byteLength(serializeHistory(pruned)) <= maxFileBytes) return pruned

  const ordered = Object.entries(pruned.entries)
    .sort((left, right) => latestTimestamp(right[1]) - latestTimestamp(left[1])
      || left[0].localeCompare(right[0]))
  if (ordered.length === 0) return pruned
  const build = (count: number, firstSamples?: DurationSample[]): HistoryFile => {
    const entries: Record<string, HistoryEntry> = {}
    for (let index = 0; index < count; index += 1) {
      const [fingerprint, entry] = ordered[index]!
      entries[fingerprint] = {
        samples: index === 0 && firstSamples !== undefined ? firstSamples : entry.samples,
      }
    }
    return { version: HISTORY_VERSION, salt: pruned.salt, entries }
  }

  // 尽量保留更多“最近更新”的条目.
  let low = 1
  let high = ordered.length
  let best = 0
  while (low <= high) {
    const middle = Math.floor((low + high) / 2)
    if (byteLength(serializeHistory(build(middle))) <= maxFileBytes) {
      best = middle
      low = middle + 1
    } else {
      high = middle - 1
    }
  }
  if (best > 0) return build(best)

  // 连最新一条都超限: 从它最旧的样本开始裁掉, 保留最新的学习数据.
  const newest = ordered[0]![1].samples.slice()
  while (newest.length > 0) {
    const candidate = build(1, newest)
    if (byteLength(serializeHistory(candidate)) <= maxFileBytes) return candidate
    newest.shift()
  }
  return { version: HISTORY_VERSION, salt: pruned.salt, entries: {} }
}

/** 在同一目录写临时文件, fsync 后原子替换目标文件. */
async function writeHistoryFileAtomic(filePath: string, text: string): Promise<void> {
  await mkdir(dirname(filePath), { recursive: true })
  const temporaryPath = `${filePath}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`
  let handle: Awaited<ReturnType<typeof open>> | undefined
  try {
    handle = await open(temporaryPath, 'wx', 0o600)
    await handle.writeFile(text, 'utf8')
    await handle.sync()
    await handle.close()
    handle = undefined
    await rename(temporaryPath, filePath)
  } catch (error) {
    if (handle !== undefined) await handle.close().catch(() => {})
    await rm(temporaryPath, { force: true }).catch(() => {})
    throw error
  }
}

/** 同一路径的写操作队列; 同一进程内并发 recordSuccess 串行化, 不丢样本. */
const pathLocks = new Map<string, Promise<void>>()

/** 在一个路径的互斥队列里执行任务. */
async function withPathLock<T>(key: string, task: () => Promise<T>): Promise<T> {
  const previous = pathLocks.get(key) ?? Promise.resolve()
  const run = previous.then(task, task)
  const guard = run.then(() => undefined, () => undefined)
  pathLocks.set(key, guard)
  try {
    return await run
  } finally {
    if (pathLocks.get(key) === guard) pathLocks.delete(key)
  }
}

/** 输入是否是可用于指纹的普通字符串组合. */
function isValidInput(input: FingerprintInput): boolean {
  return typeof input === 'object' && input !== null
    && typeof input.toolName === 'string' && input.toolName.trim().length > 0
    && typeof input.command === 'string' && typeof input.workdir === 'string'
}

/**
 * 文件支撑的 ETA 历史账本. 方法在失败时不会把命令内容带出或阻塞调用方:
 * `lookup` 出错返回空数组, `recordSuccess` 出错返回 `{recorded:false}`.
 */
export class HistoryStore {
  private readonly absolutePath: string
  private readonly policy: HistoryPolicy | (() => HistoryPolicy)
  private readonly clock: () => number
  private readonly maxEntries: number
  private readonly maxFileBytes: number
  private readonly warn: (message: string) => void

  /**
   * @param options - 路径、当前策略读取器、时钟与上限.
   */
  constructor(options: HistoryStoreOptions) {
    if (typeof options.filePath !== 'string' || options.filePath.trim().length === 0) {
      throw new TypeError('HistoryStore requires a non-empty filePath')
    }
    this.absolutePath = resolve(options.filePath)
    this.policy = options.policy
    this.clock = options.now ?? (() => Date.now())
    this.maxEntries = Math.max(1, Math.floor(options.maxEntries ?? MAX_HISTORY_ENTRIES))
    this.maxFileBytes = Math.max(512, Math.floor(options.maxFileBytes ?? MAX_HISTORY_FILE_BYTES))
    this.warn = options.warn ?? (() => {})
  }

  /** 账本的绝对路径 (不含命令内容). */
  get filePath(): string {
    return this.absolutePath
  }

  /** 读当前策略; 每次操作重新读取以响应设置热更新. */
  private currentPolicy(): { sampleWindow: number; retentionDays: number } {
    const raw = typeof this.policy === 'function' ? this.policy() : this.policy
    return effectivePolicy(raw)
  }

  /** 取当前整数毫秒时钟. */
  private nowMs(): number {
    const raw = this.clock()
    return Number.isFinite(raw) ? Math.floor(raw) : Date.now()
  }

  /**
   * 查询某指纹当前有效样本 (已应用当前窗口与保留天数, 时间升序).
   * 读取失败/文件损坏/不存在都返回空数组, 不抛出.
   * @param input - 工具名、命令、workdir.
   * @returns 样本副本; 无历史时为空数组.
   */
  async lookup(input: FingerprintInput): Promise<DurationSample[]> {
    if (!isValidInput(input)) return []
    try {
      const { sampleWindow, retentionDays } = this.currentPolicy()
      const now = this.nowMs()
      const state = await loadHistoryFile(this.absolutePath, this.maxFileBytes, this.warn)
      let fingerprint: string
      try {
        fingerprint = commandFingerprint({ ...input, salt: state.salt })
      } catch {
        return []
      }
      const entry = state.entries[fingerprint]
      if (entry === undefined) return []
      return pruneSamples(entry.samples, sampleWindow, retentionDays, now)
    } catch {
      this.warn('history lookup failed; returning no samples')
      return []
    }
  }

  /**
   * 查询当前有效样本的耗时数字数组 (方便直接交给 estimator).
   * @param input - 工具名、命令、workdir.
   * @returns 耗时毫秒数组, 时间升序; 读取失败为空数组.
   */
  async lookupDurations(input: FingerprintInput): Promise<number[]> {
    return (await this.lookup(input)).map(sample => sample.durationMs)
  }

  /**
   * 记录一条成功耗时. 同一进程内并发调用会串行化, 不丢样本.
   * 读损坏文件时重新开始学习; 写出失败返回 `{recorded:false, reason:'io-error'}`.
   * @param input - 工具名、命令、workdir 与成功耗时.
   * @returns 是否写入以及写入的指纹.
   */
  async recordSuccess(input: RecordSuccessInput): Promise<RecordSuccessResult> {
    if (!isValidInput(input)) {
      return { recorded: false, reason: 'invalid-input' }
    }
    if (typeof input.durationMs !== 'number' || !Number.isFinite(input.durationMs)
      || input.durationMs < 0 || input.durationMs > Number.MAX_SAFE_INTEGER) {
      return { recorded: false, reason: 'invalid-duration' }
    }
    const durationMs = Math.round(input.durationMs)
    return withPathLock(this.absolutePath, async (): Promise<RecordSuccessResult> => {
      try {
        const { sampleWindow, retentionDays } = this.currentPolicy()
        const now = this.nowMs()
        const state = await loadHistoryFile(this.absolutePath, this.maxFileBytes, this.warn)
        let fingerprint: string
        try {
          fingerprint = commandFingerprint({ ...input, salt: state.salt })
        } catch {
          return { recorded: false, reason: 'invalid-input' }
        }
        const pruned = pruneByPolicy(state, sampleWindow, retentionDays, now)
        const previous = pruned.entries[fingerprint]?.samples ?? []
        const samples = pruneSamples(
          [...previous, { durationMs, timestamp: now }],
          sampleWindow,
          retentionDays,
          now,
        )
        const next = pruneByPolicy(
          { version: HISTORY_VERSION, salt: state.salt, entries: { ...pruned.entries, [fingerprint]: { samples } } },
          sampleWindow,
          retentionDays,
          now,
        )
        const bounded = enforceHistoryCaps(next, sampleWindow, retentionDays, now, this.maxEntries, this.maxFileBytes)
        const text = serializeHistory(bounded)
        if (byteLength(text) > this.maxFileBytes) {
          throw new Error('history exceeds the configured file size limit')
        }
        await writeHistoryFileAtomic(this.absolutePath, text)
        return { recorded: true, fingerprint }
      } catch (error) {
        const code = (error as NodeJS.ErrnoException | undefined)?.code
        this.warn(`history write failed; sample not recorded (${code ?? (error instanceof Error ? error.message : 'write-error')})`)
        return { recorded: false, reason: 'io-error' }
      }
    })
  }
}
