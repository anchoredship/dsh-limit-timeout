/**
 * Host 与 Client 共享的标识, 字段名, 默认值与解码逻辑. 两侧都从这里导入,
 * 避免各自复制字符串常量.
 * @module dsh-eta-guard/shared
 */

/** 插件标识: settings namespace, patch row id 与 client 注册 id 三者一致. */
export const PLUGIN_ID = 'dsh-eta-guard'

/** 全局默认允许等待上限 (毫秒) 的字段名. */
export const DEFAULT_LIMIT_FIELD = 'defaultLimitMs'

/** 硬天花板 (毫秒) 的字段名: 会话提升也不可超越. */
export const HARD_LIMIT_FIELD = 'hardLimitMs'

/** 是否允许模型在会话中申请提升的字段名. */
export const ALLOW_ESCALATION_FIELD = 'allowEscalation'

/** job_output 的 wait 是否必须显式给出 timeout_ms 的字段名. */
export const REQUIRE_EXPLICIT_JOB_WAIT_FIELD = 'requireExplicitJobWaitMs'

/** 是否屏蔽重复工具调用提醒注入的字段名. */
export const SUPPRESS_REPEAT_REMINDER_FIELD = 'suppressRepeatToolReminders'

/** 是否启用 ETA 守护的字段名. */
export const ENABLED_FIELD = 'enabled'

/** 告警线中 factor × E 的字段名. */
export const FACTOR_FIELD = 'factor'

/** 估算耗时 E 采用的样本统计量字段名. */
export const ESTIMATE_STAT_FIELD = 'estimateStat'

/** 最少成功样本数字段名. */
export const MIN_SAMPLES_FIELD = 'minSamples'

/** 尾部安全线中 tailFactor × p95 的字段名. */
export const TAIL_FACTOR_FIELD = 'tailFactor'

/** 告警线下限字段名. */
export const MIN_ESTIMATE_MS_FIELD = 'minEstimateMs'

/** 告警线上限字段名. */
export const MAX_BUDGET_MS_FIELD = 'maxBudgetMs'

/** 每个指纹保留的最近成功样本数字段名. */
export const SAMPLE_WINDOW_FIELD = 'sampleWindow'

/** 历史样本过期天数字段名. */
export const RETENTION_DAYS_FIELD = 'retentionDays'

/** 上限字段允许的最小值 (1 秒): 再小会让工具调用失去意义. */
export const MIN_LIMIT_MS = 1_000

/** 上限字段允许的最大值 (24 小时): 防止误填造成实质上的无限等待. */
export const MAX_LIMIT_MS = 86_400_000

/** 全局默认等待上限: 2 分钟. */
export const DEFAULT_LIMIT_MS = 120_000

/** 硬天花板默认值: 30 分钟. */
export const DEFAULT_HARD_LIMIT_MS = 1_800_000

/** 估算耗时 E 支持的统计量. */
export const VALID_ESTIMATE_STATS = ['median', 'p90', 'p95'] as const

/** 估算耗时 E 的统计量类型. */
export type EstimateStat = (typeof VALID_ESTIMATE_STATS)[number]

/** 默认开启 ETA 守护. */
export const DEFAULT_ENABLED = true

/** 默认告警系数 factor. */
export const DEFAULT_FACTOR = 3

/** 默认估算统计量. */
export const DEFAULT_ESTIMATE_STAT: EstimateStat = 'median'

/** 默认最少成功样本数. */
export const DEFAULT_MIN_SAMPLES = 3

/** 默认尾部安全系数. */
export const DEFAULT_TAIL_FACTOR = 1.5

/** 默认告警线下限 (5 秒). */
export const DEFAULT_MIN_ESTIMATE_MS = 5_000

/** 默认告警线上限 (30 分钟). */
export const DEFAULT_MAX_BUDGET_MS = 1_800_000

/** 默认每个指纹保留的成功样本数. */
export const DEFAULT_SAMPLE_WINDOW = 50

/** 默认历史样本保留天数. */
export const DEFAULT_RETENTION_DAYS = 30

/** settings namespace 的字段集合. */
export interface LimitTimeoutSettings {
  /** 全局默认允许等待上限 (毫秒). */
  defaultLimitMs: number
  /** 硬天花板 (毫秒): 模型申请提升也不可超越. */
  hardLimitMs: number
  /** 是否允许模型通过 request_wait_extension 申请会话级提升. */
  allowEscalation: boolean
  /** 为 true 时 job_output 的 wait 必须显式给出 timeout_ms, 否则拒绝. */
  requireExplicitJobWaitMs: boolean
  /** 为 true 时从模型请求中移除 repeat-tool-reminder 注入的重复调用提醒. */
  suppressRepeatToolReminders: boolean
  /** 是否启用 ETA 守护 (记录历史耗时并应用估算阈值). */
  enabled: boolean
  /** 告警线 = max(factor × E, tailFactor × p95) 的 factor. */
  factor: number
  /** 从成功样本里取哪个统计量作为 E. */
  estimateStat: EstimateStat
  /** 达到多少条成功样本后才进行估算与约束. */
  minSamples: number
  /** 尾部安全线系数; 0 表示忽略尾部项. */
  tailFactor: number
  /** 估算阈值的下限 (毫秒). */
  minEstimateMs: number
  /** 估算阈值的上限 (毫秒). */
  maxBudgetMs: number
  /** 每个指纹保留的最近成功样本数. */
  sampleWindow: number
  /** 历史样本过期天数. */
  retentionDays: number
}

