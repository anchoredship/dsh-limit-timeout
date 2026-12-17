import z from "@deepseek-ai/schemastery";
import { Context, Volatile } from "@deepseek-ai/cordis";
//#region src/shared.d.ts
/** 估算耗时 E 支持的统计量. */
declare const VALID_ESTIMATE_STATS: readonly ["median", "p90", "p95"];
/** 估算耗时 E 的统计量类型. */
type EstimateStat = (typeof VALID_ESTIMATE_STATS)[number];
//#endregion
//#region src/settings.d.ts
/** Loader 投影到 settings 页面的实时配置引用. */
interface LimitTimeoutConfig {
  defaultLimitMs: Volatile<number>;
  hardLimitMs: Volatile<number>;
  allowEscalation: Volatile<boolean>;
  requireExplicitJobWaitMs: Volatile<boolean>;
  suppressRepeatToolReminders: Volatile<boolean>;
  enabled: Volatile<boolean>;
  factor: Volatile<number>;
  estimateStat: Volatile<EstimateStat>;
  minSamples: Volatile<number>;
  tailFactor: Volatile<number>;
  minEstimateMs: Volatile<number>;
  maxBudgetMs: Volatile<number>;
  sampleWindow: Volatile<number>;
  retentionDays: Volatile<number>;
}
/** 插件配置 schema. */
declare const Config: z<Schemastery.ObjectS<NoInfer<{
  defaultLimitMs: z<number, number, "volatile-defined">;
  hardLimitMs: z<number, number, "volatile-defined">;
  allowEscalation: z<boolean, boolean, "volatile-defined">;
  requireExplicitJobWaitMs: z<boolean, boolean, "volatile-defined">;
  suppressRepeatToolReminders: z<boolean, boolean, "volatile-defined">;
  enabled: z<boolean, boolean, "volatile-defined">;
  factor: z<number, number, "volatile-defined">;
  estimateStat: z<"median" | "p90" | "p95", "median" | "p90" | "p95", "volatile-defined">;
  minSamples: z<number, number, "volatile-defined">;
  tailFactor: z<number, number, "volatile-defined">;
  minEstimateMs: z<number, number, "volatile-defined">;
  maxBudgetMs: z<number, number, "volatile-defined">;
  sampleWindow: z<number, number, "volatile-defined">;
  retentionDays: z<number, number, "volatile-defined">;
}>>, Schemastery.ObjectT<NoInfer<{
  defaultLimitMs: z<number, number, "volatile-defined">;
  hardLimitMs: z<number, number, "volatile-defined">;
  allowEscalation: z<boolean, boolean, "volatile-defined">;
  requireExplicitJobWaitMs: z<boolean, boolean, "volatile-defined">;
  suppressRepeatToolReminders: z<boolean, boolean, "volatile-defined">;
  enabled: z<boolean, boolean, "volatile-defined">;
  factor: z<number, number, "volatile-defined">;
  estimateStat: z<"median" | "p90" | "p95", "median" | "p90" | "p95", "volatile-defined">;
  minSamples: z<number, number, "volatile-defined">;
  tailFactor: z<number, number, "volatile-defined">;
  minEstimateMs: z<number, number, "volatile-defined">;
  maxBudgetMs: z<number, number, "volatile-defined">;
  sampleWindow: z<number, number, "volatile-defined">;
  retentionDays: z<number, number, "volatile-defined">;
}>>, "plain">;
//#endregion
//#region src/index.d.ts
declare const name = "dsh-eta-guard";
declare const inject: string[];
/**
 * 装载设置绑定, 拦截器, 申请工具与提示说明.
 * @param ctx - Host 插件上下文.
 */
declare function apply(ctx: Context, config: LimitTimeoutConfig): void;
//#endregion
export { Config, apply, inject, name };
//# sourceMappingURL=index.d.ts.map