/**
 * Host 侧插件配置 schema, 实时配置读取与跨字段校验.
 *
 * 全部字段都是 volatile: 设置页直接投影当前插件 Config, 运行时每次通过
 * 引用读取实时值. 单字段范围由 schema 校验; 跨字段关系由 apply() 注册的
 * internal/config 钩子校验, 使设置保存与 volatile 热更新都走同一套规则.
 * @module dsh-eta-guard/settings
 */

import type { Volatile } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import {
  ALLOW_ESCALATION_FIELD,
  DEFAULT_ENABLED,
  DEFAULT_ESTIMATE_STAT,
  DEFAULT_FACTOR,
  DEFAULT_HARD_LIMIT_MS,
  DEFAULT_LIMIT_FIELD,
  DEFAULT_LIMIT_MS,
  DEFAULT_MAX_BUDGET_MS,
  DEFAULT_MIN_ESTIMATE_MS,
  DEFAULT_MIN_SAMPLES,
  DEFAULT_RETENTION_DAYS,
  DEFAULT_SAMPLE_WINDOW,
  DEFAULT_TAIL_FACTOR,
  ENABLED_FIELD,
  ESTIMATE_STAT_FIELD,
  FACTOR_FIELD,
  HARD_LIMIT_FIELD,
  MAX_BUDGET_MS_FIELD,
  MAX_LIMIT_MS,
  MIN_ESTIMATE_MS_FIELD,
  MIN_LIMIT_MS,
  MIN_SAMPLES_FIELD,
  REQUIRE_EXPLICIT_JOB_WAIT_FIELD,
  RETENTION_DAYS_FIELD,
  SAMPLE_WINDOW_FIELD,
  SUPPRESS_REPEAT_REMINDER_FIELD,
  TAIL_FACTOR_FIELD,
  VALID_ESTIMATE_STATS,
  isEstimateStat,
  type EstimateStat,
  type LimitTimeoutSettings,
} from './shared.ts'

/** Loader 投影到 settings 页面的实时配置引用. */
export interface LimitTimeoutConfig {
  defaultLimitMs: Volatile<number>
  hardLimitMs: Volatile<number>
  allowEscalation: Volatile<boolean>
  requireExplicitJobWaitMs: Volatile<boolean>
  suppressRepeatToolReminders: Volatile<boolean>
  enabled: Volatile<boolean>
  factor: Volatile<number>
  estimateStat: Volatile<EstimateStat>
  minSamples: Volatile<number>
  tailFactor: Volatile<number>
  minEstimateMs: Volatile<number>
  maxBudgetMs: Volatile<number>
  sampleWindow: Volatile<number>
  retentionDays: Volatile<number>
}

/** 插件配置 schema. */
export const Config = z.object({
  [DEFAULT_LIMIT_FIELD]: z.number().step(1).min(MIN_LIMIT_MS).max(MAX_LIMIT_MS).default(DEFAULT_LIMIT_MS).volatile(),
  [HARD_LIMIT_FIELD]: z.number().step(1).min(MIN_LIMIT_MS).max(MAX_LIMIT_MS).default(DEFAULT_HARD_LIMIT_MS).volatile(),
  [ALLOW_ESCALATION_FIELD]: z.boolean().default(true).volatile(),
  [REQUIRE_EXPLICIT_JOB_WAIT_FIELD]: z.boolean().default(false).volatile(),
  [SUPPRESS_REPEAT_REMINDER_FIELD]: z.boolean().default(false).volatile(),
  [ENABLED_FIELD]: z.boolean().default(DEFAULT_ENABLED).volatile(),
  [FACTOR_FIELD]: z.number().default(DEFAULT_FACTOR).volatile(),
  [ESTIMATE_STAT_FIELD]: z.union(
    VALID_ESTIMATE_STATS.map(value => z.const(value)),
  ).default(DEFAULT_ESTIMATE_STAT).volatile(),
  [MIN_SAMPLES_FIELD]: z.number().step(1).min(1).default(DEFAULT_MIN_SAMPLES).volatile(),
  [TAIL_FACTOR_FIELD]: z.number().min(0).default(DEFAULT_TAIL_FACTOR).volatile(),
  [MIN_ESTIMATE_MS_FIELD]: z.number().step(1).min(0).default(DEFAULT_MIN_ESTIMATE_MS).volatile(),
  [MAX_BUDGET_MS_FIELD]: z.number().step(1).min(1).default(DEFAULT_MAX_BUDGET_MS).volatile(),
  [SAMPLE_WINDOW_FIELD]: z.number().step(1).min(1).default(DEFAULT_SAMPLE_WINDOW).volatile(),
  [RETENTION_DAYS_FIELD]: z.number().step(1).min(1).default(DEFAULT_RETENTION_DAYS).volatile(),
})

