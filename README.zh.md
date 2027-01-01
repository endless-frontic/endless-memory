# Endless Context Manager

[English](README.md) | 中文

面向 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（DSH）的
会话级长程记忆与可逆上下文裁剪。

`endless-memory` 是一个 DSH 插件 bundle。它为当前会话维护一组可编辑的 Markdown
笔记，在后台维护这些笔记，并把较长的历史裁剪为摘要化的区间（span），而这些区间的
原始内容仍可从磁盘恢复。它取代内部的 `@local/dsh-context-manager` 包，且不改变
状态在磁盘上的存放位置。

**论文：** [arXiv:2612.22220](https://arxiv.org/abs/2612.22220) — *Endless-Harness: Parallel Context Management and On-Demand Skill Routing for Long-Horizon Agents*（2026 年 12 月）。

| | |
|---|---|
| npm 包 | `endless-memory` |
| 版本 | 0.2.6 |
| 许可证 | MIT |
| DSH 引擎 | `>=0.2.1-rc.5 <0.3.0-0 || >=0.3.0-rc.1 <0.4.0-0 || >=0.4.0-rc.2 <0.5.0-0`（0.2、0.3 与 0.4 系列；含预发布版本） |
| Node.js | `>=24.9.0` |
| 运行时依赖 | 无（仅使用 Node 内置模块与相对导入） |
| 插件行 id | `endless-memory` |

## 功能

1. **每个会话的 Markdown 笔记。** 事实、决策与可证伪的主张以可编辑的 Markdown
   文件形式存放在 `<workspace>/.sciagent/memory/<session-id>/`。这些笔记就是权威
   来源：模型可以通过后台 curator 创建、修订和取代它们。新会话从空的笔记目录开始；
   笔记从不在会话之间迁移。
2. **后台 ContextManager。** 当窗口占用达到若干比例点时，curator 与 adviser 会读取
   当前模型可见表面（surface）以及笔记目录，并在不阻塞主代理的情况下维护笔记。
   adviser 每次执行会在 `claims.md` 中记录一条主张，并且可以暂存一条简短建议，
   在下一个安全边界投递。
3. **可逆裁剪。** 达到裁剪阈值时，pruner 会选出连续的历史区间；宿主把每个被替换的
   原始内容归档到 `.sciagent/context-manager/archives/` 下，并用一条摘要加上
   `memory://pruning/...` 恢复指针替换每个区间。`/compact` 按需走同一条路径。

发布分为两个阶段：**prepare**（模型调用、归档写入、目录渲染）与 **commit**（同步
追加）。计划只在 `agent/pre-step` 处提交，且仅当没有任何工具调用仍在等待其结果时
才提交：如果在某次工具调用与其结果之间追加了用户消息，Messages API 会以
`tool calls need immediate results` 拒绝该会话。HTTP 请求只会准备一次裁剪执行，
从不发布它。

## 报告的效果

2026 年 12 月的一份技术报告在四个基准（BrokenArxiv0926、ArxivMath 0926、TCSExam
construction、PRL-Bench）上，以相同的 **DeepSeek-V4.1-Flash** 基线配合 DSH 原生压缩，
评估了该上下文管理器设计。报告给出 **11.6% 的平均相对提升**，其中包括 ArxivMath
准确率 45.28% → 54.0%、TCSExam 平均奖励 0.8013 → 0.8991，同时估计
**每个任务成本增加 18.7%**。

该评估使用的是内部 0.1 系列 bundle；本公开包不保证能复现这些数字。摘要与注意事项见
[RESULTS.md](RESULTS.md)；完整的四配置表格见
[技术报告摘录](https://github.com/endless-frontic/endless-plugins/blob/main/reports/context-manager-and-skill-router.md)。

## 环境要求

- DSH `0.2` 系列中的 `0.2.1-rc.5` 及以上，或 `0.3` 系列中的 `0.3.0-rc.1` 及以上，或 `0.4` 系列中的
  `0.4.0-rc.2` 及以上。声明的 `engines.dsh` 范围由 DSH 的插件管理器校验（含预发布版本），因此它接受
  `0.2.1-rc.5` 至 `0.2.x`、`0.3.0-rc.1` 至 `0.3.x` 以及 `0.4.0-rc.2` 至 `0.4.x`，并拒绝 `0.1.x` 与 `0.5.x`。
  已在 DSH 0.2.2-rc.5、0.3.0-rc.5 与 0.4.0-rc.2 上实测。
- Node.js `>=24.9.0`（DSH 运行时要求）。
- 已配置的辅助模型路由。除非在插件配置中设置了 `provider` / `model`，否则后台执行
  使用会话的默认模型。
- 插件只管理**根会话**。子代理会话与委派会话不受影响。

## 安装

该包是一个 DSH bundle：profile 的包管理器安装它之后，DSH 会从 profile 的
`node_modules` 中解析它，并把它的 `cordis.patch.yml` 作为一个组合层应用。

### 从 Endless 市场索引安装（一键）

1. 如果可选的 **Plugin market** bundle
   （`@deepseek-ai/dsh-experimental-plugin-market-bundle`）尚未启用，请在插件
   （Plugins）页面启用它。
2. 在 **Plugins → Discover** 中添加索引 URL
   `https://endless-frontic.github.io/endless-plugins/market-index.json`。
3. 搜索 **Endless Context Manager** 并选择 **Install**。安装市场 bundle 同时也会在
   `dsh.profile.bundles` 中选中它。

### 从 npm 安装（直接安装）

在 DSH Web/桌面应用中：

1. 打开 **Plugins** 页面并选择 **Add plugin**。
2. 输入 npm 包名 `endless-memory` 并确认安装。
3. 安装会选中该 bundle。如果页面提示该 bundle 尚未运行，请重启 DSH（没有热重载的
   profile 会在下次启动时应用新的层）。

在终端中使用 DSH CLI：

```sh
# 1. 把包安装到一个 profile（转发给该 profile 的 pnpm）。
dsh plugin --profile web add endless-memory

# 2. 安装同时会选中该 bundle：在 DSH 0.2.2 上，插件管理器会
#    在 $DSH_HOME/profiles/web/package.json 中协调 dsh.profile.bundles。
#    确认该行已被组合；如果你的 DSH 版本没有自动选中新的 bundle，
#    请在插件（Plugins）页面启用它：
dsh --profile web --dump-config | Select-String endless-memory
```

### 安装本地 tarball

```sh
npm pack                       # 在本仓库的一个检出目录中
dsh plugin --profile endless-test add ./endless-memory-0.2.6.tgz
```

然后在该 profile 的 `dsh.profile.bundles` 中加入 `"endless-memory"`（或在 Plugins
页面启用它）。测试请使用一个临时 profile；在确认 bundle 能正常加载之前，
不要改动正在使用的 profile。

### 验证安装

```sh
# 组合后的 profile 必须包含行 id "endless-memory"。
dsh --profile web --dump-config

# 然后，在一个会话中：
/contextmanager status
```

`/contextmanager status` 会报告开关、笔记数量、表面项与 token 数量、待处理的计划，
以及最近一次 curator/prune 的时间。

## 用法

| 命令 | 含义 |
|---|---|
| `/contextmanager status` | 开关、笔记、token、待处理计划、最近一次执行 |
| `/contextmanager on` \| `off` | 会话级自动维护开关（写入一个标记文件） |
| `/contextmanager prune` | 与 `/compact` 相同 |
| `/contextmanager cancel` | 丢弃已准备好的一次执行；历史保持不变 |
| `/contextmanager curate` | 立即执行一次笔记维护 |
| `/compact` | 把较早的历史裁剪为已归档的摘要；在下一次模型请求之前发布 |

`/compact` 挂载在每个根代理自己的作用域内，因此优先于预设自带的原生压缩命令。
`model`、`effort` 与 `replay` 子命令不可用：辅助路由属于插件配置，遥测回放尚未
实现。

## 配置

配置位于 profile patch 中 `endless-memory` 这一行之下。一个 patch 会替换该行的整个
`config`，因此需要重新写全所有你想保留的设置。未知键会导致插件加载失败。

profile patch 示例（`$DSH_HOME/profiles/web/cordis.patch.yml`）：

```yaml
- id: endless-memory
  config:
    enabled: true
    provider: deepseek-official
    model: deepseek-v4-flash
    pruneLivingRatio: 0.7
```

| 键 | 默认值 | 含义 |
|---|---|---|
| `enabled` | `true` | 自动维护与裁剪的总开关。 |
| `maintenanceRatio` | `0.125` | 一次 curator 执行使用的窗口新增 token 比例。 |
| `pruneNewRatio` | `0.25` | 裁剪使用的窗口新增 token 比例。 |
| `pruneLivingRatio` | `0.70` | 裁剪使用的窗口总 token 比例。 |
| `holdRatio` | `0.78` | 在 `agent/pre-step` 处，当表面已经达到该比例时挂起请求并裁剪。 |
| `tailRatio` | `0.25` | 永不裁剪的最新表面比例。 |
| `contextWindowFallback` | `262144` | token 计量器没有投影时使用的窗口大小。 |
| `provider` | 会话默认 | 辅助模型 provider；必须与 `model` 一起设置。 |
| `model` | 会话默认 | 辅助模型 id；必须与 `provider` 一起设置。 |
| `reasoningEffort` | provider 默认 | 显式推理力度；否则在 provider 支持时使用 `off`。 |
| `curatorMaxOutputTokens` | `8000` | curator 输出上限。 |
| `prunerMaxOutputTokens` | `8000` | pruner 输出上限。 |
| `requestTimeoutMs` | `300000` | 单次辅助模型调用的截止时间。 |
| `maxTranscriptBytes` | `120000` | curator 输入快照上限。 |
| `maxPruneInputBytes` | `400000` | pruner 输入快照上限。 |
| `maxNoteBytes` | `1048576` | 单个笔记文件的最大大小。 |
| `maxNoteAbstractBytes` | `350` | 单条笔记摘要（abstract）的最大大小。 |
| `maxCatalogBytes` | `22000` | 常驻笔记目录上限。 |
| `maxNotesForCurator` | `60` | 一次 curator 提示中包含的笔记数量。 |
| `idleDelayMs` | `15000` | `turn/end` 之后的防抖时间。 |
| `stepCadenceMs` | `60000` | 运行中途的节拍检查间隔；`0` 表示禁用。 |
| `adviserEverySteps` | `8` | 每 N 步执行一次 adviser；`0` 表示禁用。 |
| `adviserMaxOutputTokens` | `1200` | adviser 输出上限。 |
| `adviserTranscriptBytes` | `24000` | adviser 输入转录上限。 |
| `adviserMaxItems` | `30` | 展示给 adviser 的最近表面项数量。 |
| `retryDelayMs` | `300000` | 后台执行失败后的退避时间。 |
| `verbose` | `false` | 记录空操作执行。 |

这些阈值是模型可用上下文窗口的比例。默认值被刻意设得低于原生压缩
（`compaction-basic` 中的 `thresholdRatio = 0.8`），以便裁剪先一步触发阈值。
`holdRatio = 0.78` 是硬性保护：在 `agent/pre-step` 处，当计划正在准备或发布时，
下一次模型请求会被挂起，待表面缩小后再放行。任何 `compaction/*` 会话事件都会让插件
记录一条警告，因为这意味着裁剪没有先一步触发阈值。

## 存储

| 路径 | 内容 |
|---|---|
| `<workspace>/.sciagent/memory/<session-id>/<note-id>.md` | 笔记（可编辑的权威来源） |
| `<workspace>/.sciagent/context-manager/<session-id>.disabled` | 会话级关闭开关 |
| `<workspace>/.sciagent/context-manager/archives/<session-id>/<pass>/` | 被裁剪的原始内容：`manifest.json` 与 `<sha256>.txt` |
| `$DSH_HOME/context-manager/<session-id>/state.json` | 计数器、检查点序列、待投递建议、挂起计数 |
| `$DSH_HOME/context-manager/<session-id>/claims.md` | adviser 记录的主张（仅追加） |

`$DSH_HOME` 默认为 `~/.dsh`。笔记文件使用如下头部：

```markdown
Finding
kind: memory | claim
status: proposed | verified | invalidated | superseded
abstract: one line under 350 UTF-8 bytes

body
```

## 隐私与数据处理

Endless Context Manager 处理的是会话中模型可见的历史。在敏感工作中启用它之前，
请先阅读本节。

- **模型调用。** curator、adviser 与 pruner 会把被截断的会话内容（最近的消息、工具
  输出以及笔记内容）发送给**配置的模型 provider**。后台调用有三类：笔记维护、
  adviser 主张以及裁剪计划。**adviser 默认开启**（`adviserEverySteps: 8`）；
  curator 与 pruner 在各自配置的阈值处运行。设置 `adviserEverySteps: 0` 可停止
  adviser 调用，设置 `enabled: false` 可停止所有后台调用。插件不运行自己的服务器，
  也不会向任何地方发送遥测、分析或崩溃数据。设置 `provider` / `model` 可把这些调用
  路由到你选择的 provider。
- **磁盘内容。** 笔记、主张、归档与状态文件都包含对话内容。归档逐字保留原始消息，
  因此被裁剪的区间仍然可以恢复。请把 `.sciagent/` 与 `$DSH_HOME/context-manager/`
  视为与会话本身同等敏感。
- **数据保留。** 不会自动删除任何内容。归档的执行记录与笔记会一直保留，直到你手动
  删除。要清除某个会话的记忆数据，请删除 `.sciagent/memory/<session-id>/`、
  `.sciagent/context-manager/archives/<session-id>/` 与
  `$DSH_HOME/context-manager/<session-id>/`。
- **会话级关闭开关。** `/contextmanager off`（或 `off` HTTP 动作）会停止该会话的
  自动维护与裁剪；标记文件位于 workspace 中。在插件行配置中设置 `enabled: false`
  可为所有会话禁用该插件。
- **日志。** 诊断行携带计数、会话 id、归档执行 id 与错误消息——插件自身路径不会
  记录原始对话文本。
- **密钥。** 插件不存储凭据；模型访问使用 profile 中已有的 DSH provider 配置。

## 已知限制

- **仅限根会话。** 委派会话与子代理会话永远不会被管理。
- **笔记写入器不需要子代理。** curator 返回经过校验的 JSON 笔记操作，由宿主写入
  文件。每个子代理的工具权限与子代理回放不属于本设计的一部分。
- **整条消息切分。** 裁剪以整条消息为单位汇总连续的表面项进行替换；重写单条消息
  内部的文本未实现。切分永远不会把工具调用与其结果分开：区间会扩展以覆盖整个
  调用/结果组，当该组无法被覆盖时，这次切分会被放弃。
- **推理项。** 被裁剪区间之外的带类型推理项保持不动，这与参考实现不同——后者会在
  检查点丢弃每一个带类型推理项。
- **原生压缩仍然安装。** 标准预设仍会挂载 `compaction-basic`，因此 DSH 的自动压缩
  可以作为兜底运行。`/compact` 是本插件的裁剪命令，而不是预设的手动压缩。
- **仅作建议。** 主张与建议只是上下文，永远不是工作流闸门。
- **旧历史的恢复。** 由 0.1 系列写入的历史可能在工具调用与其结果之间夹有检查点。
  修复端点（repair endpoint）会就地找到并折叠这段碎片（默认试运行）；原始事件仍
  保留在日志中，因此归档与原始调用依然可恢复。
- **没有辅助路由就没有后台工作。** 没有可用的模型路由时，插件会注入笔记目录，但
  跳过 curator、adviser 与 pruner 执行。
- **尚未移植。** 独立的只读 adviser 进程（此处的 adviser 以内联方式运行在步进
  节拍中）、强制检查轮次、保护快照、回复恢复以及遥测回放。

## 故障排查与恢复

插件在 DSH Web 服务器上提供一套诊断 HTTP 接口。每个响应都是 JSON；跨源请求会被
拒绝。

| 方法 | 路径 | 含义 |
|---|---|---|
| GET | `/dsh-context/api/status` | 会话、笔记、token、检查点、待处理计划 |
| GET | `/dsh-context/api/probe?sessionId=` | 持久事件类型、未完成的工具调用、边界判定 |
| GET | `/dsh-context/api/commands?sessionId=` | 某个代理实际生效的斜杠命令 |
| POST | `/dsh-context/api/command` | 执行一行斜杠命令（调试接口） |
| POST | `/dsh-context/api/curate` | 立即执行一次 curator |
| POST | `/dsh-context/api/prune` | 试运行一个计划；`{"publish":true}` 会准备它 |
| POST | `/dsh-context/api/prune-publish` | 准备一个计划；下一次 `agent/pre-step` 会发布它 |
| POST | `/dsh-context/api/prune-cancel` | 丢弃已准备好的计划 |
| POST | `/dsh-context/api/repair` | 试运行一次历史修复；`{"apply":true}` 会提交 |
| POST | `/dsh-context/api/off` \| `/on` | 会话级开关（标记文件） |

每个 POST 路由都接受 JSON 体中的 `sessionId`；当 profile 中恰好只有一个活动会话时，
这些路由可以自行推断。

如果某个会话的请求开始因 `tool calls need immediate results` 而失败，请先试运行
修复并阅读预览，然后再应用：

```sh
curl -X POST http://127.0.0.1:<port>/dsh-context/api/repair -d '{"sessionId":"<id>"}'
curl -X POST http://127.0.0.1:<port>/dsh-context/api/repair -d '{"sessionId":"<id>","apply":true}'
```

要离线检查一个已存储的会话，可重建其表面并列出协议问题：

```sh
node scripts/check-surface.mjs <session.v4.jsonl.zstd>
```

## 卸载与回滚

- **禁用。** 在插件（Plugins）页面关闭该 bundle，或从 profile 的 `package.json`
  中 `dsh.profile.bundles` 里移除 `"endless-memory"`。如果该 profile 没有热重载，
  请重启。
- **移除包。**
  ```sh
  dsh plugin --profile web remove endless-memory
  ```
- **移除数据。** 卸载会把笔记、归档与状态留在原处。删除 `.sciagent/memory/`、
  `.sciagent/context-manager/` 与 `$DSH_HOME/context-manager/` 以回收空间并清除
  内容。
- **回滚某个发布。** 显式安装之前的版本，例如
  `dsh plugin --profile web add endless-memory@0.2.0`，然后重启。状态与笔记格式在
  0.1 → 0.2 系列之间保持兼容（磁盘路径与配置键均未改变）。已发布的版本永远不会被
  撤下；回归问题通过 `npm deprecate` 加一个新的补丁版本处理。
- **验证回滚。** `dsh --profile web --dump-config` 必须显示预期版本的配置行，
  `/contextmanager status` 必须能够再次响应。

## 从 `@local/dsh-context-manager` 迁移

`endless-memory@0.2.0` 是内部 `@local/dsh-context-manager` bundle 更名后的公开延续。

1. 禁用或移除旧的 bundle 行，使两个插件永远不会并行运行。两个活动实例会为同一
   会话重复写入笔记和状态。
2. 按上文所述安装 `endless-memory` 并选中它的 bundle。
3. 重新指定 profile 覆盖配置。bundle 行 id 已从 `dsh-context-manager` 改为
   `endless-memory`，因此按 id 覆盖旧行的 profile patch 必须使用新 id，并重新写全
   完整的 `config`：

   ```yaml
   - id: endless-memory
     config:
       enabled: true
       provider: deepseek-official
       model: deepseek-v4-flash
   ```

4. 保留你的配置值。配置键及其默认值未变。
5. 保留你的数据。笔记目录、归档与状态根目录未变
   （`<workspace>/.sciagent/...` 与 `$DSH_HOME/context-manager/`）。已有的笔记、
   归档与检查点状态仍可读取，写入会话日志的持久消息源类型也未变，因此较早注入的
   帧仍可识别。

斜杠命令名称（`/contextmanager`、`/compact`）同样未变。

## 开发

该包提供纯 ESM JavaScript。没有构建步骤，也没有运行时依赖；包根声明了
`"type": "module"`。

```sh
node scripts/smoke.mjs                  # 离线机制冒烟测试（假会话 + 桩模型）
node scripts/verify-step-boundary.mjs   # 发布边界不变量
node scripts/check-surface.mjs <session.v4.jsonl.zstd>   # 已存储会话的协议检查
node scripts/inspect-render.mjs <session.v4.jsonl.zstd>  # 渲染管线检查
npm pack --dry-run --json               # 检查发布的文件列表
```

这些脚本仅用于开发，不属于发布的 tarball。冒烟测试覆盖笔记解析与操作、目录上限、
归档写入/读取、计划校验、工具对保留、后台维护、计划准备与发布、工具调用未应答时的
延迟，以及检查点/token 基线。`verify-step-boundary.mjs` 固定了发布不变量：
`atSafeBoundary` 恰好在某次工具调用没有结果时为 false，而此时 `publishPlan` 不会
追加任何内容。

## 许可证

MIT。见 [LICENSE](LICENSE)。

## 可选的固定版本模式

在新 DSH 进程启动前设置环境变量，并安装配套的两个 Endless 包。不设置 ENDLESS_PROFILE 时保留原桌面行为。

- ENDLESS_PROFILE 可选 memory（稳定版 Memory 单开）、skill（V12 Skill 单开）、both（V12 联合版）。显式模式优先于 Skill 初始开关。请使用独立配置，并保持所选插件启用。
- ENDLESS_SUITE 可选 math、broken、tcs、prl。前两项共用卡库，PRL 使用专用指令。
- ENDLESS_V12_SKILLS 可指向已获授权的 41 张 V12 完整卡库绝对路径。公开包仅有 34 张，未包含缺少再分发许可的 7 张。完整卡库成绩不能用于宣称精简版成绩。

启用 Memory 后，会话内容可能发送至配置的模型服务。辅助模型的用量和模型元数据记录在 DSH_HOME/context-manager/profile-usage.jsonl。实验应使用独立的 DSH_HOME。清除以上变量并重启即可恢复原模式。
