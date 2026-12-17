# M5 安装、验证与回滚记录

> 日期：2026-12-17  
> 宿主：Windows DSH Desktop `0.3.0-rc.2`（当前 desktop profile）  
> 安装来源提交：`52abfa5`（`feat/eta-guard`，工作树干净；安装包版本 `0.1.0`）  
> 操作范围：按用户 M5 明确确认，在桌面端插件页安装到 desktop profile；没有调用
> `dsh plugin --profile desktop`，没有把任何凭据写入文档。

## 安装前预检

`docs/evidence/m5-preflight.txt` 记录：

- `git status --porcelain` 为空，HEAD = `52abfa5c91d8cc147e29645c97ee89054d328461`（`feat/eta-guard`）；
- `node --check lib/index.js`、`node --check lib/client.js` 退出码 0；
- `pnpm pack --dry-run` 列出 `cordis.patch.yml`、`dsh-plugin.naming.json`、`lib/*`、`LICENSE`、
  `package.json`、`README.md`；
- manifest：`name=dsh-eta-guard`、`version=0.1.0`、`main=lib/index.js`、`type=module`、
  `dsh.bundle.patch=./cordis.patch.yml`、`engines.dsh=^0.3.0-rc.1`；
  官方包均在 `peerDependencies`（`@deepseek-ai/cordis`、`dsh-agent`、`dsh-api-remotes` 等），
  运行时依赖只有 `@deepseek-ai/schemastery`；
- 上游 M0 三层验证与 M4 真实宿主 52 项检查均为历史证据；安装前工作树与 M4 的干净提交一致。

## 安装前备份与哈希

在点击安装前，把以下文件原样复制到忽略目录
`dsh-eta-guard/.tmp/m5-desktop-backup/`，并核对副本 SHA-256 与原件一致：

| 文件 | 安装前 SHA-256 |
|---|---|
| `package.json` | `bc00c83070a2e754478cdc87c1e3f2468b0e76b6c746749c36c9315101eba18c` |
| `cordis.patch.yml` | `7c96a5e14b44eb721be9ca15afe80a7102832f2b77186535ede6efcfd31a4470` |
| `pnpm-lock.yaml` | `cbe44620533c051cecee1028f9e50428177aca3a446620c387f1f122446ce486` |
| `cordis.yml`（附加安全备份） | `c300dcf2ebc5f02062d6591268d29d3db6fe45e0cb138f5467276fe2ba06076e` |
| `pnpm-workspace.yaml`（附加安全备份） | `b1655262726f4431161bb646d068380e25a5a4b3af30ebeff3751c493891935e` |

安装前 desktop 的依赖 10 个、bundles 19 个，均不含 `dsh-eta-guard` /
`dsh-limit-timeout`。上述哈希也已写入 [desktop-profile-before-m5.sha256](./desktop-profile-before-m5.sha256)；
备份副本与原件逐一 MATCH。备份目录不进入 Git，不包含 `.credentials.yaml` 或会话数据。

## 桌面端安装过程

1. 通过 CUA 操作已打开的 DeepSeek Harness 桌面窗口，点击侧栏「插件」；
2. 点击「添加插件」，在“包名或地址”输入框填入本地目录：
   `D:\Learning\College\self\神奇妙妙小道具\dsh-eta-guard`；
3. 点击「安装」。安装对话框显示“已安装”，名称为 `dsh-eta-guard`、版本 `0.1.0`，并提供
   「立即启用」；点击后插件出现在“已安装插件”列表，开关为开启，详情页显示运行中。
   插件页设置卡同时显示 ETA 守护字段（`factor=3`、`median`、`minSamples=3`、`tailFactor=1.5`、
   `minEstimateMs=5000`、`maxBudgetMs=1800000`、`sampleWindow=50`、`retentionDays=30`）。

### 安装后的 profile 变化

核对结果见 [m5-profile-after.json](./m5-profile-after.json)：

- `package.json` 新增依赖
  `"dsh-eta-guard": "link:D:/Learning/College/self/神奇妙妙小道具/dsh-eta-guard"`，
  `dsh.profile.bundles` 19 → 20，新增 `dsh-eta-guard`；
  桌面插件页的本地目录安装由宿主使用 `link:`（不是 `file:`），因此安装后的仓库路径必须保留；
- `pnpm-lock.yaml` 随之更新；`cordis.patch.yml`、`cordis.yml`、`pnpm-workspace.yaml` **未改变**
  （说明默认配置生效，没有需要写入 patch 的字段；哈希与安装前备份一致）；
- `node_modules/dsh-eta-guard/package.json` 为 `0.1.0`，
  `lib/index.js` SHA-256 与仓库当前构建一致：
  `409BB4E47983AD5B3052402FBE6DE2EAF023C77CA6B550C86E9E213DA8686C2E`。
  即桌面端运行的是 M4 真宿主验证过的同一份 Host/Client 构建。
- 安装后当前 Host 进程没有中断；插件页显示运行中，当前会话的系统提示出现本插件的
  Wait budget 说明（120000 ms 上限与硬天花板 1800000 ms），插件设置页的 ETA 字段可读
  （见 [m5-plugin-detail.webp](./m5-plugin-detail.webp)）。

## 安装后的桌面活体验证

