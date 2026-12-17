/**
 * ETA 估算器的纯函数: 分位数、统计量选择、阈值计算与 clamp.
 *
 * 不读写文件、不依赖 Cordis. 分位数统一使用最近秩法 (nearest-rank):
 * 升序样本的第 ceil(p × n) 个值, 下标从 1 开始; 因此偶数个样本的中位数取
 * 较低的那个. 例如 20 个样本时 median=第 10 个, p90=第 18 个, p95=第 19 个.
 * @module dsh-eta-guard/estimator
 */

import type { EstimateStat, LimitTimeoutSettings } from './shared.ts'

/** 计算阈值只需要用到的配置子集. */
export type EtaPolicy = Pick<
  LimitTimeoutSettings,
  'factor' | 'estimateStat' | 'minSamples' | 'tailFactor' | 'minEstimateMs' | 'maxBudgetMs'
>

/** 样本足够时的阈值结果. */
export interface ReadyThreshold {
  status: 'ready'
  /** 有效样本数 (非有限/负数样本已忽略). */
  sampleCount: number
  /** 选中的统计量 E (毫秒整数). */
  estimateMs: number
  /** 全部有效样本的 p95 (毫秒整数). */
  p95Ms: number
  /** 最终告警阈值 T = clamp(max(round(factor×E), round(tailFactor×p95)), minEstimateMs, maxBudgetMs). */
  thresholdMs: number
}

/** 样本不足时的结果: 只告知学习中, 不返回任何预测值. */
export interface LearningThreshold {
  status: 'learning'
  /** 有效样本数. */
  sampleCount: number
  /** 需要达到的最少样本数. */
  requiredSamples: number
}

/** 是否已有足够样本得到阈值. */
export type ThresholdResult = LearningThreshold | ReadyThreshold

/**
 * 清洗样本并升序排列: 只保留有限非负数; 不修改输入数组.
 * @param samples - 历史耗时 (毫秒).
 * @returns 新的升序样本数组.
 */
function cleanSamples(samples: readonly number[]): number[] {
  return samples
    .filter(value => typeof value === 'number' && Number.isFinite(value) && value >= 0)
    .sort((left, right) => left - right)
}

/**
 * 最近秩法分位数.
 * @param samples - 耗时样本 (任意顺序; 输入不被修改).
 * @param percentile - 0 到 1 之间的闭区间分位点, 如 p95 传 0.95.
 * @returns 分位数值; 没有有效样本时返回 undefined.
 * @throws {RangeError} 分位点不是 [0, 1] 内的有限数.
 */
export function quantileNearestRank(samples: readonly number[], percentile: number): number | undefined {
  if (!Number.isFinite(percentile) || percentile < 0 || percentile > 1) {
    throw new RangeError(`percentile (${String(percentile)}) must be a finite number between 0 and 1.`)
  }
  const sorted = cleanSamples(samples)
  if (sorted.length === 0) return undefined
  const rank = Math.max(1, Math.ceil(percentile * sorted.length))
  return sorted[Math.min(sorted.length, rank) - 1]
}

/** 最近秩法中位数 (偶数个样本时取较低的中位数). */
export function median(samples: readonly number[]): number | undefined {
  return quantileNearestRank(samples, 0.5)
}

/** 最近秩法 p90. */
export function p90(samples: readonly number[]): number | undefined {
  return quantileNearestRank(samples, 0.9)
}

/** 最近秩法 p95; 小样本 (例如 3 个) 的 p95 就是最大值. */
export function p95(samples: readonly number[]): number | undefined {
  return quantileNearestRank(samples, 0.95)
}

/**
 * 按配置选择估算统计量 E.
 * @param samples - 历史耗时 (毫秒).
 * @param statistic - median / p90 / p95.
 * @returns E; 没有有效样本时返回 undefined.
 * @throws {RangeError} 未知统计量.
 */
export function estimateStat(samples: readonly number[], statistic: EstimateStat): number | undefined {
  switch (statistic) {
    case 'median':
      return median(samples)
    case 'p90':
      return p90(samples)
    case 'p95':
      return p95(samples)
    default:
      throw new RangeError(`unsupported estimateStat: ${String(statistic)}`)
  }
}

