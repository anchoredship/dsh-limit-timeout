# M1 真实宿主设置页验证记录

> 日期：2026-12-17  
> 宿主：Windows DSH Desktop `0.3.0-rc.2` 的隔离运行  
> 隔离位置：`dsh-eta-guard/.dsh-test/`（`DSH_HOME` 单独指向；`.gitignore` 忽略）。
> `desktop` profile 未参与、未改动。

## 环境与入口

- 隔离 `DSH_HOME`：`D:\Learning\College\self\神奇妙妙小道具\dsh-eta-guard\.dsh-test`
- `scratch` profile 从 `web` 模板初始化，manifest 的 bundles 为
  `@deepseek-ai/dsh-base`、`@deepseek-ai/dsh-web-app`、`dsh-eta-guard`。
- 本地开发包通过 `dsh plugin --profile scratch add file:D:/…/dsh-eta-guard` 安装（pnpm 11.28.5，退出码 0）。
- 启动命令：`dsh --profile scratch --port 52891 --no-open`（使用安装包自带的 `0.3.0-rc.2` CLI）。
- 用独立 user-data-dir 的无头 Microsoft Edge（CDP）操作页面，视口 `1410x971`；
  启动 URL 携带的进程 token 只存在于本机临时日志，没有写入本记录或仓库。
- 页面从侧栏“插件”进入，打开 `dsh-eta-guard` 卡片，滚动到“ETA 守护（估计耗时）”分组。

## 观察结果

### 1. 初始值

页面打开后，9 个新字段的初始值均为默认值：

| 控件 ID | 初始显示 |
|---|---|
| 开关 `启用 ETA 守护` | 开（`aria-checked=true`） |
| `plugin-config-eta-factor` | `3` |
| `plugin-config-eta-stat` | `median`，选项为 `中位数 (median)` / `P90 分位` / `P95 分位` |
| `plugin-config-eta-min-samples` | `3` |
| `plugin-config-eta-tail-factor` | `1.5` |
| `plugin-config-eta-min-estimate` | `5000`，标签含“（毫秒）” |
| `plugin-config-eta-max-budget` | `1800000`，标签含“（毫秒）” |
| `plugin-config-eta-sample-window` | `50` |
| `plugin-config-eta-retention-days` | `30` |

此时保存按钮为禁用状态。截图：[m1-settings-eta-initial.png](./m1-settings-eta-initial.png)。

### 2. 合法保存（A 组）

把设置改为：

```text
enabled=false, factor=4.5, estimateStat=p90, minSamples=4, tailFactor=2,
minEstimateMs=10000, maxBudgetMs=900000, sampleWindow=20, retentionDays=14
```

字段无 `aria-invalid`，填写后“保存”按钮启用。点击保存并等待后：

- 页面没有错误提示，保存按钮重新禁用，字段保留所填值；
- 隔离 profile 的 `cordis.patch.yml` 写入：

```yaml
- id: dsh-eta-guard
  name: dsh-eta-guard
  config:
    enabled: false
    factor: 4.5
    estimateStat: p90
    minSamples: 4
    tailFactor: 2
    minEstimateMs: 10000
    maxBudgetMs: 900000
    sampleWindow: 20
    retentionDays: 14
```

### 3. 客户端非法数值拦截

在 A 组已保存、无 dirty 草稿时，把 `factor` 改为 `0`：

- 输入框出现 `aria-invalid=true`；
- 说明位显示：“请输入大于 0 的有限数（可填小数）。”；
- “保存”按钮保持禁用，不会发出保存；
- 把值改回 `4.5` 后 `aria-invalid` 清除，保存按钮仍禁用（值未改变）。

### 4. 跨字段非法值被 Host 拒绝且不落盘

把 `minEstimateMs` 从 `10000` 改为 `950000`（高于 `maxBudgetMs=900000`），点击保存：

- 页面显示：`保存失败：请检查数值范围及上下限关系后重试；你的修改仍保留着。`
- 草稿仍是 `950000` / `900000`，保存按钮保持可用（可修改后重试）；
- 保存前后 `cordis.patch.yml` SHA-256 完全相同：
  `242681D4A80A80D4FB7F1A03075633A24B0AD0A4B7E01A87582E57619314BBF3`；
- 文件里的 `minEstimateMs` 仍是旧值 `10000`，没有静默接受非法值。

这张截图使用同一第二阶段测试配置（`minEstimateMs=1300000`、`maxBudgetMs=1200000`）再次验证并截取，
结果相同：失败提示可见、草稿保留、合法已保存值不变。
截图：[m1-settings-eta-invalid.png](./m1-settings-eta-invalid.png)。

### 5. 服务重启后仍保留

停止 scratch web 进程（旧 PID `36896`），用相同 `DSH_HOME`/`scratch` profile/端口重新启动
（新 PID `9684`，`--no-open`），重新加载页面并用新入口 token 打开插件卡片：

页面读回 A 组：开关关、`factor=4.5`、统计量 `P90`、`minSamples=4`、`tailFactor=2`、
`minEstimateMs=10000`、`maxBudgetMs=900000`、`sampleWindow=20`、`retentionDays=14`；
保存按钮禁用。截图：[m1-settings-eta-after-restart.png](./m1-settings-eta-after-restart.png)。

### 6. 不重启的热更新（B 组）

在同一运行中的服务（PID `9684`）和同一页面上改为：

```text
enabled=true, factor=5, estimateStat=p95, minSamples=5, tailFactor=1.75,
minEstimateMs=8000, maxBudgetMs=1200000, sampleWindow=40, retentionDays=21
```

点击保存成功后：

- 页面无错误提示、输入显示新值、保存按钮禁用；
- 服务 PID 保存前后都是 `9684`（没有重启）；
- `cordis.patch.yml` 的 `dsh-eta-guard` config 立即变为上述 B 组；
- 重新加载页面丢弃非法草稿后再次打开卡片，读到的仍是 B 组，且无失败提示。

截图：[m1-settings-eta-hotupdate.png](./m1-settings-eta-hotupdate.png)。

## 结论与未覆盖

- 已验证 **真实 0.3.0-rc.2 宿主的设置卡片能显示新字段、修改、保存；非法值被客户端/Host 拒绝；
  重启保留；保存后无需重启即更新**。上游的 volatile Config + `configForms` 方案在 0.3.0-rc.2
  的隔离桌面宿主运行中成立，无需改为自定义 JSON。
- `enabled=false` 的保存、回读、重启保留已验证；把 `enabled=false` 接到“停止记录耗时/停止 ETA 约束”
  的运行时代码属于 M3（M1 还没有 ETA 计时器或约束逻辑），届时必须在真实宿主验证实际停止效果。
- 测试结束后已关闭 scratch web 与无头 Edge；未安装或改动 `desktop` profile。