安装前 desktop 没有 `eta-guard` history；启用后，当前活动会话真实调用了 `pwsh`。见
[m5-live-verification.json](./m5-live-verification.json) 与
[m5-desktop-history-after.json](./m5-desktop-history-after.json)：

- 同一无害命令 `Start-Sleep -Milliseconds 250; Write-Output 'eta-m5-live'`（workdir 为当前
  工作区根目录）连续 3 次成功；第 4 次**不带** `timeoutMs` 被真实 ETA 在启动前拒绝：
  `ETA guard: ... 3 successful samples; E = 726 ms (median), p95 = 747 ms, ... T = 5000 ms ...`；
- 带显式 `timeoutMs: 5000` 重试成功，输出 `eta-m5-live`；
- 真实 desktop 历史文件 `C:\Users\mine1\.dsh\eta-guard\history.json` 中该指纹样本数为 4，
  耗时 `747/726/724/740 ms`（与拒绝理由和重试一致）；文件为
  `version/salt/entries(durationMs,timestamp)` 元数据，无命令原文/workdir/输出；
- 用户随后**手动重启了完整 desktop 应用**（新 Host 创建于 `2026-12-17 13:56:10 +08:00`）。
  重启后核对见 [m5-restart-verification.json](./m5-restart-verification.json)：旧主进程/Host
  PID `28112`/`27620` 已退出；新主进程 PID `3356`、新 Host PID `16284`（GUI 端口 `59011`）。
  desktop profile 仍存在 `link:` 依赖与 `dsh-eta-guard` bundle（20 个），安装的
  `lib/index.js` 哈希仍与仓库一致；`C:\Users\mine1\.dsh\eta-guard\history.json` 仍含
  `eta-m5-live` 指纹的 4 条样本（`747/726/724/740 ms`）。
- 重启后的同一命令缺省 `timeoutMs` 立即再次被 ETA 拒绝：
  `4 successful samples; E = 726 ms (median), p95 = 747 ms, T = 5000 ms`；带
  `timeoutMs=5000` 重试再次成功输出 `eta-m5-live`。重试后该指纹为 5 条样本
  （`747/726/724/740/751 ms`，[m5-history-after-restart.json](./m5-history-after-restart.json)），
  证明重启后插件仍被加载、实时读取持久化 history 并按配置生效。
- 实际的桌面卸载、禁用或“恢复备份→重启”回滚未执行，保留已安装并启用的交付状态。

## 回滚步骤（已准备；本次未对已交付安装执行卸载）

如安装后需要撤回，优先走桌面插件管理，不直接与正在运行的 Host 抢写 profile：

1. 打开桌面 `插件` 页，进入 `查看 dsh-eta-guard`，点击 `卸载 dsh-eta-guard`；或在插件列表关闭
   `启用 dsh-eta-guard` 开关以仅停用（disable 不删除依赖与历史）。按界面提示确认；如宿主要求，
   重启桌面应用后检查 Wait budget 说明、`request_wait_extension` 工具与 ETA 设置卡是否已消失。
2. 若插件页卸载失败或 profile 需要精确回到安装前：退出 DeepSeek Harness 桌面应用，将备份目录
   `.tmp/m5-desktop-backup/` 的 `package.json`、`cordis.patch.yml`、`pnpm-lock.yaml`（以及
   附加的 `cordis.yml`、`pnpm-workspace.yaml`）原样复制回
   `C:\Users\mine1\.dsh\profiles\desktop\`，然后重启桌面应用。不要从旧副本手工拼接敏感字段；
   备份文件不含凭据值，只有正常的插件配置引用。
3. 回滚后核对：
   - 5 个文件 SHA-256 与本记录“安装前备份与哈希”表一致；
   - `package.json` 不含 `dsh-eta-guard`，bundles 回到 19 项且不含它；
   - 启动日志无 `dsh-eta-guard` 插件加载错误，系统提示不再出现 Wait budget 说明；
   - 原有 `dsh-limit-timeout`/其他插件行为与安装前一致（安装前本机没有 `dsh-limit-timeout`，
     M0 基线也确认过）。
4. 可选清理本插件自有的学习数据：退出 Host 后删除
   `C:\Users\mine1\.dsh\eta-guard\history.json`（只影响 ETA 学习样本，不影响别的 profile 文件）。
   本次 live 验证产生的 `eta-m5-live` 等样本是刻意的学习样本；如回滚到未安装状态可一并清除。

### 回滚记录边界

- 备份完整性与可恢复性已核对：5 个备份副本与安装前原件 SHA-256 一致；安装后仅
  `package.json`、`pnpm-lock.yaml` 改变，其余快照文件未变，因此按上述步骤恢复可回到安装前
  manifest 与配置。
- 用户已手动完成一次完整 desktop 重启，并已在重启后复验插件加载、设置与 history 保留
  （见 [m5-restart-verification.json](./m5-restart-verification.json)）。
- 本次仍**没有实际点击卸载或恢复备份**来保留已安装交付状态；也没有执行“恢复备份→重启”
  的回滚演练。`scratch` profile 上的 remove/add 循环（M4 前刷包）与重启历史验证证明该插件
  可从 manifest 移除/重装并重新加载；备份 5 文件与安装前哈希仍可随时用于回滚。
