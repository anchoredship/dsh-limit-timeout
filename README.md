# dsh-eta-guard

限制 DSH agent 单次工具调用可以让调用方等待多久，并提供基于历史命令耗时的 ETA 守护设置。

> 当前分支是独立开发副本，包名与 bundle entry id 已改为 `dsh-eta-guard`。
> M1 已落地全部 ETA 配置字段、Host 校验与中英文设置页；M2 已完成历史账本与估算器纯模块；运行时约束在 M3 接入。

## 它解决什么

`bash` 的 `timeoutMs`、`pwsh` 的 `timeoutMs`、`job_output` 的 `timeout_ms` 这类参数由模型自己填写，部署侧原本只有一个很宽的工具配置兜底。本插件在调用真正执行前检查这些参数：

- 超过本会话等待上限的调用被拒绝，拒绝理由写清当前上限，并给出替代做法：降低等待
  时间，改用后台执行 (`run_in_background: true` + `job_output`)，或者调用
  `request_wait_extension` 向你申请提升。
- 申请走 DSH 原生审批通道，由你决定是否批准；批准后只对当前进程内的这个会话生效。
- ETA 守护字段用于配置“历史耗时估算 → 告警阈值”的策略。M1 把这些字段放进 Host Config 与设置卡片；M2 实现了账本/估算器模块；实际采集与运行时检查在 M3 接入。

## 安装

开发验证推荐用本地 `file:` 路径安装到隔离 profile，例如：

```shell
dsh plugin --profile web add file:D:/path/to/dsh-eta-guard
```

仓库地址是 [anchoredship/dsh-limit-timeout](https://github.com/anchoredship/dsh-limit-timeout)（`feat/eta-guard` 分支）。最终安装到桌面端时，应先用插件页备份并在确认后进行。

要求 DSH `^0.3.0-rc.1`，开发和测试使用 `0.3.0-rc.1`，并已在桌面端 `0.3.0-rc.2` 检查过 API 与配置机制。客户端使用宿主提供的 React 19。

web 与 desktop 两个 profile 跑的是同一套 Web 应用，桌面端只是多起一个 Host 子进程并给 `<html>` 打上平台标记，所以同一份包在两边通用，不需要分别构建。

## 设置

设置界面位于插件页的 `dsh-eta-guard` 配置卡片，包含全部字段，其中全局默认等待
上限是日常唯一需要改的值；ETA 守护字段在卡片下半部分的独立分组中。

这一页是草稿式编辑: 改动不会立即生效, 有未保存改动时 "保存" 按钮才可用;
保存是一次原子写入, 离开页面或重新加载会丢弃未保存稿。保存时 Host 会按最新 schema 与
跨字段规则校验候选配置；非法值会导致保存被拒绝、草稿保留，不会静默回退。

| 字段 | 默认值 | 说明 |
| --- | --- | --- |
| 全局默认等待上限 (`defaultLimitMs`) | 120000 | 单次调用可声明的最大等待, 覆盖 `timeoutMs` 与 `timeout_ms` |
| 硬天花板 (`hardLimitMs`) | 1800000 | 即使你批准了提升, 实际等待也不会超过它; 调低它会立刻收回已批准的提升 |
| 允许模型申请提升 (`allowEscalation`) | 开 | 关闭后模型看不到申请途径, 超限调用只被拒绝 |
| 要求显式声明等待时长 (`requireExplicitJobWaitMs`) | 关 | 开启后 `job_output` 的 `wait: true` 必须同时给出 `timeout_ms` |
| 屏蔽重复调用提醒 (`suppressRepeatToolReminders`) | 关 | 开启后 `repeat-tool-reminder` 注入的重复调用提醒不再进入模型请求 |

### ETA 守护设置（M1）

| 字段 | 默认值 | 作用 | 约束与提示 |
| --- | ---: | --- | --- |
| `enabled` | `true` | 记录历史耗时并启用 ETA 守护 | 布尔；关闭后停止学习与 ETA 检查 |
| `factor` | `3` | 告警线中的 `factor × E` | 有限正数，可填小数；推荐 1–20 |
| `estimateStat` | `median` | 从成功样本取哪个统计量作为 E | `median` / `p90` / `p95` |
| `minSamples` | `3` | 开始估算前所需的最少成功样本数 | 整数 ≥ 1 |
| `tailFactor` | `1.5` | 尾部安全线 `tailFactor × p95` | ≥ 0 的有限数；0 关闭尾部项，推荐 ≤ 5 |
| `minEstimateMs` | `5000` | 告警线下限（毫秒） | 整数 ≥ 0，且不得高于 `maxBudgetMs` |
| `maxBudgetMs` | `1800000` | 告警线上限（默认 30 分钟） | 正整数，且不得低于 `minEstimateMs` |
| `sampleWindow` | `50` | 每个指纹保留的最近成功样本数 | 整数 ≥ 1；推荐 10–500 |
| `retentionDays` | `30` | 历史样本过期天数 | 整数 ≥ 1；推荐 7–365 |

全部阈值、窗口与保留期都是 Host Config 字段，默认值只是初值；运行时判断读取当前生效配置。
保存后的 volatile 字段无需重启即可在下一次判断中生效。

## 运行时行为

- `tools/pre-execute` 先拒绝超限调用。DSH 派发前由 `tools.guard` 按最新配置复核,
  即使前置策略提前允许也不能越过上限。同时声明两种等待参数时按较大值判断。
- 申请获批后复核取消信号, 会话和最新部署限制。已取消或不再允许的申请不生效,
  迟到的较小批准也不会降低已生效的上限。
- 工具参数在进入策略管线前已经记录并呈现, 所以插件只能拒绝, 不能改写参数; 这也是
  不做静默钳制的原因。
- 提升按会话对象记录在进程内存里: 新会话, 会话恢复与进程重启都回到全局默认值。
- 每次拒绝都会以 info 级别记入 Host 日志, 包含工具名, 调用 id, 当前上限与是否已提升。
- "屏蔽重复调用提醒" 在 `agent/pre-step` 过滤 `repeat-tool-reminder` 的注入消息: 只改
  变模型看到的内容, 会话日志与历史回放不受影响, 被过滤的条数记入 debug 日志。
- ETA 的历史账本（`src/history.ts`）与估算器（`src/estimator.ts`）纯模块已在 M2 完成并测试，
  但尚未接入运行时（M3）；契约与已选路线见 `docs/spikes.md`。

## 边界

- 只覆盖模型可控的等待参数 (`timeoutMs`, `timeout_ms`). 工具自身的部署超时 (例如
  `web_fetch` 的 `fetchTimeoutMs`) 不受影响。
- `job_output` 只写 `wait: true` 而不写 `timeout_ms` 时, 等待时长由 `dsh-tool-jobs`
  自己的 `waitTimeoutMs` 决定, 默认配置下不受本插件约束; 需要严格限制就打开
  "要求显式声明等待时长"。
- 提升不写入会话日志, 因此不可回放, 也不能跨进程保留。

## 开发

```shell
just install
just typecheck
just build
just test
just verify
```

`src/` 是 TypeScript 源码, `lib/` 是构建产物 (随包提交). Host 半区注册设置, 拦截器,
申请工具与运行时提示; Client 半区注册设置界面入口。

Windows 上如果 `just` 默认找到 Git Bash，但 pnpm 12/测试临时目录与之不兼容，可在本次命令中让
`just` 使用 `cmd.exe` 并把 `TEMP`/`TMP` 指向项目内忽略目录 `.tmp/`；这只是本地运行环境调整，不改
上游 `justfile` 或插件代码。M0 的复现记录见 `docs/progress.md`。
