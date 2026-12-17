window.__ModuleLoader__.load({
	id: "dsh-eta-guard",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
		let _deepseek_ai_dsh_client_ui_primitives = require("@deepseek-ai/dsh-client-ui-primitives");
		let react_jsx_runtime = require("react/jsx-runtime");
		//#region src/shared.ts
		/**
		* Host 与 Client 共享的标识, 字段名, 默认值与解码逻辑. 两侧都从这里导入,
		* 避免各自复制字符串常量.
		* @module dsh-eta-guard/shared
		*/
		/** 插件标识: settings namespace, patch row id 与 client 注册 id 三者一致. */
		const PLUGIN_ID = "dsh-eta-guard";
		/** 全局默认允许等待上限 (毫秒) 的字段名. */
		const DEFAULT_LIMIT_FIELD = "defaultLimitMs";
		/** 硬天花板 (毫秒) 的字段名: 会话提升也不可超越. */
		const HARD_LIMIT_FIELD = "hardLimitMs";
		/** 是否允许模型在会话中申请提升的字段名. */
		const ALLOW_ESCALATION_FIELD = "allowEscalation";
		/** job_output 的 wait 是否必须显式给出 timeout_ms 的字段名. */
		const REQUIRE_EXPLICIT_JOB_WAIT_FIELD = "requireExplicitJobWaitMs";
		/** 是否屏蔽重复工具调用提醒注入的字段名. */
		const SUPPRESS_REPEAT_REMINDER_FIELD = "suppressRepeatToolReminders";
		/** 是否启用 ETA 守护的字段名. */
		const ENABLED_FIELD = "enabled";
		/** 告警线中 factor × E 的字段名. */
		const FACTOR_FIELD = "factor";
		/** 估算耗时 E 采用的样本统计量字段名. */
		const ESTIMATE_STAT_FIELD = "estimateStat";
		/** 最少成功样本数字段名. */
		const MIN_SAMPLES_FIELD = "minSamples";
		/** 尾部安全线中 tailFactor × p95 的字段名. */
		const TAIL_FACTOR_FIELD = "tailFactor";
		/** 告警线下限字段名. */
		const MIN_ESTIMATE_MS_FIELD = "minEstimateMs";
		/** 告警线上限字段名. */
		const MAX_BUDGET_MS_FIELD = "maxBudgetMs";
		/** 每个指纹保留的最近成功样本数字段名. */
		const SAMPLE_WINDOW_FIELD = "sampleWindow";
		/** 历史样本过期天数字段名. */
		const RETENTION_DAYS_FIELD = "retentionDays";
		/** 全局默认等待上限: 2 分钟. */
		const DEFAULT_LIMIT_MS = 12e4;
		/** 硬天花板默认值: 30 分钟. */
		const DEFAULT_HARD_LIMIT_MS = 18e5;
		/** 估算耗时 E 支持的统计量. */
		const VALID_ESTIMATE_STATS = [
			"median",
			"p90",
			"p95"
		];
		/** 是否为合法的 estimateStat 枚举值. */
		function isEstimateStat(value) {
			return typeof value === "string" && VALID_ESTIMATE_STATS.includes(value);
		}
		//#endregion
		//#region src/client/locales.ts
		/** 本插件字典的命名空间, 与包名一致. */
		const NS = PLUGIN_ID;
		/** English copy. */
		const en = {
			description: "Cap how long a tool call may wait, and learn when a command is taking longer than usual.",
			defaultLimit: "Default wait limit (ms)",
			defaultLimitHint: "How long one tool call may wait unless the session raises it.",
			hardLimit: "Hard ceiling (ms)",
			hardLimitHint: "The ceiling no session raise may exceed; it must not be below the default limit.",
			allowEscalation: "Allow per-session raises",
			allowEscalationHint: "Let the model ask you to raise the limit for the current session.",
			requireExplicitJobWait: "Require an explicit job wait",
			requireExplicitJobWaitHint: "Every job_output wait must name its timeout_ms instead of taking the default.",
			suppressRepeatReminder: "Suppress repeat-call reminders",
			suppressRepeatReminderHint: "Stop injecting the reminder that a tool call was repeated.",
			etaSectionTitle: "Estimated-time guard",
			enabled: "Enable estimated-time guard",
			enabledHint: "Record how long successful commands take and use the estimate to set a timeout for later calls. Turn off to stop learning and ETA checks.",
			factor: "Alert factor",
			factorHint: "Alert threshold includes factor × estimated time (E). Recommended: 1–20; decimals are allowed.",
			estimateStat: "Estimate statistic",
			estimateStatHint: "Which statistic of recent successful durations is used as E.",
			statMedian: "Median",
			statP90: "P90",
			statP95: "P95",
			minSamples: "Minimum samples",
			minSamplesHint: "Below this many successes the command is still learning: record only, with no timeout requirement.",
			tailFactor: "Tail safety factor",
			tailFactorHint: "Also require the alert threshold to be at least tailFactor × P95. Set 0 to ignore the tail; recommended: 0–5; decimals are allowed.",
			minEstimateMs: "Minimum alert threshold (ms)",
			minEstimateMsHint: "Alert threshold floor. Must not exceed the maximum budget.",
			maxBudgetMs: "Maximum alert budget (ms)",
			maxBudgetMsHint: "Alert threshold ceiling. Must not be below the minimum threshold.",
			sampleWindow: "Samples per fingerprint",
			sampleWindowHint: "Keep only the most recent successful durations for each normalized command and directory. Recommended: 10–500.",
			retentionDays: "Sample retention (days)",
			retentionDaysHint: "Successful samples older than this are discarded. Recommended: 7–365.",
			overridden: "Overridden",
			reset: "Reset to default",
			invalidNumber: "Enter a whole number of milliseconds, or leave blank to use the default.",
			invalidPositiveNumber: "Enter a finite number greater than 0.",
			invalidNonNegativeNumber: "Enter a finite number greater than or equal to 0.",
			invalidPositiveInteger: "Enter an integer greater than or equal to 1.",
			invalidNonNegativeInteger: "Enter a whole number of milliseconds greater than or equal to 0.",
			readOnly: "This deployment stores settings read-only.",
			unavailable: "This plugin is not loaded, so it cannot be configured right now.",
			save: "Save",
			saving: "Saving...",
			saveFailed: "Save rejected: check the allowed ranges and the lower/upper-bound relationships. Your drafts were kept."
		};
		/** Simplified Chinese copy. */
		const zh = {
			description: "限制单次工具调用能让调用方等待多久，并根据历史耗时判断命令是否异常变慢。",
			defaultLimit: "默认等待上限 (毫秒)",
			defaultLimitHint: "没有会话提升时, 单次工具调用最多等待多久.",
			hardLimit: "硬天花板 (毫秒)",
			hardLimitHint: "任何会话提升都不得超过它; 不能低于默认等待上限.",
			allowEscalation: "允许会话内提升",
			allowEscalationHint: "允许模型向你申请为当前会话提高上限.",
			requireExplicitJobWait: "必须显式给出等待时长",
			requireExplicitJobWaitHint: "job_output 的每次等待都必须写明 timeout_ms, 不能取默认值.",
			suppressRepeatReminder: "屏蔽重复调用提醒",
			suppressRepeatReminderHint: "不再注入 \"同一工具调用被重复\" 的提醒.",
			etaSectionTitle: "ETA 守护（估计耗时）",
			enabled: "启用 ETA 守护",
			enabledHint: "记录成功命令的耗时，并在样本足够时用估算结果约束后续调用的超时时间。关闭后停止学习与 ETA 检查。",
			factor: "告警系数 factor",
			factorHint: "告警线包含 factor × 估算耗时 E；建议 1–20，可填小数。",
			estimateStat: "估算统计量",
			estimateStatHint: "从最近的成功耗时样本里取哪个统计量作为 E。",
			statMedian: "中位数 (median)",
			statP90: "P90 分位",
			statP95: "P95 分位",
			minSamples: "最少样本数",
			minSamplesHint: "成功样本少于这个数量时仍处于学习中：只记录耗时，不约束 timeoutMs。",
			tailFactor: "尾部安全系数",
			tailFactorHint: "告警线还要不小于 tailFactor × P95；填 0 关闭尾部项，建议 0–5，可填小数。",
			minEstimateMs: "告警线下限（毫秒）",
			minEstimateMsHint: "无论估算多低，告警线至少为这个值；不得高于最高预算。",
			maxBudgetMs: "告警线上限（毫秒）",
			maxBudgetMsHint: "告警线最多为这个值，即最高预算；不得低于告警线下限。",
			sampleWindow: "每个指纹保留样本数",
			sampleWindowHint: "每个命令指纹只保留最近的成功耗时样本；建议 10–500。",
			retentionDays: "样本保留天数",
			retentionDaysHint: "超过这个天数的历史样本会被清理；建议 7–365。",
			overridden: "已覆盖",
			reset: "恢复默认",
			invalidNumber: "请填整数毫秒数; 留空表示使用默认值.",
			invalidPositiveNumber: "请输入大于 0 的有限数（可填小数）。",
			invalidNonNegativeNumber: "请输入大于等于 0 的有限数（可填小数）。",
			invalidPositiveInteger: "请输入大于等于 1 的整数。",
			invalidNonNegativeInteger: "请输入大于等于 0 的整数毫秒数。",
			readOnly: "本部署的设置为只读.",
			unavailable: "该插件当前未加载, 暂时无法配置.",
			save: "保存",
			saving: "保存中...",
			saveFailed: "保存失败：请检查数值范围及上下限关系后重试；你的修改仍保留着。"
		};
		/**
		* 表单框架要的文案, 从本插件字典取.
		* @param t - 本插件字典的读取函数.
		* @returns 共享设置表单渲染的标签.
		*/
		function formLabels(t) {
			return {
				unavailable: t("unavailable"),
				readOnly: t("readOnly"),
				saveFailed: t("saveFailed"),
				save: t("save"),
				saving: t("saving")
			};
		}
		//#endregion
		//#region src/client/fields.tsx
		/**
		* 配置卡片里的自绘字段行: 开关与枚举选择.
		*
		* 官方字段控件只覆盖文本与数字, 开关/枚举由这里用官方 Switch 与带语义 token 的原生
		* select 拼出, 排版沿用官方 fields.module.css 的尺寸与间距.
		*/
		/**
		* 渲染一行开关字段.
		* @param props - 字段文案, 当前值与动作.
		* @returns 该字段行.
		*/
		function SwitchField(props) {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: "dsh-lt-field",
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					className: "dsh-lt-head",
					children: [
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: "dsh-lt-label",
							id: `${props.id}-label`,
							children: props.label
						}),
						props.overridden ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
							className: "dsh-lt-badges",
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Tag, {
								tone: "neutral",
								children: props.overriddenLabel
							}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
								type: "button",
								className: "dsh-lt-reset",
								disabled: props.disabled,
								onClick: props.onReset,
								children: props.resetLabel
							})]
						}) : null,
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Switch, {
							checked: props.checked,
							label: props.label,
							disabled: props.disabled,
							onChange: props.onToggle
						})
					]
				}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
					className: "dsh-lt-hint",
					children: props.hint
				})]
			});
		}
		/**
		* 渲染一行枚举选择字段.
		* @param props - 字段文案, 当前值, 可选项与动作.
		* @returns 该字段行.
		*/
		function SelectField(props) {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: "dsh-lt-field",
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					className: "dsh-lt-head",
					children: [
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("label", {
							className: "dsh-lt-label",
							htmlFor: props.id,
							children: props.label
						}),
						props.overridden ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
							className: "dsh-lt-badges",
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Tag, {
								tone: "neutral",
								children: props.overriddenLabel
							}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
								type: "button",
								className: "dsh-lt-reset",
								disabled: props.disabled,
								onClick: props.onReset,
								children: props.resetLabel
							})]
						}) : null,
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("select", {
							id: props.id,
							className: "dsh-lt-select",
							value: props.value,
							disabled: props.disabled,
							onChange: (event) => {
								props.onChange(event.target.value);
							},
							children: props.options.map((option) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
								value: option.value,
								children: option.label
							}, option.value))
						})
					]
				}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
					className: "dsh-lt-hint",
					children: props.hint
				})]
			});
		}
		//#endregion
		//#region src/client/format.ts
		/**
		* Client 侧的时长格式化: 把毫秒数说成人话, 用在字段说明里.
		* @module dsh-eta-guard/client/format
		*/
		/** 毫秒数的中文可读形态, 用在说明文字里. */
		function formatMsHint(ms) {
			if (ms % 36e5 === 0) return `${String(ms / 36e5)} 小时`;
			if (ms % 6e4 === 0) return `${String(ms / 6e4)} 分钟`;
			if (ms % 1e3 === 0) return `${String(ms / 1e3)} 秒`;
			return `${String(ms)} 毫秒`;
		}
		//#endregion
		//#region src/client/settings-card.tsx
		/**
		* 草稿文本对应的毫秒数, 空或非法时退回给定的默认值.
		* @param text - 字段草稿文本.
		* @param fallback - 回退用的默认值.
		* @returns 用于说明文字的毫秒数.
		*/
		function draftMs(text, fallback) {
			const trimmed = text.trim();
			if (trimmed === "") return fallback;
			const parsed = Number(trimmed);
			return Number.isFinite(parsed) ? parsed : fallback;
		}
		/**
		* 渲染卡片的一行简介或配置表单, 由插件页的 view 决定.
		* @param props - 页面要的视图, 字典, 表单快照与动作.
		* @returns 简介文本或配置表单.
		*/
		function LimitTimeoutSettingsCard(props) {
			const { t } = props;
			const state = props.useLimitTimeoutCard((snapshot) => snapshot);
			if (props.view === "summary") return t("description");
			const disabled = !state.writable;
			const switchField = (id, label, hint, fieldName, fieldState) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)(SwitchField, {
				id,
				label,
				hint,
				checked: fieldState.text === "true",
				overridden: fieldState.overridden,
				overriddenLabel: t("overridden"),
				resetLabel: t("reset"),
				disabled,
				onToggle: (next) => {
					props.edit(fieldName, next ? "true" : "false");
				},
				onReset: () => {
					props.resetField(fieldName);
				}
			});
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(_deepseek_ai_dsh_client_ui_primitives.SettingsForm, {
				labels: formLabels(t),
				state,
				onSave: props.save,
				onDiscard: props.discard,
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.SettingsValueField, {
						id: "plugin-config-limit-timeout-default",
						label: t("defaultLimit"),
						hint: t("defaultLimitHint") + " (" + formatMsHint(draftMs(state.defaultLimitMs.text, DEFAULT_LIMIT_MS)) + ")",
						overriddenLabel: t("overridden"),
						resetLabel: t("reset"),
						invalidLabel: t("invalidNumber"),
						numeric: true,
						disabled,
						...state.defaultLimitMs,
						onEdit: (text) => {
							props.edit(DEFAULT_LIMIT_FIELD, text);
						},
						onReset: () => {
							props.resetField(DEFAULT_LIMIT_FIELD);
						}
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.SettingsValueField, {
						id: "plugin-config-limit-timeout-hard",
						label: t("hardLimit"),
						hint: t("hardLimitHint") + " (" + formatMsHint(draftMs(state.hardLimitMs.text, DEFAULT_HARD_LIMIT_MS)) + ")",
						overriddenLabel: t("overridden"),
						resetLabel: t("reset"),
						invalidLabel: t("invalidNumber"),
						numeric: true,
						disabled,
						...state.hardLimitMs,
						onEdit: (text) => {
							props.edit(HARD_LIMIT_FIELD, text);
						},
						onReset: () => {
							props.resetField(HARD_LIMIT_FIELD);
						}
					}),
					switchField("plugin-config-limit-timeout-escalation", t("allowEscalation"), t("allowEscalationHint"), ALLOW_ESCALATION_FIELD, state.allowEscalation),
					switchField("plugin-config-limit-timeout-explicit-wait", t("requireExplicitJobWait"), t("requireExplicitJobWaitHint"), REQUIRE_EXPLICIT_JOB_WAIT_FIELD, state.requireExplicitJobWait),
					switchField("plugin-config-limit-timeout-repeat", t("suppressRepeatReminder"), t("suppressRepeatReminderHint"), SUPPRESS_REPEAT_REMINDER_FIELD, state.suppressRepeatReminder),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
						className: "dsh-lt-section",
						"aria-labelledby": "plugin-config-eta-title",
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h3", {
								className: "dsh-lt-section-title",
								id: "plugin-config-eta-title",
								children: t("etaSectionTitle")
							}),
							switchField("plugin-config-eta-enabled", t("enabled"), t("enabledHint"), ENABLED_FIELD, state.enabled),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.SettingsValueField, {
								id: "plugin-config-eta-factor",
								label: t("factor"),
								hint: t("factorHint"),
								overriddenLabel: t("overridden"),
								resetLabel: t("reset"),
								invalidLabel: t("invalidPositiveNumber"),
								disabled,
								...state.factor,
								onEdit: (text) => {
									props.edit(FACTOR_FIELD, text);
								},
								onReset: () => {
									props.resetField(FACTOR_FIELD);
								}
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)(SelectField, {
								id: "plugin-config-eta-stat",
								label: t("estimateStat"),
								hint: t("estimateStatHint"),
								value: state.estimateStat.text,
								options: [
									{
										value: "median",
										label: t("statMedian")
									},
									{
										value: "p90",
										label: t("statP90")
									},
									{
										value: "p95",
										label: t("statP95")
									}
								],
								overridden: state.estimateStat.overridden,
								overriddenLabel: t("overridden"),
								resetLabel: t("reset"),
								disabled,
								onChange: (next) => {
									props.edit(ESTIMATE_STAT_FIELD, next);
								},
								onReset: () => {
									props.resetField(ESTIMATE_STAT_FIELD);
								}
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.SettingsValueField, {
								id: "plugin-config-eta-min-samples",
								label: t("minSamples"),
								hint: t("minSamplesHint"),
								overriddenLabel: t("overridden"),
								resetLabel: t("reset"),
								invalidLabel: t("invalidPositiveInteger"),
								numeric: true,
								disabled,
								...state.minSamples,
								onEdit: (text) => {
									props.edit(MIN_SAMPLES_FIELD, text);
								},
								onReset: () => {
									props.resetField(MIN_SAMPLES_FIELD);
								}
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.SettingsValueField, {
								id: "plugin-config-eta-tail-factor",
								label: t("tailFactor"),
								hint: t("tailFactorHint"),
								overriddenLabel: t("overridden"),
								resetLabel: t("reset"),
								invalidLabel: t("invalidNonNegativeNumber"),
								disabled,
								...state.tailFactor,
								onEdit: (text) => {
									props.edit(TAIL_FACTOR_FIELD, text);
								},
								onReset: () => {
									props.resetField(TAIL_FACTOR_FIELD);
								}
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.SettingsValueField, {
								id: "plugin-config-eta-min-estimate",
								label: t("minEstimateMs"),
								hint: t("minEstimateMsHint"),
								overriddenLabel: t("overridden"),
								resetLabel: t("reset"),
								invalidLabel: t("invalidNonNegativeInteger"),
								numeric: true,
								disabled,
								...state.minEstimateMs,
								onEdit: (text) => {
									props.edit(MIN_ESTIMATE_MS_FIELD, text);
								},
								onReset: () => {
									props.resetField(MIN_ESTIMATE_MS_FIELD);
								}
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.SettingsValueField, {
								id: "plugin-config-eta-max-budget",
								label: t("maxBudgetMs"),
								hint: t("maxBudgetMsHint"),
								overriddenLabel: t("overridden"),
								resetLabel: t("reset"),
								invalidLabel: t("invalidPositiveInteger"),
								numeric: true,
								disabled,
								...state.maxBudgetMs,
								onEdit: (text) => {
									props.edit(MAX_BUDGET_MS_FIELD, text);
								},
								onReset: () => {
									props.resetField(MAX_BUDGET_MS_FIELD);
								}
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.SettingsValueField, {
								id: "plugin-config-eta-sample-window",
								label: t("sampleWindow"),
								hint: t("sampleWindowHint"),
								overriddenLabel: t("overridden"),
								resetLabel: t("reset"),
								invalidLabel: t("invalidPositiveInteger"),
								numeric: true,
								disabled,
								...state.sampleWindow,
								onEdit: (text) => {
									props.edit(SAMPLE_WINDOW_FIELD, text);
								},
								onReset: () => {
									props.resetField(SAMPLE_WINDOW_FIELD);
								}
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.SettingsValueField, {
								id: "plugin-config-eta-retention-days",
								label: t("retentionDays"),
								hint: t("retentionDaysHint"),
								overriddenLabel: t("overridden"),
								resetLabel: t("reset"),
								invalidLabel: t("invalidPositiveInteger"),
								numeric: true,
								disabled,
								...state.retentionDays,
								onEdit: (text) => {
									props.edit(RETENTION_DAYS_FIELD, text);
								},
								onReset: () => {
									props.resetField(RETENTION_DAYS_FIELD);
								}
							})
						]
					})
				]
			});
		}
		//#endregion
		//#region src/client/settings-form.ts
		/**
		* 布尔字段的草稿编码: 官方模型只解析文本字段, 布尔值以 `true` / `false` 暂存.
		* @param field - 字段名.
		* @returns 该字段的转换描述.
		*/
		function settingsBooleanField(field) {
			return {
				field,
				format: (value) => typeof value === "boolean" ? String(value) : "",
				parse: (text) => text === "true" ? {
					kind: "set",
					value: true
				} : text === "false" ? {
					kind: "set",
					value: false
				} : void 0
			};
		}
		/**
		* 带本地可解析性约束的数值字段. 约束只决定草稿是否可解析; 跨字段关系仍由 Host 校验.
		* @param field - 字段名.
		* @param accepts - 草稿数值是否满足该字段的硬约束.
		* @returns 该字段的转换描述.
		*/
		function settingsConstrainedNumberField(field, accepts) {
			return {
				field,
				format: (value) => typeof value === "number" ? String(value) : "",
				parse: (text) => {
					const trimmed = text.trim();
					if (trimmed === "") return { kind: "clear" };
					const parsed = Number(trimmed);
					return Number.isFinite(parsed) && accepts(parsed) ? {
						kind: "set",
						value: parsed
					} : void 0;
				}
			};
		}
		/**
		* 估算统计量枚举字段: 只接受 median / p90 / p95.
		* @param field - 字段名.
		* @returns 该字段的转换描述.
		*/
		function settingsEstimateStatField(field) {
			return {
				field,
				format: (value) => isEstimateStat(value) ? value : "",
				parse: (text) => isEstimateStat(text) ? {
					kind: "set",
					value: text
				} : void 0
			};
		}
		/** 把本插件条目的配置表单桥接成配置卡片的暂存表单. */
		var LimitTimeoutSettingsForm = class {
			form;
			store;
			/**
			* @param scope - 本插件 profile 条目的共享配置表单 (ctx.configForms.get).
			*/
			constructor(scope) {
				this.form = new _deepseek_ai_dsh_client_ui_primitives.SettingsFormModel(scope, [
					(0, _deepseek_ai_dsh_client_ui_primitives.settingsNumberField)(DEFAULT_LIMIT_FIELD),
					(0, _deepseek_ai_dsh_client_ui_primitives.settingsNumberField)(HARD_LIMIT_FIELD),
					settingsBooleanField(ALLOW_ESCALATION_FIELD),
					settingsBooleanField(REQUIRE_EXPLICIT_JOB_WAIT_FIELD),
					settingsBooleanField(SUPPRESS_REPEAT_REMINDER_FIELD),
					settingsBooleanField(ENABLED_FIELD),
					settingsConstrainedNumberField(FACTOR_FIELD, (value) => value > 0),
					settingsEstimateStatField(ESTIMATE_STAT_FIELD),
					settingsConstrainedNumberField(MIN_SAMPLES_FIELD, (value) => Number.isInteger(value) && value >= 1),
					settingsConstrainedNumberField(TAIL_FACTOR_FIELD, (value) => value >= 0),
					settingsConstrainedNumberField(MIN_ESTIMATE_MS_FIELD, (value) => Number.isInteger(value) && value >= 0),
					settingsConstrainedNumberField(MAX_BUDGET_MS_FIELD, (value) => Number.isInteger(value) && value >= 1),
					settingsConstrainedNumberField(SAMPLE_WINDOW_FIELD, (value) => Number.isInteger(value) && value >= 1),
					settingsConstrainedNumberField(RETENTION_DAYS_FIELD, (value) => Number.isInteger(value) && value >= 1)
				]);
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
					retentionDays: this.form.field(RETENTION_DAYS_FIELD)
				}));
			}
			/**
			* 构造 slot 注册要注入的面.
			* @returns 快照 hook 与表单动作.
			*/
			inject() {
				return {
					hooks: { limitTimeoutCard: this.store },
					...this.form.actions()
				};
			}
			/** 释放对配置表单的订阅. */
			dispose() {
				this.form.dispose();
			}
		};
		//#endregion
		//#region src/client/styles.ts
		/**
		* 配置卡片字段行的样式.
		*
		* 官方 SettingsForm 只覆盖文本与数字字段, 开关/枚举字段由本插件的
		* SwitchField/SelectField 自绘, 尺寸与间距对齐官方 fields.module.css,
		* 颜色只用 --dsw-alias-* 语义 token.
		* @module dsh-eta-guard/client/styles
		*/
		/** 样式标签标记. */
		const STYLE_ID = "dsh-eta-guard-client";
		const css = `
.dsh-lt-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 12px 0;
}
.dsh-lt-field + .dsh-lt-field {
  border-top: 0.5px solid var(--dsw-alias-border-l2);
}
.dsh-lt-head {
  display: flex;
  align-items: center;
  gap: 8px;
}
.dsh-lt-label {
  flex: 1;
  min-width: 0;
  color: var(--dsw-alias-label-primary);
  font-size: 13px;
  font-weight: 500;
  line-height: 1.5;
}
.dsh-lt-badges {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}
.dsh-lt-reset {
  padding: 0;
  border: none;
  background: none;
  color: var(--dsw-alias-label-secondary);
  font: inherit;
  font-size: 12px;
  line-height: 1.5;
  cursor: pointer;
}
.dsh-lt-reset:hover:not(:disabled) {
  color: var(--dsw-alias-label-primary);
}
.dsh-lt-reset:disabled {
  cursor: default;
}
.dsh-lt-select {
  min-width: 132px;
  max-width: 190px;
  padding: 6px 10px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 8px;
  background: var(--dsw-alias-bg-layer-1, transparent);
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 13px;
  line-height: 1.5;
}
.dsh-lt-select:disabled {
  opacity: 0.5;
  cursor: default;
}
.dsh-lt-select:focus-visible {
  outline: 2px solid var(--dsw-alias-label-primary);
  outline-offset: 2px;
}
.dsh-lt-hint {
  margin: 0;
  color: var(--dsw-alias-label-tertiary);
  font-size: 12px;
  line-height: 1.5;
}
.dsh-lt-section {
  display: flex;
  flex-direction: column;
  margin-top: 18px;
  padding-top: 18px;
  border-top: 1px solid var(--dsw-alias-border-l2);
}
.dsh-lt-section-title {
  margin: 0 0 2px;
  color: var(--dsw-alias-label-primary);
  font-size: 14px;
  font-weight: 600;
  line-height: 1.5;
}
`;
		/** 注入卡片字段样式一次; 重复调用为空操作. */
		function installStyles() {
			if (typeof document === "undefined") return;
			if (document.querySelector(`style[data-plugin-css="${STYLE_ID}"]`) !== null) return;
			const style = document.createElement("style");
			style.dataset.pluginCss = STYLE_ID;
			style.textContent = css;
			document.head.appendChild(style);
		}
		//#endregion
		//#region src/client/index.ts
		/** 页面依赖的服务: configForms 提供配置通道, slots 提供注册面, locale 提供字典. */
		const inject = [
			"configForms",
			"slots",
			"locale"
		];
		/**
		* 绑定 profile 条目表单并注册插件页的配置卡片.
		* @param ctx - Web Client 插件上下文.
		*/
		function apply(ctx) {
			installStyles();
			const scope = ctx.configForms.get(PLUGIN_ID);
			ctx.effect(() => ctx.locale.register(NS, {
				zh,
				en
			}), `${PLUGIN_ID}: dictionaries`);
			const card = new LimitTimeoutSettingsForm(scope);
			ctx.effect(() => () => {
				card.dispose();
			}, `${PLUGIN_ID}: settings form`);
			ctx.effect(() => ctx.configForms.whileServed([PLUGIN_ID], () => ctx.slots.inject("plugins.bundle.config", () => ctx.slots.register({
				name: "plugins.bundle.config",
				key: PLUGIN_ID,
				locale: NS,
				inject: () => card.inject()
			}, LimitTimeoutSettingsCard))), `${PLUGIN_ID}: plugins page card`);
		}
		//#endregion
		exports.apply = apply;
		exports.inject = inject;
		return module.exports;
	}
});

//# sourceMappingURL=client.js.map