/**
 * 从 Loader 的 volatile 配置引用读出一次性的普通设置快照.
 * 每次判断都重新调用, 不缓存引用里的旧值.
 * @param config - apply 收到的实时配置引用 (或 internal/config 的候选引用).
 * @returns 当前生效的配置值.
 */
export function readLimitTimeoutSettings(config: LimitTimeoutConfig): LimitTimeoutSettings {
  return {
    defaultLimitMs: config.defaultLimitMs.get(),
    hardLimitMs: config.hardLimitMs.get(),
    allowEscalation: config.allowEscalation.get(),
    requireExplicitJobWaitMs: config.requireExplicitJobWaitMs.get(),
    suppressRepeatToolReminders: config.suppressRepeatToolReminders.get(),
    enabled: config.enabled.get(),
    factor: config.factor.get(),
    estimateStat: config.estimateStat.get(),
    minSamples: config.minSamples.get(),
    tailFactor: config.tailFactor.get(),
    minEstimateMs: config.minEstimateMs.get(),
    maxBudgetMs: config.maxBudgetMs.get(),
    sampleWindow: config.sampleWindow.get(),
    retentionDays: config.retentionDays.get(),
  }
}

/** 校验一个必须是不少于给定下界的整数. */
function assertInteger(name: string, value: number, minimum: number): void {
  if (!Number.isInteger(value) || value < minimum) {
    throw new Error(
      `${name} (${String(value)}) must be an integer greater than or equal to ${String(minimum)}.`,
    )
  }
}

/**
 * schema 无法表达的跨字段与有限数约束. 由 apply() 注册的 internal/config
 * 钩子调用, 因此设置保存和 volatile 更新都会拒绝非法候选, 不静默回退.
 * @param value - schema 校验后的完整配置.
 * @throws {Error} 当字段超出约束或上下限关系不成立.
 */
export function validateLimitTimeoutSettings(value: LimitTimeoutSettings): void {
  if (value.defaultLimitMs > value.hardLimitMs) {
    throw new Error(
      `defaultLimitMs (${String(value.defaultLimitMs)} ms) must not exceed hardLimitMs `
      + `(${String(value.hardLimitMs)} ms): the hard ceiling caps every wait, including the default.`,
    )
  }
  if (typeof value.enabled !== 'boolean') {
    throw new Error('enabled must be a boolean.')
  }
  if (!Number.isFinite(value.factor) || value.factor <= 0) {
    throw new Error(`factor (${String(value.factor)}) must be a finite number greater than 0.`)
  }
  if (!isEstimateStat(value.estimateStat)) {
    throw new Error(
      `estimateStat (${String(value.estimateStat)}) must be one of `
      + `${VALID_ESTIMATE_STATS.join(', ')}.`,
    )
  }
  assertInteger('minSamples', value.minSamples, 1)
  if (!Number.isFinite(value.tailFactor) || value.tailFactor < 0) {
    throw new Error(`tailFactor (${String(value.tailFactor)}) must be a finite number greater than or equal to 0.`)
  }
  assertInteger('minEstimateMs', value.minEstimateMs, 0)
  assertInteger('maxBudgetMs', value.maxBudgetMs, 1)
  if (value.minEstimateMs > value.maxBudgetMs) {
    throw new Error(
      `minEstimateMs (${String(value.minEstimateMs)} ms) must not exceed maxBudgetMs `
      + `(${String(value.maxBudgetMs)} ms): the alert threshold floor must not exceed its ceiling.`,
    )
  }
  assertInteger('sampleWindow', value.sampleWindow, 1)
  assertInteger('retentionDays', value.retentionDays, 1)
}
