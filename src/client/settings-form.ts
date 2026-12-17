/**
 * dsh-eta-guard 配置卡片的暂存表单.
 *
 * 表单是 profile 条目 volatile Config 的投影: 草稿只留在卡片页, 保存才写回 profile 的 patch 层.
 * 单字段可解析性在这里做第一道拦截；跨字段关系由 Host 的 internal/config 校验最终裁决.
 */
import type { SnapshotStore } from '@deepseek-ai/dsh-client-store'
import {
  SettingsFormModel, settingsNumberField,
  type SettingsFieldSpec, type SettingsFieldState, type SettingsFormActions,
  type SettingsFormScope, type SettingsFormShell,
} from '@deepseek-ai/dsh-client-ui-primitives'
import {
  ALLOW_ESCALATION_FIELD,
  DEFAULT_LIMIT_FIELD,
  ENABLED_FIELD,
  ESTIMATE_STAT_FIELD,
  FACTOR_FIELD,
  HARD_LIMIT_FIELD,
  MAX_BUDGET_MS_FIELD,
  MIN_ESTIMATE_MS_FIELD,
  MIN_SAMPLES_FIELD,
  REQUIRE_EXPLICIT_JOB_WAIT_FIELD,
  RETENTION_DAYS_FIELD,
  SAMPLE_WINDOW_FIELD,
  SUPPRESS_REPEAT_REMINDER_FIELD,
  TAIL_FACTOR_FIELD,
  isEstimateStat,
  type LimitTimeoutSettings,
} from '../shared.ts'

/**
 * 布尔字段的草稿编码: 官方模型只解析文本字段, 布尔值以 `true` / `false` 暂存.
 * @param field - 字段名.
 * @returns 该字段的转换描述.
 */
function settingsBooleanField(field: string): SettingsFieldSpec {
  return {
    field,
    format: value => typeof value === 'boolean' ? String(value) : '',
    parse: text => text === 'true'
      ? { kind: 'set', value: true }
      : text === 'false'
        ? { kind: 'set', value: false }
        : undefined,
  }
}

/**
 * 带本地可解析性约束的数值字段. 约束只决定草稿是否可解析; 跨字段关系仍由 Host 校验.
 * @param field - 字段名.
 * @param accepts - 草稿数值是否满足该字段的硬约束.
 * @returns 该字段的转换描述.
 */
function settingsConstrainedNumberField(
  field: string,
  accepts: (value: number) => boolean,
): SettingsFieldSpec {
  return {
    field,
    format: value => typeof value === 'number' ? String(value) : '',
    parse: text => {
      const trimmed = text.trim()
      if (trimmed === '') return { kind: 'clear' }
      const parsed = Number(trimmed)
      return Number.isFinite(parsed) && accepts(parsed) ? { kind: 'set', value: parsed } : undefined
    },
  }
}

/**
 * 估算统计量枚举字段: 只接受 median / p90 / p95.
 * @param field - 字段名.
 * @returns 该字段的转换描述.
 */
function settingsEstimateStatField(field: string): SettingsFieldSpec {
  return {
    field,
    format: value => isEstimateStat(value) ? value : '',
    parse: text => isEstimateStat(text) ? { kind: 'set', value: text } : undefined,
  }
}

/** 卡片读到的状态. */
export interface LimitTimeoutCardState extends SettingsFormShell {
  /** 默认等待上限字段. */
  defaultLimitMs: SettingsFieldState
  /** 硬天花板字段. */
  hardLimitMs: SettingsFieldState
  /** 是否允许会话内提升. */
  allowEscalation: SettingsFieldState
  /** 是否要求显式等待时长. */
  requireExplicitJobWait: SettingsFieldState
  /** 是否屏蔽重复调用提醒. */
  suppressRepeatReminder: SettingsFieldState
  /** 是否启用 ETA 守护. */
  enabled: SettingsFieldState
  /** 告警系数. */
  factor: SettingsFieldState
  /** 估算统计量枚举. */
  estimateStat: SettingsFieldState
  /** 最少成功样本数. */
  minSamples: SettingsFieldState
  /** 尾部安全系数. */
  tailFactor: SettingsFieldState
  /** 告警线下限. */
  minEstimateMs: SettingsFieldState
  /** 告警线上限. */
  maxBudgetMs: SettingsFieldState
  /** 每个指纹保留的样本数. */
  sampleWindow: SettingsFieldState
  /** 样本保留天数. */
  retentionDays: SettingsFieldState
}

