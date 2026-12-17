import { describe, expect, it } from 'vitest'
import {
  clamp,
  computeThreshold,
  estimateStat,
  median,
  p90,
  p95,
  quantileNearestRank,
  type EtaPolicy,
} from '../src/estimator.ts'

/** 以默认 ETA 策略为底, 覆盖需求中的字段. */
function policy(overrides: Partial<EtaPolicy> = {}): EtaPolicy {
  return {
    factor: 3,
    estimateStat: 'median',
    minSamples: 3,
    tailFactor: 1.5,
    minEstimateMs: 5_000,
    maxBudgetMs: 1_800_000,
    ...overrides,
  }
}

describe('quantileNearestRank', () => {
  it('最近秩法: 20 个样本时 median=第 10 个, p90=第 18 个, p95=第 19 个', () => {
    const samples = Array.from({ length: 20 }, (_, index) => index + 1)
    expect(quantileNearestRank(samples, 0.5)).toBe(10)
    expect(quantileNearestRank(samples, 0.9)).toBe(18)
    expect(quantileNearestRank(samples, 0.95)).toBe(19)
    expect(median(samples)).toBe(10)
    expect(p90(samples)).toBe(18)
    expect(p95(samples)).toBe(19)
  })

  it('3 个样本的 p90/p95 是最大值, 与排序无关', () => {
    expect(p95([300, 100, 200])).toBe(300)
    expect(p90([300, 100, 200])).toBe(300)
    expect(median([300, 100, 200])).toBe(200)
    const original = [300, 100, 200]
    p95(original)
    expect(original).toEqual([300, 100, 200])
  })

  it('0 个和 1 个样本', () => {
    expect(p95([])).toBeUndefined()
    expect(median([])).toBeUndefined()
    expect(p95([42])).toBe(42)
    expect(quantileNearestRank([42], 0)).toBe(42)
    expect(quantileNearestRank([42], 1)).toBe(42)
  })

  it('重复样本按观测计数, 不清洗重复项', () => {
    expect(quantileNearestRank([1, 2, 2, 2, 100], 0.5)).toBe(2)
    expect(quantileNearestRank([1, 2, 2, 2, 100], 0.9)).toBe(100)
  })

  it('忽略非有限与负数样本', () => {
    expect(p95([100, Number.NaN, Number.POSITIVE_INFINITY, -5, 200, 300])).toBe(300)
    expect(median([Number.NaN, -1])).toBeUndefined()
  })

  it('非法分位点抛出 RangeError', () => {
    expect(() => quantileNearestRank([1], -0.1)).toThrow(RangeError)
    expect(() => quantileNearestRank([1], 1.1)).toThrow(RangeError)
    expect(() => quantileNearestRank([1], Number.NaN)).toThrow(RangeError)
  })
})

describe('estimateStat', () => {
  const samples = [1_000, 2_000, 3_000, 9_000, 10_000]

  it('按配置选择 median / p90 / p95', () => {
    expect(estimateStat(samples, 'median')).toBe(3_000)
    expect(estimateStat(samples, 'p90')).toBe(10_000)
    expect(estimateStat(samples, 'p95')).toBe(10_000)
  })

  it('未知统计量抛出 RangeError', () => {
    expect(() => estimateStat(samples, 'max' as never)).toThrow(RangeError)
  })
})

describe('clamp', () => {
  it('把值限制在上下界内', () => {
    expect(clamp(5, 0, 10)).toBe(5)
    expect(clamp(-1, 0, 10)).toBe(0)
    expect(clamp(11, 0, 10)).toBe(10)
    expect(clamp(7, 7, 7)).toBe(7)
  })

  it('上下界非法时抛出 RangeError', () => {
    expect(() => clamp(1, 10, 0)).toThrow(RangeError)
    expect(() => clamp(1, Number.NaN, 10)).toThrow(RangeError)
    expect(() => clamp(1, 0, Number.POSITIVE_INFINITY)).toThrow(RangeError)
  })
})

