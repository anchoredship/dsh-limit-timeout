import { defineTool } from "@deepseek-ai/dsh-tools";
import { createHmac, randomBytes } from "node:crypto";
import { mkdir, open, readFile, rename, rm, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, posix, resolve, win32 } from "node:path";
import z from "@deepseek-ai/schemastery";
//#region src/limits.ts
/**
* 模型可控的等待参数名: 单次调用里声明"我愿意等多久"的字段. `timeoutMs` 属于
* bash / pwsh 类工具, `timeout_ms` 属于 job_output 类工具.
*/
const WAIT_ARG_FIELDS = ["timeoutMs", "timeout_ms"];
/** 声明后台执行的参数: 置为 true 后调用方不再等待, 超时参数随之失效. */
const BACKGROUND_ARG = "run_in_background";
/** 后台执行是"不等待"的替代方案的工具集合. */
const BACKGROUND_CAPABLE_TOOLS = /* @__PURE__ */ new Set(["bash", "pwsh"]);
/** job_output 的等待开关参数名. */
const JOB_WAIT_ARG = "wait";
/** 把未知参数值收窄为普通对象. */
function asRecord$1(value) {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return void 0;
	return value;
}
/**
* 同时提供两种拼写时按较大值判断, 不能用较小值遮蔽实际等待.
* @param args - 工具调用的解析后参数.
* @returns 命中的等待字段与值, 没有则 undefined.
*/
function readWaitRequest(args) {
	const record = asRecord$1(args);
	if (record === void 0) return void 0;
	let largest;
	for (const field of WAIT_ARG_FIELDS) {
		const value = record[field];
		if (typeof value === "number" && Number.isFinite(value) && (largest === void 0 || value > largest.value)) largest = {
			field,
			value
		};
	}
	return largest;
}
/** 判定一次调用是否占用调用方等待: 后台执行不占用. */
function occupiesCaller(toolName, args) {
	const record = asRecord$1(args);
	if (record === void 0) return true;
	if (!BACKGROUND_CAPABLE_TOOLS.has(toolName)) return true;
	return record[BACKGROUND_ARG] !== true;
}
/** 允许调用的单例判定. */
const ALLOW = { kind: "allow" };
/** 把毫秒数写成便于阅读的形态. */
function formatDuration(ms) {
	if (ms % 6e4 === 0) return `${String(ms / 6e4)} min`;
	if (ms % 1e3 === 0) return `${String(ms / 1e3)} s`;
	return `${String(ms)} ms`;
}
/** 生成超限拒绝理由 (模型可见, 用英文与工具描述保持一致). */
function denyReason(input, request) {
	const alternatives = [];
	if (BACKGROUND_CAPABLE_TOOLS.has(input.toolName)) alternatives.push("run the command with `run_in_background: true` and collect it with `job_output`");
	alternatives.push(`retry with \`${request.field}\` at or below ${String(input.limitMs)} ms`);
	if (input.allowEscalation) alternatives.push(`call \`request_wait_extension\` to ask the user to raise this session's wait limit (hard ceiling ${String(input.hardLimitMs)} ms)`);
	return `\`${request.field}\` ${String(request.value)} ms exceeds this session's wait limit of ${String(input.limitMs)} ms (${formatDuration(input.limitMs)}). Either ${alternatives.join(", or ")}.`;
}
/** 生成隐式等待被拒绝的理由. */
function implicitWaitReason(input) {
	return `\`job_output\` with \`wait: true\` must declare an explicit \`timeout_ms\` in this deployment: the deployment caps every wait through that field (session limit ${String(input.limitMs)} ms). Read the job without waiting, or pass \`wait: true\` together with \`timeout_ms\` at or below the limit.`;
}
/**
* 判定一次工具调用是否超出等待上限.
* @param input - 工具名, 参数与当前生效的上限.
* @returns 允许或带理由的拒绝.
*/
function evaluateWaitGuard(input) {
	const record = asRecord$1(input.args);
	if (record === void 0) return ALLOW;
	if (input.toolName === "job_output" && record[JOB_WAIT_ARG] === true && input.requireExplicitJobWaitMs && !Number.isFinite(record.timeout_ms)) return {
		kind: "deny",
		reason: implicitWaitReason(input)
	};
	if (!occupiesCaller(input.toolName, record)) return ALLOW;
	const request = readWaitRequest(record);
	if (!request || request.value <= input.limitMs) return ALLOW;
	return {
		kind: "deny",
		reason: denyReason(input, request)
	};
}
/** 生成给模型看的当前等待预算说明文本. */
function describeWaitBudget(input) {
	const { settings, sessionLimitMs, raised } = input;
	const parts = [`Wait budget: a single tool call in this session may wait at most ${String(sessionLimitMs)} ms (${formatDuration(sessionLimitMs)}) through \`timeoutMs\` (bash, pwsh) or \`timeout_ms\` (job_output).`];
	if (raised) parts.push(`The user raised this session's limit from the default ${String(settings.defaultLimitMs)} ms to ${String(sessionLimitMs)} ms.`);
	parts.push("A larger value is rejected before the call runs.", "Work that outlives the limit belongs in the background: start it with `run_in_background: true` and collect it with `job_output`.");
	if (settings.allowEscalation) parts.push(`When a longer wait is genuinely required, call \`request_wait_extension\` to ask the user for a larger session limit (hard ceiling ${String(settings.hardLimitMs)} ms).`);
	else parts.push("This deployment does not allow raising the limit inside a session.");
	return parts.join(" ");
}
//#endregion
//#region src/extension-tool.ts
/** 工具名 (与 dsh-plugin.naming.json 的 tools 声明一致). */
const REQUEST_WAIT_EXTENSION_TOOL = "request_wait_extension";
/**
* 校验参数并执行一次申请.
* @param ctx - Host 插件上下文 (读取 approval 服务).
* @param deps - 工具依赖.
* @param args - 已通过参数 schema 校验的参数.
* @param exec - 本次工具调用上下文.
* @returns 申请结果.
* @throws {Error} 参数非法, 超过硬天花板, 部署禁止申请, 无审批通道, 或被用户拒绝.
*/
async function requestExtension(ctx, deps, args, exec) {
	const durationMs = args.durationMs;
	if (!Number.isSafeInteger(durationMs) || durationMs <= 0) throw new Error(`invalid durationMs: expected a positive number of milliseconds, got ${JSON.stringify(durationMs)}`);
	const reason = args.reason.trim();
	if (reason.length === 0) throw new Error("invalid reason: expected a non-empty sentence for the user");
	const agent = exec.agent;
	if (agent === void 0) throw new Error("request_wait_extension needs an agent session to route the request to the user");
	const session = agent.session;
	const validate = () => {
		exec.signal.throwIfAborted();
		if (agent.session !== session) throw new Error("the original session is no longer active");
		const settings = deps.settings();
		const currentLimitMs = deps.sessionLimits.limitOf(session, settings.defaultLimitMs, settings.hardLimitMs);
		if (!settings.allowEscalation) throw new Error(`raising the wait limit inside a session is disabled by this deployment (limit stays ${String(currentLimitMs)} ms)`);
		if (durationMs > settings.hardLimitMs) throw new Error(`requested ${String(durationMs)} ms exceeds the deployment hard ceiling of ${String(settings.hardLimitMs)} ms (${formatDuration(settings.hardLimitMs)}); request at most that value`);
		if (durationMs > currentLimitMs) return;
		return {
			status: "already-within-limit",
			sessionLimitMs: currentLimitMs,
			text: `No approval needed: this session's wait limit is already ${String(currentLimitMs)} ms (${formatDuration(currentLimitMs)}). Pass \`timeoutMs\` or \`timeout_ms\` at or below it.`
		};
	};
	const initial = validate();
	if (initial) return initial;
	const approval = ctx.get("approval");
	if (approval === void 0) throw new Error("no approval channel is available, so the wait limit cannot be raised");
	deps.log(`asking the user to raise the wait limit of session ${session.id} to ${String(durationMs)} ms`);
	const outcome = await approval.request({
		agent,
		toolName: REQUEST_WAIT_EXTENSION_TOOL,
		callId: exec.callId,
		reason: `Raise this session's tool-call wait limit to ${String(durationMs)} ms (${formatDuration(durationMs)}): ${reason}`,
		signal: exec.signal
	});
	switch (outcome) {
		case "allowed-once": {
			const current = validate();
			if (current) return current;
			deps.sessionLimits.grant(session, durationMs, reason);
			deps.log(`wait limit of session ${session.id} raised to ${String(durationMs)} ms`);
			return {
				status: "granted",
				sessionLimitMs: durationMs,
				text: `The user approved: this session's wait limit is now ${String(durationMs)} ms (${formatDuration(durationMs)}) and applies to later calls until the process restarts. Retry the call whose wait was rejected, with \`timeoutMs\` / \`timeout_ms\` at or below the new limit.`
			};
		}
		case "rejected": throw new Error(`the wait-limit request for ${String(durationMs)} ms was rejected`);
		case "cancelled": throw new Error("the wait-limit request was cancelled before the user answered");
		case "unavailable": throw new Error("the wait-limit request could not be delivered: no approval answerer is available");
		default: throw new Error(`unexpected approval outcome: ${String(outcome)}`);
	}
}
/**
* 创建申请工具定义.
* @param ctx - Host 插件上下文.
* @param deps - 工具依赖.
* @returns 可注册到 `ctx.tools` 的工具定义.
*/
function createRequestWaitExtensionTool(ctx, deps) {
	return defineTool({
		name: REQUEST_WAIT_EXTENSION_TOOL,
		description: "Ask the user to raise this session's tool-call wait limit (`timeoutMs` for bash/pwsh, `timeout_ms` for job_output). Use it after a call was rejected for exceeding the limit and the wait is genuinely needed: the user decides, and an approval covers the rest of this session. Returns the limit now in effect.",
		parameters: {
			durationMs: {
				type: "number",
				required: true,
				description: "Requested wait limit for this session in milliseconds. Must exceed the current limit and stay at or below the deployment hard ceiling stated in the runtime context."
			},
			reason: {
				type: "string",
				required: true,
				description: "One sentence shown to the user explaining why the longer wait is needed, for example which command or job must finish."
			}
		},
		output: {
			schema: {
				type: "object",
				additionalProperties: false,
				properties: {
					status: {
						type: "string",
						required: true
					},
					sessionLimitMs: {
						type: "number",
						required: true
					},
					text: {
						type: "string",
						required: true
					}
				}
			},
			render: (_args, value) => [{
				type: "text",
				text: value.text
			}]
		},
		async execute(args, exec) {
			return await requestExtension(ctx, deps, args, exec);
		}
	});
}
//#endregion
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
/** 上限字段允许的最小值 (1 秒): 再小会让工具调用失去意义. */
const MIN_LIMIT_MS = 1e3;
/** 上限字段允许的最大值 (24 小时): 防止误填造成实质上的无限等待. */
const MAX_LIMIT_MS = 864e5;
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
/** 默认估算统计量. */
const DEFAULT_ESTIMATE_STAT = "median";
/** 默认尾部安全系数. */
const DEFAULT_TAIL_FACTOR = 1.5;
/** 默认告警线下限 (5 秒). */
const DEFAULT_MIN_ESTIMATE_MS = 5e3;
/** 默认告警线上限 (30 分钟). */
const DEFAULT_MAX_BUDGET_MS = 18e5;
/** 是否为合法的 estimateStat 枚举值. */
function isEstimateStat(value) {
	return typeof value === "string" && VALID_ESTIMATE_STATS.includes(value);
}
/** 账本文件名. */
const HISTORY_FILE_NAME = "history.json";
/** DSH_HOME 下的插件自有目录名. */
const HISTORY_DIRECTORY_NAME = "eta-guard";
/** 单个指纹的有效样本窗口上限 (固定异常保护; 配置更大时也只保留这么多). */
const MAX_SAMPLES_PER_FINGERPRINT = 5e3;
const DAY_MS = 864e5;
const SALT_PATTERN = /^[A-Za-z0-9_-]{32,128}$/;
const FINGERPRINT_KEY_PATTERN = /^[^\s:]+:[0-9a-f]{64}$/;
/**
* 解析默认账本路径: 优先 `$DSH_HOME/eta-guard/history.json`,
* 未设置 DSH_HOME 时退回 `~/.dsh/eta-guard/history.json`.
* @param env - 环境变量来源 (默认 process.env).
* @param homeDirectory - 用户主目录 (默认 os.homedir()).
* @returns history.json 路径.
*/
function defaultHistoryPath(env = process.env, homeDirectory = homedir()) {
	const configured = typeof env.DSH_HOME === "string" ? env.DSH_HOME.trim() : "";
	const base = configured.length > 0 ? configured : join(homeDirectory, ".dsh");
	return join(base, HISTORY_DIRECTORY_NAME, HISTORY_FILE_NAME);
}
/**
* 规范化命令: 统一 CRLF/CR 为 LF, 移除外层首尾空白与 BOM.
* 不折叠内部空白、不删除/改写引号内容或任何语义字符.
* @param command - 原生命令.
* @returns 规范化后的命令 (仅用于内存指纹计算).
*/
function normalizeCommand(command) {
	if (typeof command !== "string") throw new TypeError("command must be a string");
	return command.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").trim();
}
/**
* 规范化 workdir 以便同一目录的不同写法得到同一指纹.
* Windows 盘符/UNC 路径: 统一分隔符、normpath、去尾斜杠并在大小写不敏感平台语义下转小写;
* 其他路径保持大小写 (POSIX 区分大小写) 且只做 normpath/去尾斜杠.
* @param workdir - 调用方解析后的生效工作目录.
* @returns 规范化后的 workdir (仅用于内存指纹计算).
*/
function normalizeWorkdir(workdir) {
	if (typeof workdir !== "string") throw new TypeError("workdir must be a string");
	if (workdir.length === 0) return "";
	if (/^[A-Za-z]:[\\/]/.test(workdir) || workdir.startsWith("\\\\") || workdir.startsWith("//")) {
		let normalized = win32.normalize(workdir).replace(/\\/g, "/");
		if (normalized.length > 3) normalized = normalized.replace(/\/+$/, "");
		return normalized.toLowerCase();
	}
	const normalized = posix.normalize(workdir);
	return normalized.length > 1 ? normalized.replace(/\/+$/, "") : normalized;
}
/**
* 计算加盐命令指纹: `toolName:HMAC-SHA256(salt, normalizedCommand + "\n" + normalizedWorkdir)`.
* 命令/workdir 只在此内存函数里参与 HMAC, 不进入结果或持久化数据.
* @param input - 工具名、命令、workdir 与账本 salt.
* @returns 可持久化的不透明指纹字符串.
*/
function commandFingerprint(input) {
	const toolName = typeof input.toolName === "string" ? input.toolName.trim() : "";
	if (toolName.length === 0 || /[\s:]/.test(toolName)) throw new TypeError("toolName must be a non-empty tool identifier without whitespace or colons");
	if (typeof input.salt !== "string" || input.salt.length === 0) throw new TypeError("salt must be a non-empty string");
	return `${toolName}:${createHmac("sha256", input.salt).update(normalizeCommand(input.command)).update("\n").update(normalizeWorkdir(input.workdir)).digest("hex")}`;
}
/** 建立带新随机 salt 的空账本. */
function freshHistory() {
	return {
		version: 1,
		salt: randomBytes(32).toString("base64url"),
		entries: {}
	};
}
/** 是否普通对象. */
function isRecord(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
/** 读取时允许的耗时整数. */
function isStoredDuration(value) {
	return typeof value === "number" && Number.isFinite(value) && Number.isInteger(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER;
}
/** 读取时允许的时间戳整数. */
function isStoredTimestamp(value) {
	return typeof value === "number" && Number.isFinite(value) && Number.isInteger(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER;
}
/** 清洗样本数组: 只保留结构合法且数值合法的样本, 按时间升序并遵守单指纹窗口上限. */
function sanitizeSamples(value) {
	if (!Array.isArray(value)) return [];
	const samples = [];
	for (const item of value) {
		if (!isRecord(item) || !isStoredDuration(item.durationMs) || !isStoredTimestamp(item.timestamp)) continue;
		samples.push({
			durationMs: item.durationMs,
			timestamp: item.timestamp
		});
	}
	samples.sort((left, right) => left.timestamp - right.timestamp);
	return samples.slice(-5e3);
}
/**
* 解析并校验 history.json 文本. 顶层损坏返回 undefined; 个别坏条目会被丢弃.
* @param raw - 文件原文.
* @returns 清洗后的账本, 或无法恢复的损坏标记 undefined.
*/
function parseHistoryFile(raw) {
	if (typeof raw !== "string" || raw.length > 2097152) return void 0;
	let parsed;
	try {
		parsed = JSON.parse(raw);
	} catch {
		return;
	}
	if (!isRecord(parsed) || parsed.version !== 1) return void 0;
	if (typeof parsed.salt !== "string" || !SALT_PATTERN.test(parsed.salt)) return void 0;
	if (!isRecord(parsed.entries)) return void 0;
	const entries = {};
	let count = 0;
	for (const [key, value] of Object.entries(parsed.entries)) {
		if (count >= 2e3) break;
		if (!FINGERPRINT_KEY_PATTERN.test(key) || !isRecord(value)) continue;
		const samples = sanitizeSamples(value.samples);
		if (samples.length === 0) continue;
		entries[key] = { samples };
		count += 1;
	}
	return {
		version: 1,
		salt: parsed.salt,
		entries
	};
}
/** 读取账本; 文件不存在、过大、损坏或 IO 失败时降级为空账本 (带新 salt). */
async function loadHistoryFile(filePath, maxFileBytes, warn) {
	let info;
	try {
		info = await stat(filePath);
	} catch (error) {
		const code = error?.code;
		if (code !== "ENOENT") warn(`history unavailable; starting empty (${code ?? "read-error"})`);
		return freshHistory();
	}
	if (!info.isFile()) {
		warn("history path is not a regular file; starting empty");
		return freshHistory();
	}
	if (info.size > maxFileBytes) {
		warn("history file exceeds the size limit; ignoring it and starting empty");
		return freshHistory();
	}
	let raw;
	try {
		raw = await readFile(filePath, "utf8");
	} catch (error) {
		const code = error?.code;
		warn(`history read failed; starting empty (${code ?? "read-error"})`);
		return freshHistory();
	}
	const parsed = parseHistoryFile(raw);
	if (parsed === void 0) {
		warn("history file is corrupt; ignoring it and starting empty");
		return freshHistory();
	}
	return parsed;
}
/** 规范化策略: 配置非法或过大时按固定上限保护. */
function effectivePolicy(policy) {
	return {
		sampleWindow: Number.isFinite(policy.sampleWindow) ? Math.max(1, Math.min(MAX_SAMPLES_PER_FINGERPRINT, Math.floor(policy.sampleWindow))) : 50,
		retentionDays: Number.isFinite(policy.retentionDays) ? Math.max(1, Math.floor(policy.retentionDays)) : 30
	};
}
/** 对单个指纹的样本应用时间截断、排序与窗口裁剪. */
function pruneSamples(samples, sampleWindow, retentionDays, now) {
	const cutoff = now - retentionDays * DAY_MS;
	return samples.filter((sample) => sample.timestamp >= cutoff).slice().sort((left, right) => left.timestamp - right.timestamp).slice(-sampleWindow).map((sample) => ({ ...sample }));
}
/** 对全部条目应用当前策略. */
function pruneByPolicy(state, sampleWindow, retentionDays, now) {
	const entries = {};
	for (const [fingerprint, entry] of Object.entries(state.entries)) {
		const samples = pruneSamples(entry.samples, sampleWindow, retentionDays, now);
		if (samples.length > 0) entries[fingerprint] = { samples };
	}
	return {
		version: 1,
		salt: state.salt,
		entries
	};
}
/** 条目最近一次样本的时间 (无样本时 0). */
function latestTimestamp(entry) {
	return entry.samples.length === 0 ? 0 : entry.samples[entry.samples.length - 1].timestamp;
}
/** 紧凑序列化 (末尾换行). */
function serializeHistory(state) {
	return `${JSON.stringify(state)}\n`;
}
/** UTF-8 字节数. */
function byteLength(text) {
	return Buffer.byteLength(text, "utf8");
}
/**
* 应用总条目与文件大小上限. 超出时优先丢弃最久未更新的整条指纹;
* 若仅最新的一条本身就超限, 再从它最旧的样本开始裁到上限内.
*/
function enforceHistoryCaps(state, sampleWindow, retentionDays, now, maxEntries, maxFileBytes) {
	const pruned = pruneByPolicy(state, sampleWindow, retentionDays, now);
	const all = Object.entries(pruned.entries);
	if (all.length > maxEntries) {
		all.sort((left, right) => latestTimestamp(left[1]) - latestTimestamp(right[1]) || left[0].localeCompare(right[0]));
		for (let index = 0; index < all.length - maxEntries; index += 1) delete pruned.entries[all[index][0]];
	}
	if (byteLength(serializeHistory(pruned)) <= maxFileBytes) return pruned;
	const ordered = Object.entries(pruned.entries).sort((left, right) => latestTimestamp(right[1]) - latestTimestamp(left[1]) || left[0].localeCompare(right[0]));
	if (ordered.length === 0) return pruned;
	const build = (count, firstSamples) => {
		const entries = {};
		for (let index = 0; index < count; index += 1) {
			const [fingerprint, entry] = ordered[index];
			entries[fingerprint] = { samples: index === 0 && firstSamples !== void 0 ? firstSamples : entry.samples };
		}
		return {
			version: 1,
			salt: pruned.salt,
			entries
		};
	};
	let low = 1;
	let high = ordered.length;
	let best = 0;
	while (low <= high) {
		const middle = Math.floor((low + high) / 2);
		if (byteLength(serializeHistory(build(middle))) <= maxFileBytes) {
			best = middle;
			low = middle + 1;
		} else high = middle - 1;
	}
	if (best > 0) return build(best);
	const newest = ordered[0][1].samples.slice();
	while (newest.length > 0) {
		const candidate = build(1, newest);
		if (byteLength(serializeHistory(candidate)) <= maxFileBytes) return candidate;
		newest.shift();
	}
	return {
		version: 1,
		salt: pruned.salt,
		entries: {}
	};
}
/** 在同一目录写临时文件, fsync 后原子替换目标文件. */
async function writeHistoryFileAtomic(filePath, text) {
	await mkdir(dirname(filePath), { recursive: true });
	const temporaryPath = `${filePath}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
	let handle;
	try {
		handle = await open(temporaryPath, "wx", 384);
		await handle.writeFile(text, "utf8");
		await handle.sync();
		await handle.close();
		handle = void 0;
		await rename(temporaryPath, filePath);
	} catch (error) {
		if (handle !== void 0) await handle.close().catch(() => {});
		await rm(temporaryPath, { force: true }).catch(() => {});
		throw error;
	}
}
/** 同一路径的写操作队列; 同一进程内并发 recordSuccess 串行化, 不丢样本. */
const pathLocks = /* @__PURE__ */ new Map();
/** 在一个路径的互斥队列里执行任务. */
async function withPathLock(key, task) {
	const run = (pathLocks.get(key) ?? Promise.resolve()).then(task, task);
	const guard = run.then(() => void 0, () => void 0);
	pathLocks.set(key, guard);
	try {
		return await run;
	} finally {
		if (pathLocks.get(key) === guard) pathLocks.delete(key);
	}
}
/** 输入是否是可用于指纹的普通字符串组合. */
function isValidInput(input) {
	return typeof input === "object" && input !== null && typeof input.toolName === "string" && input.toolName.trim().length > 0 && typeof input.command === "string" && typeof input.workdir === "string";
}
/**
* 文件支撑的 ETA 历史账本. 方法在失败时不会把命令内容带出或阻塞调用方:
* `lookup` 出错返回空数组, `recordSuccess` 出错返回 `{recorded:false}`.
*/
var HistoryStore = class {
	absolutePath;
	policy;
	clock;
	maxEntries;
	maxFileBytes;
	warn;
	/**
	* @param options - 路径、当前策略读取器、时钟与上限.
	*/
	constructor(options) {
		if (typeof options.filePath !== "string" || options.filePath.trim().length === 0) throw new TypeError("HistoryStore requires a non-empty filePath");
		this.absolutePath = resolve(options.filePath);
		this.policy = options.policy;
		this.clock = options.now ?? (() => Date.now());
		this.maxEntries = Math.max(1, Math.floor(options.maxEntries ?? 2e3));
		this.maxFileBytes = Math.max(512, Math.floor(options.maxFileBytes ?? 2097152));
		this.warn = options.warn ?? (() => {});
	}
	/** 账本的绝对路径 (不含命令内容). */
	get filePath() {
		return this.absolutePath;
	}
	/** 读当前策略; 每次操作重新读取以响应设置热更新. */
	currentPolicy() {
		return effectivePolicy(typeof this.policy === "function" ? this.policy() : this.policy);
	}
	/** 取当前整数毫秒时钟. */
	nowMs() {
		const raw = this.clock();
		return Number.isFinite(raw) ? Math.floor(raw) : Date.now();
	}
	/**
	* 查询某指纹当前有效样本 (已应用当前窗口与保留天数, 时间升序).
	* 读取失败/文件损坏/不存在都返回空数组, 不抛出.
	* @param input - 工具名、命令、workdir.
	* @returns 样本副本; 无历史时为空数组.
	*/
	async lookup(input) {
		if (!isValidInput(input)) return [];
		try {
			const { sampleWindow, retentionDays } = this.currentPolicy();
			const now = this.nowMs();
			const state = await loadHistoryFile(this.absolutePath, this.maxFileBytes, this.warn);
			let fingerprint;
			try {
				fingerprint = commandFingerprint({
					...input,
					salt: state.salt
				});
			} catch {
				return [];
			}
			const entry = state.entries[fingerprint];
			if (entry === void 0) return [];
			return pruneSamples(entry.samples, sampleWindow, retentionDays, now);
		} catch {
			this.warn("history lookup failed; returning no samples");
			return [];
		}
	}
	/**
	* 查询当前有效样本的耗时数字数组 (方便直接交给 estimator).
	* @param input - 工具名、命令、workdir.
	* @returns 耗时毫秒数组, 时间升序; 读取失败为空数组.
	*/
	async lookupDurations(input) {
		return (await this.lookup(input)).map((sample) => sample.durationMs);
	}
	/**
	* 记录一条成功耗时. 同一进程内并发调用会串行化, 不丢样本.
	* 读损坏文件时重新开始学习; 写出失败返回 `{recorded:false, reason:'io-error'}`.
	* @param input - 工具名、命令、workdir 与成功耗时.
	* @returns 是否写入以及写入的指纹.
	*/
	async recordSuccess(input) {
		if (!isValidInput(input)) return {
			recorded: false,
			reason: "invalid-input"
		};
		if (typeof input.durationMs !== "number" || !Number.isFinite(input.durationMs) || input.durationMs < 0 || input.durationMs > Number.MAX_SAFE_INTEGER) return {
			recorded: false,
			reason: "invalid-duration"
		};
		const durationMs = Math.round(input.durationMs);
		return withPathLock(this.absolutePath, async () => {
			try {
				const { sampleWindow, retentionDays } = this.currentPolicy();
				const now = this.nowMs();
				const state = await loadHistoryFile(this.absolutePath, this.maxFileBytes, this.warn);
				let fingerprint;
				try {
					fingerprint = commandFingerprint({
						...input,
						salt: state.salt
					});
				} catch {
					return {
						recorded: false,
						reason: "invalid-input"
					};
				}
				const pruned = pruneByPolicy(state, sampleWindow, retentionDays, now);
				const samples = pruneSamples([...pruned.entries[fingerprint]?.samples ?? [], {
					durationMs,
					timestamp: now
				}], sampleWindow, retentionDays, now);
				const text = serializeHistory(enforceHistoryCaps(pruneByPolicy({
					version: 1,
					salt: state.salt,
					entries: {
						...pruned.entries,
						[fingerprint]: { samples }
					}
				}, sampleWindow, retentionDays, now), sampleWindow, retentionDays, now, this.maxEntries, this.maxFileBytes));
				if (byteLength(text) > this.maxFileBytes) throw new Error("history exceeds the configured file size limit");
				await writeHistoryFileAtomic(this.absolutePath, text);
				return {
					recorded: true,
					fingerprint
				};
			} catch (error) {
				const code = error?.code;
				this.warn(`history write failed; sample not recorded (${code ?? (error instanceof Error ? error.message : "write-error")})`);
				return {
					recorded: false,
					reason: "io-error"
				};
			}
		});
	}
};
//#endregion
//#region src/intercept.ts
/**
* 判定一次调用是否放行.
* @param exec - 进入策略管线的调用.
* @param deps - 拦截器依赖.
* @returns 允许或带理由的拒绝.
*/
function decideWaitGuard(exec, deps) {
	const settings = deps.settings();
	const session = exec.agent?.session;
	const limitMs = deps.sessionLimits.limitOf(session, settings.defaultLimitMs, settings.hardLimitMs);
	const decision = evaluateWaitGuard({
		toolName: exec.name,
		args: exec.arguments,
		limitMs,
		hardLimitMs: settings.hardLimitMs,
		allowEscalation: settings.allowEscalation,
		requireExplicitJobWaitMs: settings.requireExplicitJobWaitMs
	});
	if (decision.kind === "deny") {
		const raised = limitMs > settings.defaultLimitMs;
		deps.log(`denied ${exec.name} (call ${exec.callId}): ${decision.reason} [limit=${String(limitMs)}ms, raised=${String(raised)}]`);
	}
	return decision;
}
/**
* 创建 `tools/pre-execute` 监听器. 放行时继续 `next()`, 让下游策略 (权限,
* 沙箱) 仍有机会拒绝; 超限时短路并直接拒绝.
* @param deps - 拦截器依赖.
* @returns waterfall 监听器.
*/
function createWaitGuardListener(deps) {
	return async (exec, next) => {
		const decision = decideWaitGuard(exec, deps);
		if (decision.kind === "deny") return decision;
		return next();
	};
}
//#endregion
//#region src/estimator.ts
/**
* 清洗样本并升序排列: 只保留有限非负数; 不修改输入数组.
* @param samples - 历史耗时 (毫秒).
* @returns 新的升序样本数组.
*/
function cleanSamples(samples) {
	return samples.filter((value) => typeof value === "number" && Number.isFinite(value) && value >= 0).sort((left, right) => left - right);
}
/**
* 最近秩法分位数.
* @param samples - 耗时样本 (任意顺序; 输入不被修改).
* @param percentile - 0 到 1 之间的闭区间分位点, 如 p95 传 0.95.
* @returns 分位数值; 没有有效样本时返回 undefined.
* @throws {RangeError} 分位点不是 [0, 1] 内的有限数.
*/
function quantileNearestRank(samples, percentile) {
	if (!Number.isFinite(percentile) || percentile < 0 || percentile > 1) throw new RangeError(`percentile (${String(percentile)}) must be a finite number between 0 and 1.`);
	const sorted = cleanSamples(samples);
	if (sorted.length === 0) return void 0;
	const rank = Math.max(1, Math.ceil(percentile * sorted.length));
	return sorted[Math.min(sorted.length, rank) - 1];
}
/** 最近秩法中位数 (偶数个样本时取较低的中位数). */
function median(samples) {
	return quantileNearestRank(samples, .5);
}
/** 最近秩法 p90. */
function p90(samples) {
	return quantileNearestRank(samples, .9);
}
/** 最近秩法 p95; 小样本 (例如 3 个) 的 p95 就是最大值. */
function p95(samples) {
	return quantileNearestRank(samples, .95);
}
/**
* 按配置选择估算统计量 E.
* @param samples - 历史耗时 (毫秒).
* @param statistic - median / p90 / p95.
* @returns E; 没有有效样本时返回 undefined.
* @throws {RangeError} 未知统计量.
*/
function estimateStat(samples, statistic) {
	switch (statistic) {
		case "median": return median(samples);
		case "p90": return p90(samples);
		case "p95": return p95(samples);
		default: throw new RangeError(`unsupported estimateStat: ${String(statistic)}`);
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
function clamp(value, minimum, maximum) {
	if (!Number.isFinite(minimum) || !Number.isFinite(maximum) || minimum > maximum) throw new RangeError(`clamp bounds must be finite with minimum <= maximum; got ${String(minimum)} and ${String(maximum)}.`);
	return Math.min(maximum, Math.max(minimum, value));
}
/**
* 乘积四舍五入为毫秒整数; 溢出为正无穷时留给 clamp 压到上限.
* @param coefficient - 非负系数.
* @param value - 非负毫秒数.
* @returns 四舍五入后的整数或正无穷.
*/
function roundedProduct(coefficient, value) {
	const product = coefficient * value;
	if (Number.isFinite(product)) return Math.round(product);
	return product > 0 ? Number.POSITIVE_INFINITY : 0;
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
function computeThreshold(samples, policy) {
	if (!Number.isFinite(policy.factor) || policy.factor <= 0) throw new RangeError(`factor (${String(policy.factor)}) must be a finite number greater than 0.`);
	if (!Number.isFinite(policy.tailFactor) || policy.tailFactor < 0) throw new RangeError(`tailFactor (${String(policy.tailFactor)}) must be a finite number greater than or equal to 0.`);
	if (!Number.isInteger(policy.minSamples) || policy.minSamples < 1) throw new RangeError(`minSamples (${String(policy.minSamples)}) must be an integer greater than or equal to 1.`);
	if (!Number.isFinite(policy.minEstimateMs) || !Number.isFinite(policy.maxBudgetMs) || policy.minEstimateMs < 0 || policy.maxBudgetMs <= 0 || policy.minEstimateMs > policy.maxBudgetMs) throw new RangeError(`minEstimateMs (${String(policy.minEstimateMs)}) and maxBudgetMs (${String(policy.maxBudgetMs)}) must be finite with 0 <= minEstimateMs <= maxBudgetMs and maxBudgetMs > 0.`);
	const sorted = cleanSamples(samples);
	const sampleCount = sorted.length;
	if (sampleCount < policy.minSamples) return {
		status: "learning",
		sampleCount,
		requiredSamples: policy.minSamples
	};
	const estimateMs = estimateStat(sorted, policy.estimateStat);
	const p95Ms = p95(sorted);
	if (estimateMs === void 0 || p95Ms === void 0) return {
		status: "learning",
		sampleCount,
		requiredSamples: policy.minSamples
	};
	const factorTermMs = roundedProduct(policy.factor, estimateMs);
	const tailTermMs = policy.tailFactor === 0 ? 0 : roundedProduct(policy.tailFactor, p95Ms);
	return {
		status: "ready",
		sampleCount,
		estimateMs,
		p95Ms,
		thresholdMs: Math.round(clamp(Math.max(factorTermMs, tailTermMs), policy.minEstimateMs, policy.maxBudgetMs))
	};
}
//#endregion
//#region src/runtime-guard.ts
/**
* ETA 守护的运行时逻辑（路径 B）。
*
* - `tools/pre-execute`: 在现有等待上限检查之后，对普通前台 bash/pwsh 调用按当前
*   历史与设置计算阈值 T；样本足够且 T 不超过会话等待上限时，要求显式传入
*   `timeoutMs ≤ T`（或改用 `run_in_background: true`），否则不启动调用。
* - `tools/execute`: 仅在调用真正执行时测量耗时；只有非错误、前台、exitCode=0
*   且未超时/未取消/未停止的调用才写入成功样本。路径 B 不需要定时器、中途注入
*   或自定义提醒。
*
* 本模块不依赖文件写入：历史通过 deps.history 注入，测试可替换为假实现。
* @module dsh-eta-guard/runtime-guard
*/
const SHELL_TOOLS = /* @__PURE__ */ new Set(["bash", "pwsh"]);
function asRecord(value) {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return void 0;
	return value;
}
/**
* 读取 ETA 关心的 shell 调用信息. 非 bash/pwsh、缺少非空 command 或参数不是对象时返回 undefined.
* @param toolName - 工具名.
* @param args - 工具调用的已解析参数.
* @returns 调用信息或 undefined.
*/
function readShellCall(toolName, args) {
	if (!SHELL_TOOLS.has(toolName)) return void 0;
	const record = asRecord(args);
	if (record === void 0) return void 0;
	if (typeof record.command !== "string" || record.command.trim().length === 0) return void 0;
	const rawTimeout = record.timeoutMs;
	const rawWorkdir = record.workdir;
	return {
		toolName,
		command: record.command,
		background: record.run_in_background === true,
		timeoutMs: typeof rawTimeout === "number" ? rawTimeout : void 0,
		requestedWorkdir: typeof rawWorkdir === "string" ? rawWorkdir : void 0
	};
}
/**
* 解析本次调用实际会使用的 workdir. 与 bash/pwsh 的参数语义一致:
* 相对 workdir 基于 session 当前目录解析; 缺省使用 session 目录; 无法确定时返回 undefined.
* @param call - 已解析的调用.
* @param sessionCwd - 调用方读取的 session 当前目录（无文件 I/O）.
* @returns 绝对或已规范化的 workdir; 未知时 undefined（此调用跳过 ETA 指纹）.
*/
function resolveCallWorkdir(call, sessionCwd) {
	const requested = call.requestedWorkdir;
	if (requested !== void 0 && requested.length > 0) {
		if (isAbsolute(requested)) return requested;
		if (sessionCwd === void 0 || sessionCwd.length === 0) return void 0;
		return resolve(sessionCwd, requested);
	}
	return sessionCwd !== void 0 && sessionCwd.length > 0 ? sessionCwd : void 0;
}
/** 生成模型可见的 ETA 拒绝理由（不包含命令原文/workdir/输出）. */
function etaDenyReason(input, threshold) {
	const requested = input.timeoutMs;
	const requestedText = typeof requested === "number" && Number.isFinite(requested) && requested > 0 ? `The requested \`timeoutMs\` (${String(requested)} ms) is above T. ` : "No valid `timeoutMs` was given. ";
	return `ETA guard: this foreground \`${input.toolName}\` call has ${threshold.sampleCount} successful samples; E = ${threshold.estimateMs} ms (${input.settings.estimateStat}), p95 = ${threshold.p95Ms} ms, and estimated threshold T = ${threshold.thresholdMs} ms. ${requestedText}Retry with an explicit \`timeoutMs\` at or below ${threshold.thresholdMs} ms (for example \`timeoutMs: ${threshold.thresholdMs}\`), or run it with \`run_in_background: true\`. The call was not started, and no sample was recorded.`;
}
/**
* 纯 ETA 判定: 根据当前设置、样本、会话上限与模型 timeoutMs 决定是否要求调整.
*
* 跳过规则:
* - `enabled=false` 或 `eligible=false`: 不施加 ETA 约束;
* - 样本少于 minSamples: 学习中, 放行;
* - `T > sessionLimitMs`: 不施加 ETA 约束, 由现有等待上限流程处理;
* - `T <= 0`: 无法用正 timeoutMs 满足, 不施加约束.
* 否则必须带有限正数 `timeoutMs ≤ T`; 用户已确认允许小于 T.
* @param input - 设置、调用信息与样本.
* @returns 允许（附原因）或带理由的拒绝.
*/
function evaluateEtaGuard(input) {
	if (!input.settings.enabled) return {
		kind: "allow",
		reason: "disabled"
	};
	if (!input.eligible) return {
		kind: "allow",
		reason: "not-applicable"
	};
	const threshold = computeThreshold(input.samples, input.settings);
	if (threshold.status === "learning") return {
		kind: "allow",
		reason: "learning",
		sampleCount: threshold.sampleCount,
		requiredSamples: threshold.requiredSamples
	};
	const base = {
		thresholdMs: threshold.thresholdMs,
		sampleCount: threshold.sampleCount,
		estimateMs: threshold.estimateMs,
		p95Ms: threshold.p95Ms
	};
	if (threshold.thresholdMs > input.sessionLimitMs) return {
		kind: "allow",
		reason: "threshold-over-limit",
		...base
	};
	if (threshold.thresholdMs <= 0) return {
		kind: "allow",
		reason: "threshold-nonpositive",
		...base
	};
	const timeoutMs = input.timeoutMs;
	if (typeof timeoutMs === "number" && Number.isFinite(timeoutMs) && timeoutMs > 0 && timeoutMs <= threshold.thresholdMs) return {
		kind: "allow",
		reason: "timeout-within-threshold",
		...base
	};
	return {
		kind: "deny",
		reason: etaDenyReason(input, threshold),
		...base
	};
}
/**
* 若工具结果是成功的前台 shell 结果, 返回权威的 cwd; 否则 undefined.
* 仅 `kind:'foreground'`、非错误、`exitCode:0`、`timedOut:false`、`aborted:false`
* 且没有 `stopped` 的结果才计入成功样本. promoted/background 不记样本.
* @param result - tools/execute 的最终结果.
* @returns 成功时实际 cwd, 否则 undefined.
*/
function successfulForegroundCwd(result) {
	if (result.isError) return void 0;
	const value = asRecord(result.value);
	if (value === void 0) return void 0;
	if (value.kind !== "foreground") return void 0;
	if (value.exitCode !== 0) return void 0;
	if (value.timedOut !== false || value.aborted !== false) return void 0;
	if (value.stopped !== void 0) return void 0;
	return typeof value.cwd === "string" && value.cwd.length > 0 ? value.cwd : void 0;
}
/**
* 创建 ETA 运行时监听器。
* 不保留定时器或按 call-id 的全局状态；每次调用用局部闭包计时，因此并发调用互不串扰，
* 也不需要在卸载时清理. 配置/账本错误只记录并放行, 不阻塞工具执行.
* @param deps - 设置、历史、会话上限与日志.
* @returns pre-execute 与 execute 监听器.
*/
function createEtaRuntime(deps) {
	const now = deps.now ?? (() => Date.now());
	/** 现有等待上限是否本来就会拒绝此调用（不重复记录它的审计日志）. */
	const existingWaitWouldDeny = (exec) => {
		const settings = deps.waitPolicy.settings();
		const limitMs = deps.sessionLimits.limitOf(exec.agent?.session, settings.defaultLimitMs, settings.hardLimitMs);
		return evaluateWaitGuard({
			toolName: exec.name,
			args: exec.arguments,
			limitMs,
			hardLimitMs: settings.hardLimitMs,
			allowEscalation: settings.allowEscalation,
			requireExplicitJobWaitMs: settings.requireExplicitJobWaitMs
		}).kind === "deny";
	};
	const beforeExecute = async (exec, next) => {
		if (existingWaitWouldDeny(exec)) return next();
		const settings = deps.settings();
		if (!settings.enabled) return next();
		const call = readShellCall(exec.name, exec.arguments);
		if (call === void 0 || call.background) return next();
		let workdir;
		try {
			workdir = resolveCallWorkdir(call, deps.sessionCwd(exec));
		} catch {
			return next();
		}
		if (workdir === void 0) return next();
		let decision;
		try {
			const samples = await deps.history.lookupDurations({
				toolName: call.toolName,
				command: call.command,
				workdir
			});
			const sessionLimitMs = deps.sessionLimits.limitOf(exec.agent?.session, settings.defaultLimitMs, settings.hardLimitMs);
			decision = evaluateEtaGuard({
				settings,
				eligible: true,
				toolName: call.toolName,
				timeoutMs: call.timeoutMs,
				samples,
				sessionLimitMs
			});
		} catch (error) {
			deps.log(`eta guard skipped for ${call.toolName} (call ${exec.callId}): ${error instanceof Error ? error.message : String(error)}`);
			return next();
		}
		if (decision.kind === "deny") {
			deps.log(`eta denied ${call.toolName} (call ${exec.callId}): T=${decision.thresholdMs}ms, samples=${decision.sampleCount}, E=${decision.estimateMs}ms`);
			return {
				kind: "deny",
				reason: decision.reason
			};
		}
		return next();
	};
	const aroundExecute = async (exec, next) => {
		const call = readShellCall(exec.name, exec.arguments);
		if (call === void 0 || call.background) return next();
		let settings;
		try {
			settings = deps.settings();
		} catch (error) {
			deps.log(`eta sampling skipped for ${call.toolName} (call ${exec.callId}): ${error instanceof Error ? error.message : String(error)}`);
			return next();
		}
		if (!settings.enabled) return next();
		const startedAt = now();
		const result = await next();
		try {
			if (!deps.settings().enabled) return result;
			const workdir = successfulForegroundCwd(result);
			if (workdir === void 0) return result;
			const elapsed = Math.max(0, now() - startedAt);
			const recorded = await deps.history.recordSuccess({
				toolName: call.toolName,
				command: call.command,
				workdir,
				durationMs: elapsed
			});
			if (!recorded.recorded) deps.log(`eta sample not recorded for ${call.toolName} (call ${exec.callId}): ${recorded.reason ?? "unknown"}`);
		} catch (error) {
			deps.log(`eta sample error for ${call.toolName} (call ${exec.callId}): ${error instanceof Error ? error.message : String(error)}`);
		}
		return result;
	};
	return {
		beforeExecute,
		aroundExecute
	};
}
//#endregion
//#region src/session-limits.ts
/** 按会话保存的提升记录. */
var SessionWaitLimits = class {
	grants = /* @__PURE__ */ new WeakMap();
	/**
	* 记录一次已批准的提升, 覆盖同会话的旧记录.
	* @param session - 目标会话对象.
	* @param limitMs - 批准生效的等待上限.
	* @param reason - 模型给出的申请理由.
	* @param grantedAt - 批准时间戳, 缺省为当前时刻.
	* @returns 写入的记录.
	*/
	grant(session, limitMs, reason, grantedAt = Date.now()) {
		const grant = {
			limitMs,
			reason,
			grantedAt
		};
		this.grants.set(session, grant);
		return grant;
	}
	/**
	* 读取会话的当前提升记录.
	* @param session - 目标会话对象, 可能不存在.
	* @returns 提升记录, 没有则 undefined.
	*/
	grantOf(session) {
		return session === void 0 ? void 0 : this.grants.get(session);
	}
	/**
	* 已批准的提升不能降低新的全局默认值, 也不能超过正在生效的硬上限.
	* @param session - 目标会话对象.
	* @param defaultLimitMs - 全局默认允许等待上限.
	* @param hardLimitMs - 硬天花板.
	* @returns 当前生效的等待上限 (毫秒).
	*/
	limitOf(session, defaultLimitMs, hardLimitMs) {
		const grant = this.grantOf(session);
		const base = Math.max(defaultLimitMs, grant?.limitMs ?? 0);
		return Math.min(base, hardLimitMs);
	}
	/**
	* 撤销会话的既有提升.
	* @param session - 目标会话对象.
	* @returns 是否确实删除了一条记录.
	*/
	revoke(session) {
		return this.grants.delete(session);
	}
};
//#endregion
//#region src/settings.ts
/** 插件配置 schema. */
const Config = z.object({
	[DEFAULT_LIMIT_FIELD]: z.number().step(1).min(MIN_LIMIT_MS).max(MAX_LIMIT_MS).default(DEFAULT_LIMIT_MS).volatile(),
	[HARD_LIMIT_FIELD]: z.number().step(1).min(MIN_LIMIT_MS).max(MAX_LIMIT_MS).default(DEFAULT_HARD_LIMIT_MS).volatile(),
	[ALLOW_ESCALATION_FIELD]: z.boolean().default(true).volatile(),
	[REQUIRE_EXPLICIT_JOB_WAIT_FIELD]: z.boolean().default(false).volatile(),
	[SUPPRESS_REPEAT_REMINDER_FIELD]: z.boolean().default(false).volatile(),
	[ENABLED_FIELD]: z.boolean().default(true).volatile(),
	[FACTOR_FIELD]: z.number().default(3).volatile(),
	[ESTIMATE_STAT_FIELD]: z.union(VALID_ESTIMATE_STATS.map((value) => z.const(value))).default(DEFAULT_ESTIMATE_STAT).volatile(),
	[MIN_SAMPLES_FIELD]: z.number().step(1).min(1).default(3).volatile(),
	[TAIL_FACTOR_FIELD]: z.number().min(0).default(DEFAULT_TAIL_FACTOR).volatile(),
	[MIN_ESTIMATE_MS_FIELD]: z.number().step(1).min(0).default(DEFAULT_MIN_ESTIMATE_MS).volatile(),
	[MAX_BUDGET_MS_FIELD]: z.number().step(1).min(1).default(DEFAULT_MAX_BUDGET_MS).volatile(),
	[SAMPLE_WINDOW_FIELD]: z.number().step(1).min(1).default(50).volatile(),
	[RETENTION_DAYS_FIELD]: z.number().step(1).min(1).default(30).volatile()
});
/**
* 从 Loader 的 volatile 配置引用读出一次性的普通设置快照.
* 每次判断都重新调用, 不缓存引用里的旧值.
* @param config - apply 收到的实时配置引用 (或 internal/config 的候选引用).
* @returns 当前生效的配置值.
*/
function readLimitTimeoutSettings(config) {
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
		retentionDays: config.retentionDays.get()
	};
}
/** 校验一个必须是不少于给定下界的整数. */
function assertInteger(name, value, minimum) {
	if (!Number.isInteger(value) || value < minimum) throw new Error(`${name} (${String(value)}) must be an integer greater than or equal to ${String(minimum)}.`);
}
/**
* schema 无法表达的跨字段与有限数约束. 由 apply() 注册的 internal/config
* 钩子调用, 因此设置保存和 volatile 更新都会拒绝非法候选, 不静默回退.
* @param value - schema 校验后的完整配置.
* @throws {Error} 当字段超出约束或上下限关系不成立.
*/
function validateLimitTimeoutSettings(value) {
	if (value.defaultLimitMs > value.hardLimitMs) throw new Error(`defaultLimitMs (${String(value.defaultLimitMs)} ms) must not exceed hardLimitMs (${String(value.hardLimitMs)} ms): the hard ceiling caps every wait, including the default.`);
	if (typeof value.enabled !== "boolean") throw new Error("enabled must be a boolean.");
	if (!Number.isFinite(value.factor) || value.factor <= 0) throw new Error(`factor (${String(value.factor)}) must be a finite number greater than 0.`);
	if (!isEstimateStat(value.estimateStat)) throw new Error(`estimateStat (${String(value.estimateStat)}) must be one of ${VALID_ESTIMATE_STATS.join(", ")}.`);
	assertInteger("minSamples", value.minSamples, 1);
	if (!Number.isFinite(value.tailFactor) || value.tailFactor < 0) throw new Error(`tailFactor (${String(value.tailFactor)}) must be a finite number greater than or equal to 0.`);
	assertInteger("minEstimateMs", value.minEstimateMs, 0);
	assertInteger("maxBudgetMs", value.maxBudgetMs, 1);
	if (value.minEstimateMs > value.maxBudgetMs) throw new Error(`minEstimateMs (${String(value.minEstimateMs)} ms) must not exceed maxBudgetMs (${String(value.maxBudgetMs)} ms): the alert threshold floor must not exceed its ceiling.`);
	assertInteger("sampleWindow", value.sampleWindow, 1);
	assertInteger("retentionDays", value.retentionDays, 1);
}
//#endregion
//#region src/suppress.ts
/** 重复调用提醒注入消息使用的事件 source kind. */
const REPEAT_REMINDER_SOURCE_KIND = "repeat-tool-reminder";
/**
* 判断一条消息是否来自重复调用提醒.
* @param message - pre-step 拿到的消息.
* @returns 是提醒消息时为 true.
*/
function isRepeatReminder(message) {
	return String(message.source.kind) === REPEAT_REMINDER_SOURCE_KIND;
}
/**
* 创建 `agent/pre-step` 监听器: 始终先委托下游, 只在开关打开时删掉提醒消息.
* @param deps - 监听器依赖.
* @returns waterfall 监听器.
*/
function createSuppressReminderListener(deps) {
	return async (payload, next) => {
		const decision = await next();
		if (decision.kind === "reject") return decision;
		if (!deps.settings().suppressRepeatToolReminders) return decision;
		const kept = decision.messages.filter((message) => !isRepeatReminder(message));
		if (kept.length === decision.messages.length) return decision;
		deps.log(`suppressed ${String(decision.messages.length - kept.length)} repeat-tool reminder message(s) for agent ${payload.agent.id}`);
		return {
			...decision,
			messages: kept
		};
	};
}
//#endregion
//#region src/index.ts
const name = PLUGIN_ID;
const inject = ["tools"];
/**
* 等待预算说明在系统提示里的位置: 紧跟 approval 策略 (115) 之后, 早于子代理
* 委派说明 (120). 该位置由 harness 集中分配, 这里取相邻的空档.
*/
const WAIT_BUDGET_CONTEXT_ORDER = 117;
/**
* 装载设置绑定, 拦截器, 申请工具与提示说明.
* @param ctx - Host 插件上下文.
*/
function apply(ctx, config) {
	const sessionLimits = new SessionWaitLimits();
	const readSettings = () => readLimitTimeoutSettings(config);
	const initial = readSettings();
	validateLimitTimeoutSettings(initial);
	ctx.on("internal/config", (fiber, next) => {
		const candidate = next();
		if (fiber !== ctx.fiber) return candidate;
		validateLimitTimeoutSettings(readLimitTimeoutSettings(candidate));
		return candidate;
	}, { prepend: true });
	ctx.logger.info("%s: settings bound (defaultLimitMs=%d ms, hardLimitMs=%d ms, enabled=%s, factor=%s, minSamples=%d)", PLUGIN_ID, initial.defaultLimitMs, initial.hardLimitMs, String(initial.enabled), String(initial.factor), initial.minSamples);
	ctx.inject(["systemPrompt"], (promptCtx) => {
		promptCtx.systemPrompt.context({
			name: "limit-timeout:budget",
			order: WAIT_BUDGET_CONTEXT_ORDER,
			text: (context) => {
				const session = context.agent?.session;
				const current = readSettings();
				const sessionLimitMs = sessionLimits.limitOf(session, current.defaultLimitMs, current.hardLimitMs);
				return describeWaitBudget({
					settings: current,
					sessionLimitMs,
					raised: sessionLimitMs > current.defaultLimitMs
				});
			}
		});
	});
	const log = (message) => {
		ctx.logger.info("%s: %s", PLUGIN_ID, message);
	};
	const policy = {
		settings: readSettings,
		sessionLimits,
		log
	};
	ctx.tools.register(createRequestWaitExtensionTool(ctx, policy));
	ctx.on("tools/pre-execute", createWaitGuardListener(policy), { prepend: true });
	const history = new HistoryStore({
		filePath: defaultHistoryPath(),
		policy: () => {
			const current = readSettings();
			return {
				sampleWindow: current.sampleWindow,
				retentionDays: current.retentionDays
			};
		},
		warn: (message) => {
			ctx.logger.warn("%s: %s", PLUGIN_ID, message);
		}
	});
	const sessionCwd = (exec) => {
		const workingDirectory = ctx.get("workingDirectory");
		if (exec.agent === void 0 || workingDirectory === void 0) return void 0;
		try {
			return workingDirectory.get(exec.agent.session);
		} catch {
			return;
		}
	};
	const etaRuntime = createEtaRuntime({
		settings: readSettings,
		history,
		sessionLimits,
		waitPolicy: policy,
		sessionCwd,
		log
	});
	ctx.on("tools/pre-execute", etaRuntime.beforeExecute, { prepend: true });
	ctx.on("tools/execute", etaRuntime.aroundExecute);
	ctx.tools.guard((exec) => {
		const decision = decideWaitGuard(exec, policy);
		return decision.kind === "deny" ? decision.reason : void 0;
	});
	ctx.on("agent/pre-step", createSuppressReminderListener({
		settings: readSettings,
		log: (message) => {
			ctx.logger.debug("%s: %s", PLUGIN_ID, message);
		}
	}));
	ctx.logger.info("%s: host loaded", PLUGIN_ID);
}
//#endregion
export { Config, apply, inject, name };

//# sourceMappingURL=index.js.map