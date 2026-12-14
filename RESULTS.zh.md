# 报告中的结果 — Endless Context Manager

[English](RESULTS.md) | 中文

2026 年 12 月 *Endless Frontier* 技术报告
“Parallel Context Management and On-Demand Skill Routing for Long-Horizon Agents”的摘录，
仅涵盖 context-manager 这一配置。所有配置均以最大推理力度运行 DeepSeek-V4.1-Flash；
DSH 是采用原生压缩的标准 harness。

| 基准 | DSH 基线 | + Endless Context Manager | 变化 |
|---|---:|---:|---:|
| BrokenArxiv0926（159 分中的占比） | 49.69% | 55.28% | +5.59 pp |
| ArxivMath 0926（准确率） | 45.28% | **54.0%** | +8.72 pp |
| TCSExam construction（验证器平均奖励） | 0.8013 | **0.8991** | +0.0978 |
| PRL-Bench（评分标准平均分） | 83.40% | 86.49% | +3.09 pp |

将四个基准等权加权，报告给出相对 DSH 的**平均相对提升 11.6%**。同一摘录还报告
估计的每个任务成本上升 **18.7%**；后台模型用量在日志中没有被完整逐项列出，因此
该成本数字可能低估真实增幅。

同一报告中的其他配置汇总于
[完整结果表](https://github.com/endless-frontic/endless-plugins/blob/main/reports/context-manager-and-skill-router.md)：
组合配置在 BrokenArxiv0926 上达到 65.41%，在 PRL-Bench 上达到 88.85%，而 BrokenArxiv
的单项最高分归功于仅使用 skill 的配置。

## 注意事项

- 该评估使用的是内部 0.1 系列 context-manager bundle，而非已发布的公开系列；
  公开包不保证能复现相同的分数。
- 这些是固定 harness 与任务特定评测器/验证器给出的报告数字，不是官方排行榜。
- 成本是按 DeepSeek 峰值费率估算的估计值，不是账单。

## 复现 / 更多

- [完整技术报告（PDF）](https://github.com/endless-frontic/endless-plugins/blob/main/technical-report/endless-context-manager-skill-router-2026-12.pdf)
- [完整报告摘录](https://github.com/endless-frontic/endless-plugins/blob/main/reports/context-manager-and-skill-router.md)
- [基准冻结溯源](https://github.com/endless-frontic/endless-plugins/blob/main/reports/standalone-20261211.md)
- [在 DSH 中安装与启用](https://github.com/endless-frontic/endless-plugins/blob/main/reports/installing-in-dsh.md)