describe('computeThreshold', () => {
  it('样本不足 minSamples 时只返回学习中, 不产生预测值', () => {
    for (const [samples, count] of [[[], 0], [[1_000], 1], [[1_000, 2_000], 2]] as const) {
      const result = computeThreshold(samples, policy({ minSamples: 3 }))
      expect(result).toEqual({ status: 'learning', sampleCount: count, requiredSamples: 3 })
      expect(result).not.toHaveProperty('thresholdMs')
      expect(result).not.toHaveProperty('estimateMs')
    }
  })

  it('3 个样本达到门槛, factor × E 主导', () => {
    const result = computeThreshold([1_000, 2_000, 3_000], policy())
    expect(result).toEqual({
      status: 'ready',
      sampleCount: 3,
      estimateMs: 2_000,
      p95Ms: 3_000,
      thresholdMs: 6_000,
    })
  })

  it('tailFactor × p95 可以超过 factor × median', () => {
    const samples = [1_000, 2_000, 3_000, 4_000, 20_000]
    expect(computeThreshold(samples, policy())).toMatchObject({
      estimateMs: 3_000,
      p95Ms: 20_000,
      thresholdMs: 30_000,
    })
  })

  it('tailFactor=0 时忽略尾部项', () => {
    const samples = [1_000, 2_000, 3_000, 4_000, 20_000]
    expect(computeThreshold(samples, policy({ tailFactor: 0 }))).toMatchObject({
      estimateMs: 3_000,
      p95Ms: 20_000,
      thresholdMs: 9_000,
    })
  })

  it('切换 estimateStat 后下一次计算使用新统计量', () => {
    const samples = [1_000, 2_000, 3_000, 9_000, 10_000]
    const base = { factor: 2, tailFactor: 0, minSamples: 3, minEstimateMs: 0, maxBudgetMs: 60_000 }
    expect(computeThreshold(samples, policy({ ...base, estimateStat: 'median' }))).toMatchObject({
      estimateMs: 3_000,
      thresholdMs: 6_000,
    })
    expect(computeThreshold(samples, policy({ ...base, estimateStat: 'p90' }))).toMatchObject({
      estimateMs: 10_000,
      thresholdMs: 20_000,
    })
    expect(computeThreshold(samples, policy({ ...base, estimateStat: 'p95' }))).toMatchObject({
      estimateMs: 10_000,
      thresholdMs: 20_000,
    })
  })

  it('四舍五入发生在与上下限 clamp 之前 (factor 项)', () => {
    const result = computeThreshold([333, 333, 333], policy({
      factor: 1.5,
      tailFactor: 0,
      minEstimateMs: 0,
      maxBudgetMs: 10_000,
    }))
    expect(result).toMatchObject({ status: 'ready', thresholdMs: 500 })
  })

  it('四舍五入发生在与上下限 clamp 之前 (tail 项)', () => {
    const result = computeThreshold([100, 100, 333], policy({
      factor: 1,
      tailFactor: 1.5,
      minEstimateMs: 0,
      maxBudgetMs: 10_000,
    }))
    expect(result).toMatchObject({ status: 'ready', estimateMs: 100, p95Ms: 333, thresholdMs: 500 })
  })

  it('低于下限时 clamp 到 minEstimateMs', () => {
    const result = computeThreshold([100, 100, 100], policy({
      factor: 1,
      tailFactor: 0,
      minEstimateMs: 5_000,
      maxBudgetMs: 60_000,
    }))
    expect(result).toMatchObject({ status: 'ready', thresholdMs: 5_000 })
  })

  it('高于上限时 clamp 到 maxBudgetMs', () => {
    const result = computeThreshold([50_000, 50_000, 50_000], policy({
      factor: 3,
      tailFactor: 0,
      minEstimateMs: 5_000,
      maxBudgetMs: 60_000,
    }))
    expect(result).toMatchObject({ status: 'ready', thresholdMs: 60_000 })
  })

  it('精确等于上下限时保持边界值', () => {
    const lower = computeThreshold([5_000, 5_000, 5_000], policy({
      factor: 1, tailFactor: 0, minEstimateMs: 5_000, maxBudgetMs: 60_000,
    }))
    expect(lower).toMatchObject({ thresholdMs: 5_000 })
    const upper = computeThreshold([30_000, 30_000, 30_000], policy({
      factor: 2, tailFactor: 0, minEstimateMs: 5_000, maxBudgetMs: 60_000,
    }))
    expect(upper).toMatchObject({ thresholdMs: 60_000 })
  })

  it('极端耗时/系数溢出时由上限兜底, 极小值由下限兜底', () => {
    const huge = computeThreshold([Number.MAX_SAFE_INTEGER], policy({
      factor: Number.MAX_VALUE,
      tailFactor: 0,
      minSamples: 1,
      minEstimateMs: 5_000,
      maxBudgetMs: 60_000,
    }))
    expect(huge).toMatchObject({ status: 'ready', thresholdMs: 60_000 })

    const tiny = computeThreshold([0], policy({
      factor: 0.5,
      tailFactor: 0,
      minSamples: 1,
      minEstimateMs: 5_000,
      maxBudgetMs: 60_000,
    }))
    expect(tiny).toMatchObject({ status: 'ready', thresholdMs: 5_000 })
  })

  it('样本门槛按有效样本数计算, 忽略非法样本', () => {
    const result = computeThreshold(
      [1_000, Number.NaN, Number.POSITIVE_INFINITY, -5, 2_000, 3_000],
      policy({ minSamples: 3 }),
    )
    expect(result).toMatchObject({ status: 'ready', sampleCount: 3, estimateMs: 2_000 })
  })

  it('配置不合法时抛出 RangeError', () => {
    const samples = [1_000, 2_000, 3_000]
    expect(() => computeThreshold(samples, policy({ minEstimateMs: 10_000, maxBudgetMs: 9_999 }))).toThrow(RangeError)
    expect(() => computeThreshold(samples, policy({ factor: 0 }))).toThrow(RangeError)
    expect(() => computeThreshold(samples, policy({ tailFactor: -1 }))).toThrow(RangeError)
    expect(() => computeThreshold(samples, policy({ minSamples: 0 }))).toThrow(RangeError)
    expect(() => computeThreshold(samples, policy({ minSamples: 2.5 }))).toThrow(RangeError)
  })
})
