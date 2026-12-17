/**
 * 插件页里 dsh-eta-guard 卡片的配置页.
 *
 * 页面只在 Host 真的组合了本条目的期间注册 (configForms.whileServed).
 */
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import { SettingsForm, SettingsValueField } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import {
  ALLOW_ESCALATION_FIELD,
  DEFAULT_HARD_LIMIT_MS,
  DEFAULT_LIMIT_FIELD,
  DEFAULT_LIMIT_MS,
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
} from '../shared.ts'
import { SelectField, SwitchField } from './fields.tsx'
import { formatMsHint } from './format.ts'
import { formLabels } from './locales.ts'
import type { LimitTimeoutCardFace } from './settings-form.ts'

/** 组件拿到的 props. */
export type LimitTimeoutSettingsCardProps =
  PropsRuntime<'plugins.bundle.config'>
  & PropsLocale<'dsh-eta-guard'>
  & InjectFace<LimitTimeoutCardFace>

/**
 * 草稿文本对应的毫秒数, 空或非法时退回给定的默认值.
 * @param text - 字段草稿文本.
 * @param fallback - 回退用的默认值.
 * @returns 用于说明文字的毫秒数.
 */
function draftMs(text: string, fallback: number): number {
  const trimmed = text.trim()
  if (trimmed === '') return fallback
  const parsed = Number(trimmed)
  return Number.isFinite(parsed) ? parsed : fallback
}

/**
 * 渲染卡片的一行简介或配置表单, 由插件页的 view 决定.
 * @param props - 页面要的视图, 字典, 表单快照与动作.
 * @returns 简介文本或配置表单.
 */
