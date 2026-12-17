/**
 * dsh-eta-guard Host 半区.
 *
 * 限制一次工具调用可以让调用方等待多久: 全局默认上限来自设置界面, 模型可以
 * 通过 `request_wait_extension` 在会话中向用户申请提升 (仅本进程内生效). 超限
 * 的调用在 `tools/pre-execute` 被拒绝, 理由里给出替代做法.
 * @module dsh-eta-guard
 */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-settings'
import type {} from '@deepseek-ai/dsh-system-prompt'
import type { ToolExecution } from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-user-approval'
import { createRequestWaitExtensionTool } from './extension-tool.ts'
import { HistoryStore, defaultHistoryPath } from './history.ts'
import { createWaitGuardListener, decideWaitGuard } from './intercept.ts'
import { describeWaitBudget } from './limits.ts'
import { createEtaRuntime } from './runtime-guard.ts'
import { SessionWaitLimits } from './session-limits.ts'
import { type LimitTimeoutConfig, readLimitTimeoutSettings, validateLimitTimeoutSettings } from './settings.ts'
import { PLUGIN_ID, type LimitTimeoutSettings } from './shared.ts'

export { Config } from './settings.ts'
import { createSuppressReminderListener } from './suppress.ts'

export const name = PLUGIN_ID

export const inject = ['tools']

/**
 * 等待预算说明在系统提示里的位置: 紧跟 approval 策略 (115) 之后, 早于子代理
 * 委派说明 (120). 该位置由 harness 集中分配, 这里取相邻的空档.
 */
const WAIT_BUDGET_CONTEXT_ORDER = 117

/**
 * 装载设置绑定, 拦截器, 申请工具与提示说明.
 * @param ctx - Host 插件上下文.
 */
export function apply(ctx: Context, config: LimitTimeoutConfig): void {
  const sessionLimits = new SessionWaitLimits()
  const readSettings = (): LimitTimeoutSettings => readLimitTimeoutSettings(config)
  const initial = readSettings()
  validateLimitTimeoutSettings(initial)

  // volatile 更新与设置保存都会经过这里. 先交给内层拿到 schema 解析后的候选,
  // 再校验跨字段关系; 非法候选抛错后 Loader/ConfigEditor 会保留原配置.
  ctx.on('internal/config', (fiber, next) => {
    const candidate = next()
    if (fiber !== ctx.fiber) return candidate
    validateLimitTimeoutSettings(readLimitTimeoutSettings(candidate as LimitTimeoutConfig))
    return candidate
  }, { prepend: true })

  ctx.logger.info(
    '%s: settings bound (defaultLimitMs=%d ms, hardLimitMs=%d ms, enabled=%s, factor=%s, minSamples=%d)',
    PLUGIN_ID,
    initial.defaultLimitMs,
    initial.hardLimitMs,
    String(initial.enabled),
    String(initial.factor),
    initial.minSamples,
  )

  ctx.inject(['systemPrompt'], (promptCtx) => {
    promptCtx.systemPrompt.context({
      name: 'limit-timeout:budget',
      order: WAIT_BUDGET_CONTEXT_ORDER,
      text: (context) => {
        const session = context.agent?.session
        const current = readSettings()
        const sessionLimitMs = sessionLimits.limitOf(session, current.defaultLimitMs, current.hardLimitMs)
        return describeWaitBudget({ settings: current, sessionLimitMs, raised: sessionLimitMs > current.defaultLimitMs })
      },
    })
  })

  const log = (message: string): void => { ctx.logger.info('%s: %s', PLUGIN_ID, message) }

  const policy = { settings: readSettings, sessionLimits, log }
  ctx.tools.register(createRequestWaitExtensionTool(ctx, policy))
  ctx.on('tools/pre-execute', createWaitGuardListener(policy), { prepend: true })

  const history = new HistoryStore({
    filePath: defaultHistoryPath(),
    policy: () => {
      const current = readSettings()
      return { sampleWindow: current.sampleWindow, retentionDays: current.retentionDays }
    },
    warn: message => { ctx.logger.warn('%s: %s', PLUGIN_ID, message) },
  })
  const sessionCwd = (exec: ToolExecution): string | undefined => {
    // 服务可能在 apply() 之后才挂载, 每次按调用读取, 且只做无 I/O 的当前目录查询.
    const workingDirectory = ctx.get('workingDirectory') as { get(session: object): string } | undefined
    if (exec.agent === undefined || workingDirectory === undefined) return undefined
    try {
      return workingDirectory.get(exec.agent.session)
    } catch {
      return undefined
    }
  }
  const etaRuntime = createEtaRuntime({
    settings: readSettings,
    history,
    sessionLimits,
    waitPolicy: policy,
    sessionCwd,
    log,
  })
  // 现有等待上限监听器优先; ETA 监听器也前置, 以免普通策略先返回 ask 时漏掉约束.
  // 两者先后顺序不影响结果: ETA 会先检查现有等待上限是否本来就会拒绝.
  ctx.on('tools/pre-execute', etaRuntime.beforeExecute, { prepend: true })
  ctx.on('tools/execute', etaRuntime.aroundExecute)

  // 下游策略可能提前允许, 或者审批期间配置发生变化. 派发前以最新预算复核.
  ctx.tools.guard(exec => {
    const decision = decideWaitGuard(exec, policy)
    return decision.kind === 'deny' ? decision.reason : undefined
  })

  // 重复工具调用提醒由别的插件在 post-execute 附加, 这里在进入模型请求前按
  // 设置过滤掉, 只影响模型看到的内容, 不改写会话日志.
  ctx.on('agent/pre-step', createSuppressReminderListener({
    settings: readSettings,
    log: message => { ctx.logger.debug('%s: %s', PLUGIN_ID, message) },
  }))

  ctx.logger.info('%s: host loaded', PLUGIN_ID)
}