/** 卡片注册时注入给组件的面. */
export interface LimitTimeoutCardFace extends SettingsFormActions {
  hooks: {
    /** 组件通过它读快照 (useLimitTimeoutCard). */
    limitTimeoutCard: SnapshotStore<LimitTimeoutCardState>
  }
}

/** 把本插件条目的配置表单桥接成配置卡片的暂存表单. */
export class LimitTimeoutSettingsForm {
  private readonly form: SettingsFormModel<LimitTimeoutSettings>
  private readonly store: SnapshotStore<LimitTimeoutCardState>

  /**
   * @param scope - 本插件 profile 条目的共享配置表单 (ctx.configForms.get).
   */
  constructor(scope: SettingsFormScope<LimitTimeoutSettings>) {
    this.form = new SettingsFormModel(scope, [
      settingsNumberField(DEFAULT_LIMIT_FIELD),
      settingsNumberField(HARD_LIMIT_FIELD),
      settingsBooleanField(ALLOW_ESCALATION_FIELD),
      settingsBooleanField(REQUIRE_EXPLICIT_JOB_WAIT_FIELD),
      settingsBooleanField(SUPPRESS_REPEAT_REMINDER_FIELD),
      settingsBooleanField(ENABLED_FIELD),
      settingsConstrainedNumberField(FACTOR_FIELD, value => value > 0),
      settingsEstimateStatField(ESTIMATE_STAT_FIELD),
      settingsConstrainedNumberField(MIN_SAMPLES_FIELD, value => Number.isInteger(value) && value >= 1),
      settingsConstrainedNumberField(TAIL_FACTOR_FIELD, value => value >= 0),
      settingsConstrainedNumberField(MIN_ESTIMATE_MS_FIELD, value => Number.isInteger(value) && value >= 0),
      settingsConstrainedNumberField(MAX_BUDGET_MS_FIELD, value => Number.isInteger(value) && value >= 1),
      settingsConstrainedNumberField(SAMPLE_WINDOW_FIELD, value => Number.isInteger(value) && value >= 1),
      settingsConstrainedNumberField(RETENTION_DAYS_FIELD, value => Number.isInteger(value) && value >= 1),
    ])
    this.store = this.form.bind(() => ({
      ...this.form.shell(),
      defaultLimitMs: this.form.field(DEFAULT_LIMIT_FIELD),
      hardLimitMs: this.form.field(HARD_LIMIT_FIELD),
      allowEscalation: this.form.field(ALLOW_ESCALATION_FIELD),
      requireExplicitJobWait: this.form.field(REQUIRE_EXPLICIT_JOB_WAIT_FIELD),
      suppressRepeatReminder: this.form.field(SUPPRESS_REPEAT_REMINDER_FIELD),
      enabled: this.form.field(ENABLED_FIELD),
      factor: this.form.field(FACTOR_FIELD),
      estimateStat: this.form.field(ESTIMATE_STAT_FIELD),
      minSamples: this.form.field(MIN_SAMPLES_FIELD),
      tailFactor: this.form.field(TAIL_FACTOR_FIELD),
      minEstimateMs: this.form.field(MIN_ESTIMATE_MS_FIELD),
      maxBudgetMs: this.form.field(MAX_BUDGET_MS_FIELD),
      sampleWindow: this.form.field(SAMPLE_WINDOW_FIELD),
      retentionDays: this.form.field(RETENTION_DAYS_FIELD),
    }))
  }

  /**
   * 构造 slot 注册要注入的面.
   * @returns 快照 hook 与表单动作.
   */
  inject(): LimitTimeoutCardFace {
    return { hooks: { limitTimeoutCard: this.store }, ...this.form.actions() }
  }

  /** 释放对配置表单的订阅. */
  dispose(): void {
    this.form.dispose()
  }
}