/**
 * 数值 clamp. 上下界必须有限且 minimum ≤ maximum.
 * @param value - 待限制的值.
 * @param minimum - 下界.
 * @param maximum - 上界.
 * @returns clamp 后的值.
 * @throws {RangeError} 上下界非法或无交集.
 */
export function clamp(value: number, minimum: number, maximum: number): number {
  if (!Number.isFinite(minimum) || !Number.isFinite(maximum) || minimum > maximum) {
    throw new RangeError(
      `clamp bounds must be finite with minimum <= maximum; got ${String(minimum)} and ${String(maximum)}.`,
    )
  }
  return Math.min(maximum, Math.max(minimum, value))
}

/**
 * 乘积四舍五入为毫秒整数; 溢出为正无穷时留给 clamp 压到上限.
 * @param coefficient - 非负系数.
 * @param value - 非负毫秒数.
 * @returns 四舍五入后的整数或正无穷.
 */
function roundedProduct(coefficient: number, value: number): number {
  const product = coefficient * value
  if (Number.isFinite(product)) return Math.round(product)
  return product > 0 ? Number.POSITIVE_INFINITY : 0
}

/**
 * 按工作流程公式计算告警阈值:
 * `raw = max(round(factor × E), tailFactor === 0 ? 0 : round(tailFactor × p95))`
 * `T = clamp(raw, minEstimateMs, maxBudgetMs)`.
 * 样本数不足 minSamples 时只返回学习中, 不产生预测/阈值.
 * @param samples - 成功样本耗时 (毫秒).
 * @param policy - 当前生效的 ETA 配置.
 * @returns 学习中或已就绪的阈值结果.
 * @throws {RangeError} 配置字段不合法或 minEstimateMs > maxBudgetMs.
 */
export function computeThreshold(samples: readonly number[], policy: EtaPolicy): ThresholdResult {
  if (!Number.isFinite(policy.factor) || policy.factor <= 0) {
    throw new RangeError(`factor (${String(policy.factor)}) must be a finite number greater than 0.`)
  }
  if (!Number.isFinite(policy.tailFactor) || policy.tailFactor < 0) {
    throw new RangeError(`tailFactor (${String(policy.tailFactor)}) must be a finite number greater than or equal to 0.`)
  }
  if (!Number.isInteger(policy.minSamples) || policy.minSamples < 1) {
    throw new RangeError(`minSamples (${String(policy.minSamples)}) must be an integer greater than or equal to 1.`)
  }
  if (!Number.isFinite(policy.minEstimateMs) || !Number.isFinite(policy.maxBudgetMs)
    || policy.minEstimateMs < 0 || policy.maxBudgetMs <= 0
    || policy.minEstimateMs > policy.maxBudgetMs) {
    throw new RangeError(
      `minEstimateMs (${String(policy.minEstimateMs)}) and maxBudgetMs (${String(policy.maxBudgetMs)}) `
      + 'must be finite with 0 <= minEstimateMs <= maxBudgetMs and maxBudgetMs > 0.',
    )
  }

  const sorted = cleanSamples(samples)
  const sampleCount = sorted.length
  if (sampleCount < policy.minSamples) {
    return { status: 'learning', sampleCount, requiredSamples: policy.minSamples }
  }

  const estimateMs = estimateStat(sorted, policy.estimateStat)
  const p95Ms = p95(sorted)
  if (estimateMs === undefined || p95Ms === undefined) {
    return { status: 'learning', sampleCount, requiredSamples: policy.minSamples }
  }

  const factorTermMs = roundedProduct(policy.factor, estimateMs)
  const tailTermMs = policy.tailFactor === 0 ? 0 : roundedProduct(policy.tailFactor, p95Ms)
  const rawThresholdMs = Math.max(factorTermMs, tailTermMs)
  const thresholdMs = Math.round(clamp(rawThresholdMs, policy.minEstimateMs, policy.maxBudgetMs))
  return { status: 'ready', sampleCount, estimateMs, p95Ms, thresholdMs }
}
