# Reported results — Endless Context Manager

English | [中文](RESULTS.zh.md)

Excerpt of the December 2026 *Endless Frontier* technical report
“Parallel Context Management and On-Demand Skill Routing for Long-Horizon Agents”, for the
context-manager configuration only. All configurations run DeepSeek-V4.1-Flash at maximum reasoning
effort; DSH is the standard harness with native compaction.

| Benchmark | DSH baseline | + Endless Context Manager | Change |
|---|---:|---:|---:|
| BrokenArxiv0926 (share of 159 points) | 49.69% | 55.28% | +5.59 pp |
| ArxivMath 0926 (accuracy) | 45.28% | **54.0%** | +8.72 pp |
| TCSExam construction (mean verifier reward) | 0.8013 | **0.8991** | +0.0978 |
| PRL-Bench (mean rubric score) | 83.40% | 86.49% | +3.09 pp |

Weighting the four benchmarks equally, the report gives a **mean relative gain of 11.6%** over DSH.
The same excerpt reports estimated cost per task rising by **18.7%**; background model usage is not
fully itemized in the logs, so the cost figure can understate the true increase.

Other configurations in the same report are summarized in
[the full results table](https://github.com/endless-frontic/endless-plugins/blob/main/reports/context-manager-and-skill-router.md):
the combined configuration reaches 65.41% on BrokenArxiv0926 and 88.85% on PRL-Bench, while the
skill-only configuration is credited with the standalone BrokenArxiv high score.

## Caveats

- The evaluation used the internal 0.1-line context-manager bundle, not the published public line;
  the public package is not guaranteed to reproduce the same scores.
- These are report numbers from a fixed harness and task-specific judges/verifiers, not an official
  leaderboard.
- Cost is an estimate at DeepSeek peak rates, not a billing statement.

## Reproduce / more

- [Full technical report (PDF)](https://github.com/endless-frontic/endless-plugins/blob/main/technical-report/endless-context-manager-skill-router-2026-12.pdf)
- [Full report excerpt](https://github.com/endless-frontic/endless-plugins/blob/main/reports/context-manager-and-skill-router.md)
- [Benchmark freeze provenance](https://github.com/endless-frontic/endless-plugins/blob/main/reports/standalone-20261211.md)
- [Install and enable in DSH](https://github.com/endless-frontic/endless-plugins/blob/main/reports/installing-in-dsh.md)
