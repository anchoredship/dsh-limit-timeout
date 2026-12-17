import { describe, expect, it } from 'vitest'
import {
  Config,
  readLimitTimeoutSettings,
  validateLimitTimeoutSettings,
  type LimitTimeoutConfig,
} from '../src/settings.ts'
import {
  DEFAULT_ESTIMATE_STAT,
  DEFAULT_FACTOR,
  DEFAULT_HARD_LIMIT_MS,
  DEFAULT_LIMIT_MS,
  DEFAULT_MAX_BUDGET_MS,
  DEFAULT_MIN_ESTIMATE_MS,
  DEFAULT_MIN_SAMPLES,
  DEFAULT_RETENTION_DAYS,
  DEFAULT_SAMPLE_WINDOW,
  DEFAULT_SETTINGS,
  DEFAULT_TAIL_FACTOR,
  decodeLimitTimeoutSettings,
  type LimitTimeoutSettings,
} from '../src/shared.ts'

/** 以默认值为底, 覆盖需要测试的字段. */
function settings(overrides: Partial<LimitTimeoutSettings> = {}): LimitTimeoutSettings {
  return { ...DEFAULT_SETTINGS, ...overrides }
}

describe('decodeLimitTimeoutSettings', () => {
  it('读取合法字段 (含全部 ETA 字段)', () => {
    const full: LimitTimeoutSettings = {
      defaultLimitMs: 30_000,
      hardLimitMs: 90_000,
      allowEscalation: false,
      requireExplicitJobWaitMs: true,
      suppressRepeatToolReminders: true,
      enabled: false,
      factor: 2.5,
      estimateStat: 'p95',
      minSamples: 7,
      tailFactor: 0,
      minEstimateMs: 1_000,
      maxBudgetMs: 600_000,
      sampleWindow: 25,
      retentionDays: 14,
    }
    expect(decodeLimitTimeoutSettings(full)).toEqual(full)
  })

  it('缺失字段回退到新的默认值', () => {
    expect(decodeLimitTimeoutSettings({})).toEqual({
      defaultLimitMs: DEFAULT_LIMIT_MS,
      hardLimitMs: DEFAULT_HARD_LIMIT_MS,
      allowEscalation: true,
      requireExplicitJobWaitMs: false,
      suppressRepeatToolReminders: false,
      enabled: true,
      factor: DEFAULT_FACTOR,
      estimateStat: DEFAULT_ESTIMATE_STAT,
      minSamples: DEFAULT_MIN_SAMPLES,
      tailFactor: DEFAULT_TAIL_FACTOR,
      minEstimateMs: DEFAULT_MIN_ESTIMATE_MS,
      maxBudgetMs: DEFAULT_MAX_BUDGET_MS,
      sampleWindow: DEFAULT_SAMPLE_WINDOW,
      retentionDays: DEFAULT_RETENTION_DAYS,
    })
  })

  it('原有字段或 ETA 字段非法时分别回退默认值', () => {
    expect(decodeLimitTimeoutSettings({ defaultLimitMs: 10, allowEscalation: 'yes' })).toEqual(DEFAULT_SETTINGS)
    expect(decodeLimitTimeoutSettings({
      enabled: 'yes',
      factor: 0,
      estimateStat: 'p99',
      minSamples: 0,
      tailFactor: -0.1,
      minEstimateMs: 1.5,
      maxBudgetMs: 0,
      sampleWindow: 1.5,
      retentionDays: 0,
    })).toEqual(DEFAULT_SETTINGS)
  })

  it('接受边界值与小数系数', () => {
    expect(decodeLimitTimeoutSettings({
      factor: 0.5,
      tailFactor: 0,
      minSamples: 1,
      minEstimateMs: 0,
      maxBudgetMs: 1,
      sampleWindow: 1,
      retentionDays: 1,
    })).toMatchObject({
      factor: 0.5,
      tailFactor: 0,
      minSamples: 1,
      minEstimateMs: 0,
      maxBudgetMs: 1,
      sampleWindow: 1,
      retentionDays: 1,
    })
  })

  it('整体不是对象时返回 undefined', () => {
    expect(decodeLimitTimeoutSettings(null)).toBeUndefined()
    expect(decodeLimitTimeoutSettings(undefined)).toBeUndefined()
  })
})

describe('Config schema', () => {
  it('空输入解析出全部默认值, 字段均为可实时读取的 volatile 引用', () => {
    const config = Config({}) as LimitTimeoutConfig
    expect(readLimitTimeoutSettings(config)).toEqual(DEFAULT_SETTINGS)
    for (const value of Object.values(config)) {
      expect(typeof value.get).toBe('function')
    }
  })

  it('接受显式边界值与小数系数', () => {
    const config = Config({
      factor: 0.75,
      estimateStat: 'p90',
      minSamples: 1,
      tailFactor: 0,
      minEstimateMs: 0,
      maxBudgetMs: 1,
      sampleWindow: 1,
      retentionDays: 1,
    }) as LimitTimeoutConfig
    expect(readLimitTimeoutSettings(config)).toMatchObject({
      factor: 0.75,
      estimateStat: 'p90',
      minSamples: 1,
      tailFactor: 0,
      minEstimateMs: 0,
      maxBudgetMs: 1,
      sampleWindow: 1,
      retentionDays: 1,
    })
  })

  it.each([
    ['factor 不是数字', { factor: '3' }],
    ['estimateStat 不在枚举内', { estimateStat: 'p99' }],
    ['minSamples 为 0', { minSamples: 0 }],
    ['minSamples 非整数', { minSamples: 1.5 }],
    ['tailFactor 为负', { tailFactor: -0.1 }],
    ['minEstimateMs 为负', { minEstimateMs: -1 }],
    ['minEstimateMs 非整数', { minEstimateMs: 5.5 }],
    ['maxBudgetMs 为 0', { maxBudgetMs: 0 }],
    ['maxBudgetMs 非整数', { maxBudgetMs: 100.5 }],
    ['sampleWindow 为 0', { sampleWindow: 0 }],
    ['sampleWindow 非整数', { sampleWindow: 2.5 }],
    ['retentionDays 为 0', { retentionDays: 0 }],
    ['enabled 不是布尔值', { enabled: 'yes' }],
    ['defaultLimitMs 低于 1 秒', { defaultLimitMs: 999 }],
    ['hardLimitMs 超过 24 小时', { hardLimitMs: 86_400_001 }],
  ])('schema 拒绝非法单字段: %s', (_label, raw) => {
    expect(() => Config(raw as never)).toThrow()
  })
})

