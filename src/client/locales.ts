/** `dsh-eta-guard` 插件页配置卡片的文案. */
import type { SettingsFormLabels } from '@deepseek-ai/dsh-client-ui-primitives'
import { PLUGIN_ID } from '../shared.ts'

/** 本插件字典的命名空间, 与包名一致. */
export const NS = PLUGIN_ID

/** 本插件用到的文案键. */
export type LimitTimeoutKey =
  | 'description'
  | 'defaultLimit' | 'defaultLimitHint'
  | 'hardLimit' | 'hardLimitHint'
  | 'allowEscalation' | 'allowEscalationHint'
  | 'requireExplicitJobWait' | 'requireExplicitJobWaitHint'
  | 'suppressRepeatReminder' | 'suppressRepeatReminderHint'
  | 'etaSectionTitle'
  | 'enabled' | 'enabledHint'
  | 'factor' | 'factorHint'
  | 'estimateStat' | 'estimateStatHint'
  | 'statMedian' | 'statP90' | 'statP95'
  | 'minSamples' | 'minSamplesHint'
  | 'tailFactor' | 'tailFactorHint'
  | 'minEstimateMs' | 'minEstimateMsHint'
  | 'maxBudgetMs' | 'maxBudgetMsHint'
  | 'sampleWindow' | 'sampleWindowHint'
  | 'retentionDays' | 'retentionDaysHint'
  | 'overridden' | 'reset'
  | 'invalidNumber' | 'invalidPositiveNumber' | 'invalidNonNegativeNumber'
  | 'invalidPositiveInteger' | 'invalidNonNegativeInteger'
  | 'readOnly' | 'unavailable' | 'save' | 'saving' | 'saveFailed'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** 本插件配置卡片的文案. */
    'dsh-eta-guard': LimitTimeoutKey
  }
}

/** English copy. */
export const en: Record<LimitTimeoutKey, string> = {
  description: 'Cap how long a tool call may wait, and learn when a command is taking longer than usual.',
  defaultLimit: 'Default wait limit (ms)',
  defaultLimitHint: 'How long one tool call may wait unless the session raises it.',
  hardLimit: 'Hard ceiling (ms)',
  hardLimitHint: 'The ceiling no session raise may exceed; it must not be below the default limit.',
  allowEscalation: 'Allow per-session raises',
  allowEscalationHint: 'Let the model ask you to raise the limit for the current session.',
  requireExplicitJobWait: 'Require an explicit job wait',
  requireExplicitJobWaitHint: 'Every job_output wait must name its timeout_ms instead of taking the default.',
  suppressRepeatReminder: 'Suppress repeat-call reminders',
  suppressRepeatReminderHint: 'Stop injecting the reminder that a tool call was repeated.',
  etaSectionTitle: 'Estimated-time guard',
  enabled: 'Enable estimated-time guard',
  enabledHint: 'Record how long successful commands take and use the estimate to set a timeout for later calls. Turn off to stop learning and ETA checks.',
  factor: 'Alert factor',
  factorHint: 'Alert threshold includes factor × estimated time (E). Recommended: 1–20; decimals are allowed.',
  estimateStat: 'Estimate statistic',
  estimateStatHint: 'Which statistic of recent successful durations is used as E.',
  statMedian: 'Median',
  statP90: 'P90',
  statP95: 'P95',
  minSamples: 'Minimum samples',
  minSamplesHint: 'Below this many successes the command is still learning: record only, with no timeout requirement.',
  tailFactor: 'Tail safety factor',
  tailFactorHint: 'Also require the alert threshold to be at least tailFactor × P95. Set 0 to ignore the tail; recommended: 0–5; decimals are allowed.',
  minEstimateMs: 'Minimum alert threshold (ms)',
  minEstimateMsHint: 'Alert threshold floor. Must not exceed the maximum budget.',
  maxBudgetMs: 'Maximum alert budget (ms)',
  maxBudgetMsHint: 'Alert threshold ceiling. Must not be below the minimum threshold.',
  sampleWindow: 'Samples per fingerprint',
  sampleWindowHint: 'Keep only the most recent successful durations for each normalized command and directory. Recommended: 10–500.',
  retentionDays: 'Sample retention (days)',
  retentionDaysHint: 'Successful samples older than this are discarded. Recommended: 7–365.',
  overridden: 'Overridden',
  reset: 'Reset to default',
  invalidNumber: 'Enter a whole number of milliseconds, or leave blank to use the default.',
  invalidPositiveNumber: 'Enter a finite number greater than 0.',
  invalidNonNegativeNumber: 'Enter a finite number greater than or equal to 0.',
  invalidPositiveInteger: 'Enter an integer greater than or equal to 1.',
  invalidNonNegativeInteger: 'Enter a whole number of milliseconds greater than or equal to 0.',
  readOnly: 'This deployment stores settings read-only.',
  unavailable: 'This plugin is not loaded, so it cannot be configured right now.',
  save: 'Save',
  saving: 'Saving...',
  saveFailed: 'Save rejected: check the allowed ranges and the lower/upper-bound relationships. Your drafts were kept.',
}

