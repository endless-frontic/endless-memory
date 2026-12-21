# 安全政策

[English](SECURITY.md) | 中文

## 支持的版本

| 版本 | 支持 |
|---|---|
| 0.2.x | 是 |
| 0.1.x 及更早的内部构建（`@local/dsh-context-manager`） | 否 |

只有最新发布的 0.2 版本会获得安全修复。修复以新的补丁版本发布；已发布的版本
绝不会被复用。

## 报告漏洞

请私下报告疑似漏洞。不要为安全报告创建公开 issue。

**联系方式：** `yanwang.branden@gmail.com` —— 本项目的安全联系人。请包含包版本、
DSH 运行时版本、复现步骤以及你观察到的影响。

我们会在 5 个工作日内确认，并在 10 个工作日内提供状态更新。请在公开披露之前留出
协调修复的时间。

## 数据处理

Endless Context Manager 读取当前会话中模型可见的历史及其笔记目录，然后把经过截断的
会话内容发送给**配置的模型 provider**，用于三类辅助调用：

- 笔记维护（curator），
- 主张与建议提取（adviser），
- 裁剪计划选择（pruner）。

插件不运行自己的服务器，也不会向任何地方发送遥测、分析或崩溃数据。网络访问仅限于
profile 中已存在的 DSH 模型 provider 配置。**adviser 默认启用**
（`adviserEverySteps: 16`）；curator 与 pruner 在各自配置的阈值处运行。
`adviserEverySteps: 0` 会停止 adviser 调用，`enabled: false` 会为所有会话禁用插件。

写入磁盘的数据，其内容应被视为与会话本身同等敏感：

- `<workspace>/.sciagent/memory/<session-id>/` —— 笔记与 `claims.md`；
- `<workspace>/.sciagent/context-manager/<session-id>.disabled` —— 会话级关闭标记；
- `<workspace>/.sciagent/context-manager/archives/<session-id>/<pass>/` —— 被裁剪的
  原始消息，保留它们以便被裁剪的区间仍可恢复；
- `$DSH_HOME/context-manager/<session-id>/` —— `state.json`（计数器、检查点序列
  与待投递建议）以及 `claims.md`（adviser 主张）。

不会自动删除任何内容。需要清除会话记忆数据的用户应删除该会话的上述路径。

对用户可用的缓解措施：`/contextmanager off`（或 `off` HTTP 动作）暂停单个会话的
自动维护与裁剪；插件行配置中的 `enabled: false` 会为所有会话禁用插件；插件行配置
中的 `provider` / `model` 可以把辅助调用路由到用户自己控制的 provider。

插件不存储凭据，也不会在自身路径上记录原始对话文本。诊断行携带计数、会话 id、
归档执行 id 与错误消息。

## 范围

该 bundle 的 patch 层属于受信任的应用组合。安装 `endless-memory` 即授予它所在 DSH
profile 的宿主插件权限。关于 DSH 本身、其沙箱或模型 provider 的报告属于那些项目。