export function LimitTimeoutSettingsCard(props: LimitTimeoutSettingsCardProps) {
  const { t } = props
  const state = props.useLimitTimeoutCard(snapshot => snapshot)
  if (props.view === 'summary') return t('description')
  const disabled = !state.writable

  const switchField = (
    id: string,
    label: string,
    hint: string,
    fieldName: string,
    fieldState: { text: string, overridden: boolean },
  ) => (
    <SwitchField
      id={id}
      label={label}
      hint={hint}
      checked={fieldState.text === 'true'}
      overridden={fieldState.overridden}
      overriddenLabel={t('overridden')}
      resetLabel={t('reset')}
      disabled={disabled}
      onToggle={(next) => { props.edit(fieldName, next ? 'true' : 'false') }}
      onReset={() => { props.resetField(fieldName) }}
    />
  )

  return (
    <SettingsForm labels={formLabels(t)} state={state} onSave={props.save} onDiscard={props.discard}>
      <SettingsValueField
        id="plugin-config-limit-timeout-default"
        label={t('defaultLimit')}
        hint={t('defaultLimitHint') + ' (' + formatMsHint(draftMs(state.defaultLimitMs.text, DEFAULT_LIMIT_MS)) + ')'}
        overriddenLabel={t('overridden')}
        resetLabel={t('reset')}
        invalidLabel={t('invalidNumber')}
        numeric
        disabled={disabled}
        {...state.defaultLimitMs}
        onEdit={(text) => { props.edit(DEFAULT_LIMIT_FIELD, text) }}
        onReset={() => { props.resetField(DEFAULT_LIMIT_FIELD) }}
      />
      <SettingsValueField
        id="plugin-config-limit-timeout-hard"
        label={t('hardLimit')}
        hint={t('hardLimitHint') + ' (' + formatMsHint(draftMs(state.hardLimitMs.text, DEFAULT_HARD_LIMIT_MS)) + ')'}
        overriddenLabel={t('overridden')}
        resetLabel={t('reset')}
        invalidLabel={t('invalidNumber')}
        numeric
        disabled={disabled}
        {...state.hardLimitMs}
        onEdit={(text) => { props.edit(HARD_LIMIT_FIELD, text) }}
        onReset={() => { props.resetField(HARD_LIMIT_FIELD) }}
      />
      {switchField(
        'plugin-config-limit-timeout-escalation',
        t('allowEscalation'),
        t('allowEscalationHint'),
        ALLOW_ESCALATION_FIELD,
        state.allowEscalation,
      )}
      {switchField(
        'plugin-config-limit-timeout-explicit-wait',
        t('requireExplicitJobWait'),
        t('requireExplicitJobWaitHint'),
        REQUIRE_EXPLICIT_JOB_WAIT_FIELD,
        state.requireExplicitJobWait,
      )}
      {switchField(
        'plugin-config-limit-timeout-repeat',
        t('suppressRepeatReminder'),
        t('suppressRepeatReminderHint'),
        SUPPRESS_REPEAT_REMINDER_FIELD,
        state.suppressRepeatReminder,
      )}
      <section className="dsh-lt-section" aria-labelledby="plugin-config-eta-title">
        <h3 className="dsh-lt-section-title" id="plugin-config-eta-title">{t('etaSectionTitle')}</h3>
        {switchField(
          'plugin-config-eta-enabled',
          t('enabled'),
          t('enabledHint'),
          ENABLED_FIELD,
          state.enabled,
        )}
        <SettingsValueField
          id="plugin-config-eta-factor"
          label={t('factor')}
          hint={t('factorHint')}
          overriddenLabel={t('overridden')}
          resetLabel={t('reset')}
          invalidLabel={t('invalidPositiveNumber')}
          disabled={disabled}
          {...state.factor}
          onEdit={(text) => { props.edit(FACTOR_FIELD, text) }}
          onReset={() => { props.resetField(FACTOR_FIELD) }}
        />
        <SelectField
          id="plugin-config-eta-stat"
          label={t('estimateStat')}
          hint={t('estimateStatHint')}
          value={state.estimateStat.text}
          options={[
            { value: 'median', label: t('statMedian') },
            { value: 'p90', label: t('statP90') },
            { value: 'p95', label: t('statP95') },
          ]}
          overridden={state.estimateStat.overridden}
          overriddenLabel={t('overridden')}
          resetLabel={t('reset')}
          disabled={disabled}
          onChange={(next) => { props.edit(ESTIMATE_STAT_FIELD, next) }}
          onReset={() => { props.resetField(ESTIMATE_STAT_FIELD) }}
        />
        <SettingsValueField
          id="plugin-config-eta-min-samples"
          label={t('minSamples')}
          hint={t('minSamplesHint')}
          overriddenLabel={t('overridden')}
          resetLabel={t('reset')}
          invalidLabel={t('invalidPositiveInteger')}
          numeric
          disabled={disabled}
          {...state.minSamples}
          onEdit={(text) => { props.edit(MIN_SAMPLES_FIELD, text) }}
          onReset={() => { props.resetField(MIN_SAMPLES_FIELD) }}
        />
        <SettingsValueField
          id="plugin-config-eta-tail-factor"
          label={t('tailFactor')}
          hint={t('tailFactorHint')}
          overriddenLabel={t('overridden')}
          resetLabel={t('reset')}
          invalidLabel={t('invalidNonNegativeNumber')}
          disabled={disabled}
          {...state.tailFactor}
          onEdit={(text) => { props.edit(TAIL_FACTOR_FIELD, text) }}
          onReset={() => { props.resetField(TAIL_FACTOR_FIELD) }}
        />
        <SettingsValueField
          id="plugin-config-eta-min-estimate"
          label={t('minEstimateMs')}
          hint={t('minEstimateMsHint')}
          overriddenLabel={t('overridden')}
          resetLabel={t('reset')}
          invalidLabel={t('invalidNonNegativeInteger')}
          numeric
          disabled={disabled}
          {...state.minEstimateMs}
          onEdit={(text) => { props.edit(MIN_ESTIMATE_MS_FIELD, text) }}
          onReset={() => { props.resetField(MIN_ESTIMATE_MS_FIELD) }}
        />
        <SettingsValueField
          id="plugin-config-eta-max-budget"
          label={t('maxBudgetMs')}
          hint={t('maxBudgetMsHint')}
          overriddenLabel={t('overridden')}
          resetLabel={t('reset')}
          invalidLabel={t('invalidPositiveInteger')}
          numeric
          disabled={disabled}
          {...state.maxBudgetMs}
          onEdit={(text) => { props.edit(MAX_BUDGET_MS_FIELD, text) }}
          onReset={() => { props.resetField(MAX_BUDGET_MS_FIELD) }}
        />
        <SettingsValueField
          id="plugin-config-eta-sample-window"
          label={t('sampleWindow')}
          hint={t('sampleWindowHint')}
          overriddenLabel={t('overridden')}
          resetLabel={t('reset')}
          invalidLabel={t('invalidPositiveInteger')}
          numeric
          disabled={disabled}
          {...state.sampleWindow}
          onEdit={(text) => { props.edit(SAMPLE_WINDOW_FIELD, text) }}
          onReset={() => { props.resetField(SAMPLE_WINDOW_FIELD) }}
        />
        <SettingsValueField
          id="plugin-config-eta-retention-days"
          label={t('retentionDays')}
          hint={t('retentionDaysHint')}
          overriddenLabel={t('overridden')}
          resetLabel={t('reset')}
          invalidLabel={t('invalidPositiveInteger')}
          numeric
          disabled={disabled}
          {...state.retentionDays}
          onEdit={(text) => { props.edit(RETENTION_DAYS_FIELD, text) }}
          onReset={() => { props.resetField(RETENTION_DAYS_FIELD) }}
        />
      </section>
    </SettingsForm>
  )
}