/** Simplified Chinese copy. */
export const zh: Record<LimitTimeoutKey, string> = {
  description: '限制单次工具调用能让调用方等待多久，并根据历史耗时判断命令是否异常变慢。',
  defaultLimit: '默认等待上限 (毫秒)',
  defaultLimitHint: '没有会话提升时, 单次工具调用最多等待多久.',
  hardLimit: '硬天花板 (毫秒)',
  hardLimitHint: '任何会话提升都不得超过它; 不能低于默认等待上限.',
  allowEscalation: '允许会话内提升',
  allowEscalationHint: '允许模型向你申请为当前会话提高上限.',
  requireExplicitJobWait: '必须显式给出等待时长',
  requireExplicitJobWaitHint: 'job_output 的每次等待都必须写明 timeout_ms, 不能取默认值.',
  suppressRepeatReminder: '屏蔽重复调用提醒',
  suppressRepeatReminderHint: '不再注入 "同一工具调用被重复" 的提醒.',
  etaSectionTitle: 'ETA 守护（估计耗时）',
  enabled: '启用 ETA 守护',
  enabledHint: '记录成功命令的耗时，并在样本足够时用估算结果约束后续调用的超时时间。关闭后停止学习与 ETA 检查。',
  factor: '告警系数 factor',
  factorHint: '告警线包含 factor × 估算耗时 E；建议 1–20，可填小数。',
  estimateStat: '估算统计量',
  estimateStatHint: '从最近的成功耗时样本里取哪个统计量作为 E。',
  statMedian: '中位数 (median)',
  statP90: 'P90 分位',
  statP95: 'P95 分位',
  minSamples: '最少样本数',
  minSamplesHint: '成功样本少于这个数量时仍处于学习中：只记录耗时，不约束 timeoutMs。',
  tailFactor: '尾部安全系数',
  tailFactorHint: '告警线还要不小于 tailFactor × P95；填 0 关闭尾部项，建议 0–5，可填小数。',
  minEstimateMs: '告警线下限（毫秒）',
  minEstimateMsHint: '无论估算多低，告警线至少为这个值；不得高于最高预算。',
  maxBudgetMs: '告警线上限（毫秒）',
  maxBudgetMsHint: '告警线最多为这个值，即最高预算；不得低于告警线下限。',
  sampleWindow: '每个指纹保留样本数',
  sampleWindowHint: '每个命令指纹只保留最近的成功耗时样本；建议 10–500。',
  retentionDays: '样本保留天数',
  retentionDaysHint: '超过这个天数的历史样本会被清理；建议 7–365。',
  overridden: '已覆盖',
  reset: '恢复默认',
  invalidNumber: '请填整数毫秒数; 留空表示使用默认值.',
  invalidPositiveNumber: '请输入大于 0 的有限数（可填小数）。',
  invalidNonNegativeNumber: '请输入大于等于 0 的有限数（可填小数）。',
  invalidPositiveInteger: '请输入大于等于 1 的整数。',
  invalidNonNegativeInteger: '请输入大于等于 0 的整数毫秒数。',
  readOnly: '本部署的设置为只读.',
  unavailable: '该插件当前未加载, 暂时无法配置.',
  save: '保存',
  saving: '保存中...',
  saveFailed: '保存失败：请检查数值范围及上下限关系后重试；你的修改仍保留着。',
}

/**
 * 表单框架要的文案, 从本插件字典取.
 * @param t - 本插件字典的读取函数.
 * @returns 共享设置表单渲染的标签.
 */
export function formLabels(t: (key: LimitTimeoutKey) => string): SettingsFormLabels {
  return {
    unavailable: t('unavailable'),
    readOnly: t('readOnly'),
    saveFailed: t('saveFailed'),
    save: t('save'),
    saving: t('saving'),
  }
}