/** 未注册 settings namespace 或用户未保存过时的生效值. */
export const DEFAULT_SETTINGS: LimitTimeoutSettings = {
  defaultLimitMs: DEFAULT_LIMIT_MS,
  hardLimitMs: DEFAULT_HARD_LIMIT_MS,
  allowEscalation: true,
  requireExplicitJobWaitMs: false,
  suppressRepeatToolReminders: false,
  enabled: DEFAULT_ENABLED,
  factor: DEFAULT_FACTOR,
  estimateStat: DEFAULT_ESTIMATE_STAT,
  minSamples: DEFAULT_MIN_SAMPLES,
  tailFactor: DEFAULT_TAIL_FACTOR,
  minEstimateMs: DEFAULT_MIN_ESTIMATE_MS,
  maxBudgetMs: DEFAULT_MAX_BUDGET_MS,
  sampleWindow: DEFAULT_SAMPLE_WINDOW,
  retentionDays: DEFAULT_RETENTION_DAYS,
}

/** 上限字段的合法取值域 (schemastery schema 与解码共用). */
export function isValidLimit(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
    && value >= MIN_LIMIT_MS && value <= MAX_LIMIT_MS
}

/** 是否为有限数值. */
export function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

/** 是否为不少于给定下界的整数. */
export function isIntegerAtLeast(value: unknown, minimum: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= minimum
}

/** 是否为合法的 estimateStat 枚举值. */
export function isEstimateStat(value: unknown): value is EstimateStat {
  return typeof value === 'string' && (VALID_ESTIMATE_STATS as readonly string[]).includes(value)
}

/**
 * 把 Client 从 Host 拿到的未知 section 结构解码为类型化配置. 缺字段或非法
 * 字段回退默认值, 整体不是对象时返回 undefined.
 * @param section - Host settings 返回的未知结构.
 * @returns 解码后的配置, 或 undefined.
 */
export function decodeLimitTimeoutSettings(section: unknown): LimitTimeoutSettings | undefined {
  if (typeof section !== 'object' || section === null) return undefined
  const record = section as Record<string, unknown>
  const defaultLimitMs = record[DEFAULT_LIMIT_FIELD]
  const hardLimitMs = record[HARD_LIMIT_FIELD]
  const allowEscalation = record[ALLOW_ESCALATION_FIELD]
  const requireExplicitJobWaitMs = record[REQUIRE_EXPLICIT_JOB_WAIT_FIELD]
  const suppressRepeatToolReminders = record[SUPPRESS_REPEAT_REMINDER_FIELD]
  const enabled = record[ENABLED_FIELD]
  const factor = record[FACTOR_FIELD]
  const estimateStat = record[ESTIMATE_STAT_FIELD]
  const minSamples = record[MIN_SAMPLES_FIELD]
  const tailFactor = record[TAIL_FACTOR_FIELD]
  const minEstimateMs = record[MIN_ESTIMATE_MS_FIELD]
  const maxBudgetMs = record[MAX_BUDGET_MS_FIELD]
  const sampleWindow = record[SAMPLE_WINDOW_FIELD]
  const retentionDays = record[RETENTION_DAYS_FIELD]
  return {
    defaultLimitMs: isValidLimit(defaultLimitMs) ? defaultLimitMs : DEFAULT_LIMIT_MS,
    hardLimitMs: isValidLimit(hardLimitMs) ? hardLimitMs : DEFAULT_HARD_LIMIT_MS,
    allowEscalation: typeof allowEscalation === 'boolean' ? allowEscalation : true,
    requireExplicitJobWaitMs: typeof requireExplicitJobWaitMs === 'boolean'
      ? requireExplicitJobWaitMs
      : false,
    suppressRepeatToolReminders: typeof suppressRepeatToolReminders === 'boolean'
      ? suppressRepeatToolReminders
      : false,
    enabled: typeof enabled === 'boolean' ? enabled : DEFAULT_ENABLED,
    factor: isFiniteNumber(factor) && factor > 0 ? factor : DEFAULT_FACTOR,
    estimateStat: isEstimateStat(estimateStat) ? estimateStat : DEFAULT_ESTIMATE_STAT,
    minSamples: isIntegerAtLeast(minSamples, 1) ? minSamples : DEFAULT_MIN_SAMPLES,
    tailFactor: isFiniteNumber(tailFactor) && tailFactor >= 0 ? tailFactor : DEFAULT_TAIL_FACTOR,
    minEstimateMs: isIntegerAtLeast(minEstimateMs, 0) ? minEstimateMs : DEFAULT_MIN_ESTIMATE_MS,
    maxBudgetMs: isIntegerAtLeast(maxBudgetMs, 1) ? maxBudgetMs : DEFAULT_MAX_BUDGET_MS,
    sampleWindow: isIntegerAtLeast(sampleWindow, 1) ? sampleWindow : DEFAULT_SAMPLE_WINDOW,
    retentionDays: isIntegerAtLeast(retentionDays, 1) ? retentionDays : DEFAULT_RETENTION_DAYS,
  }
}