describe('validateLimitTimeoutSettings', () => {
  it('默认上限高于硬天花板时报错', () => {
    expect(() => {
      validateLimitTimeoutSettings({
        defaultLimitMs: 200_000,
        hardLimitMs: 100_000,
        allowEscalation: true,
        requireExplicitJobWaitMs: false,
        suppressRepeatToolReminders: false,
        enabled: true,
        factor: 3,
        estimateStat: 'median',
        minSamples: 3,
        tailFactor: 1.5,
        minEstimateMs: 5_000,
        maxBudgetMs: 1_800_000,
        sampleWindow: 50,
        retentionDays: 30,
      })
    }).toThrow(/hardLimitMs/)
  })

  it('原有上下限相等时通过', () => {
    expect(() => {
      validateLimitTimeoutSettings({
        defaultLimitMs: 100_000,
        hardLimitMs: 100_000,
        allowEscalation: true,
        requireExplicitJobWaitMs: false,
        suppressRepeatToolReminders: false,
        enabled: true,
        factor: 3,
        estimateStat: 'median',
        minSamples: 3,
        tailFactor: 1.5,
        minEstimateMs: 5_000,
        maxBudgetMs: 1_800_000,
        sampleWindow: 50,
        retentionDays: 30,
      })
    }).not.toThrow()
  })

  it('默认配置与 ETA 边界相等时通过', () => {
    expect(() => { validateLimitTimeoutSettings(settings()) }).not.toThrow()
    expect(() => {
      validateLimitTimeoutSettings(settings({ minEstimateMs: 120_000, maxBudgetMs: 120_000 }))
    }).not.toThrow()
  })

  it.each([
    ['factor 为 0', { factor: 0 }],
    ['factor 为负数', { factor: -1 }],
    ['factor 为 NaN', { factor: Number.NaN }],
    ['factor 为无穷大', { factor: Number.POSITIVE_INFINITY }],
    ['tailFactor 为负数', { tailFactor: -0.01 }],
    ['tailFactor 为 NaN', { tailFactor: Number.NaN }],
    ['tailFactor 为无穷大', { tailFactor: Number.POSITIVE_INFINITY }],
  ])('拒绝非法系数: %s', (label, override) => {
    const name = label.split(' ')[0]
    expect(() => { validateLimitTimeoutSettings(settings(override)) }).toThrow(new RegExp(name))
  })

  it.each([
    ['minSamples', { minSamples: 0 }],
    ['minSamples', { minSamples: 1.5 }],
    ['minEstimateMs', { minEstimateMs: -1 }],
    ['minEstimateMs', { minEstimateMs: 1.5 }],
    ['maxBudgetMs', { maxBudgetMs: 0 }],
    ['maxBudgetMs', { maxBudgetMs: 10.5 }],
    ['sampleWindow', { sampleWindow: 0 }],
    ['sampleWindow', { sampleWindow: 2.5 }],
    ['retentionDays', { retentionDays: 0 }],
    ['retentionDays', { retentionDays: 2.5 }],
  ])('拒绝非法整数字段: %s=%s', (name, override) => {
    expect(() => { validateLimitTimeoutSettings(settings(override)) }).toThrow(new RegExp(name))
  })

  it('拒绝未知枚举与非法布尔值', () => {
    expect(() => {
      validateLimitTimeoutSettings(settings({ estimateStat: 'max' as never }))
    }).toThrow(/estimateStat/)
    expect(() => {
      validateLimitTimeoutSettings(settings({ enabled: 'yes' as never }))
    }).toThrow(/enabled/)
  })

  it('minEstimateMs 高于 maxBudgetMs 时报错并指出两个字段', () => {
    expect(() => {
      validateLimitTimeoutSettings(settings({ minEstimateMs: 200_000, maxBudgetMs: 100_000 }))
    }).toThrow(/minEstimateMs.*maxBudgetMs/)
  })
})

describe('readLimitTimeoutSettings', () => {
  it('每次调用都从引用读取最新值', () => {
    let enabled = true
    let factor = 3
    const base = Config({}) as LimitTimeoutConfig
    const config = {
      ...base,
      enabled: { get: () => enabled },
      factor: { get: () => factor },
    } as LimitTimeoutConfig
    expect(readLimitTimeoutSettings(config)).toMatchObject({ enabled: true, factor: 3 })
    enabled = false
    factor = 4.5
    expect(readLimitTimeoutSettings(config)).toMatchObject({ enabled: false, factor: 4.5 })
  })
})
