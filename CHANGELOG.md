# Changelog

All notable changes to this package are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project
adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Fixed

- Stale adviser feedback no longer replays: state writers used by the curator,
  pruning preparation and hold accounting now re-read state under the session
  lock instead of writing back a pre-LLM-call snapshot, and a fingerprint
  already present in the session log is treated as delivered even if the state
  marker was overwritten. Adviser advice is also conservative by default:
  silence unless a current, actionable problem is visible, no repetition of
  active advice, and the default cadence is 16 steps.
- The delivery check now matches only an actual injected advice frame's
  fingerprint attribute, ignoring merely similar text in tool output or a newer
  advice's `supersedes:` line, and pending-advice reads and marker repairs run
  under the session lock. The adviser prompt distinguishes delivered from staged
  advice and uses no research-specific terminology. Advice delivery, pending-plan
  publication and the hold guard defer while a marked maintenance pass runs, and
  manual `/compact`, `/contextmanager curate` and `/prune` paths set the same
  running marker. The delivered marker is repaired in both directions against
  the session log, advice text cannot smuggle a raw advice frame tag, pruning
  guidance is task-neutral, and a successful automatic pass clears the stale
  runtime error. `scripts/verify-advice-boundary.mjs` covers these locks and
  marker cases.
- Background curator, adviser and pruner model calls now carry the owning
  session id in `GenerateOptions.sessionId`. Session-routed providers such as
  OpenCode Go require it and otherwise reject background calls with
  `MissingSessionID` (HTTP 400). This makes automatic notes, advice and pruning
  work on the same provider route as the agent's own conversation.
- Background output caps are now unset by default: the curator, adviser and
  pruner omit `maxTokens` unless explicitly configured, so the adapter and
  provider/model determine the supported output limit instead of a plugin
  truncation point.
- The adviser cadence now counts real model steps across turns. DSH's
  per-turn `step` restarts at 1, so the old comparison with a persisted
  `adviserStep` could stop advising after a long turn. Adviser passes are
  counted in process memory and reset after each pass.

## [0.2.4] - 2026-12-18

### Added

- DSH 0.3.0-rc.4 support: the engine range now includes `^0.3.0-rc.4` alongside
  the supported `0.2.x` releases.

### Fixed

- Context pruning now protects DSH 0.3 `system/message` and `developer/message`
  surface nodes. Cuts spanning or covering those nodes are rejected instead of
  attempting to replace host-owned context; the pruner input marks them as
  protected. This avoids failed replacements against the protected system
  prompt node and silent loss of system/developer context.
- The surface fallback for older builds now includes message-like system and
  developer events, so they remain protected without a surface projection.

### Tests

- The smoke suite covers protected system surface nodes, including rejection of
  cuts spanning them.

## [0.2.3] - 2026-12-14

### Added

- Optional frozen profiles selected at process start with `ENDLESS_PROFILE=memory|skill|both` and
  `ENDLESS_SUITE=math|broken|tcs|prl` (both must be set; leave unset for normal desktop behavior).
  `memory` mounts the stable 0.2-line context manager; `both` mounts the V12 joint context manager
  with direct advice delivery disabled. `skill` mounts no context manager.
- `profiles/` in the package carries the selected implementations and the suite-specific PRL
  instruction; `ENDLESS_V12_SKILLS` can point at an authorized complete 41-card library, and
  auxiliary usage for the profiles is recorded under `DSH_HOME/context-manager/profile-usage.jsonl`.
- Documentation for the environment switches and privacy notes in the README/README.zh.

### Notes

- Default behavior with `ENDLESS_PROFILE` unset is unchanged. Only the 34 redistributable cards are
  shipped; the seven restricted cards remain outside the public package and their owner's license
  governs them. Profiles are frozen benchmark configurations, not a claim that the public package
  reproduces the internal full-library results.

## [0.2.2] - 2026-12-14

### Changed

- Display name aligned with the December 2026 technical report: **Endless Context Manager**.
- Added `RESULTS.md`, a per-plugin excerpt of the report's evaluation numbers and caveats. No runtime
  behavior changed.

## [0.2.1] - 2026-12-11

### Changed

- Display name is now **Context Manager** in the plugin metadata and market
  index. The npm package name `endless-memory`, bundle row id, slash commands,
  on-disk state paths, and the durable message source kind are unchanged.

## [0.2.0] - 2026-12-06

First public release. The package was renamed from the internal
`@local/dsh-context-manager`; behavior is the 0.2 line of the internal bundle.

### Added

- **Adviser channel and claims.** A step-cadence adviser pass records one claim
  per pass in `<notes>/claims.md` and can stage one short piece of advice.
  Advice is delivered at the next `agent/pre-step` as a user-role
  `context_manager_advice` frame with a stable fingerprint; a newer fingerprint
  supersedes the older one. Claims and advice are advisory context, never
  workflow gates. New config: `adviserEverySteps`, `adviserMaxOutputTokens`,
  `adviserTranscriptBytes`, `adviserMaxItems`.
- **Step cadence.** `stepCadenceMs` (default 60s) runs threshold checks mid-turn
  so long turns do not wait for `turn/end`; `idleDelayMs` still debounces the
  after-turn pass.
- **Pruning-first thresholds and the hold guard.** `pruneLivingRatio` defaults
  to `0.70`, below native compaction's `0.8`, so pruning takes the threshold
  first. New `holdRatio` (default `0.78`): at `agent/pre-step` the next model
  request is held while a plan is prepared or published, and released after the
  surface shrinks. `state.holdCount` and `state.lastHold` record each hold.
  Any `compaction/*` session event makes the plugin log a warning, because it
  means pruning did not win the threshold.
- **Idempotent publication.** A prepared pass is committed only at
  `agent/pre-step`, only while no tool call is unanswered, and only once: the
  plan is dropped after its single commit, and each cut is re-validated against
  the current surface before any append. All I/O happens before the synchronous
  append sequence, so a failed or deferred pass never leaves half a publication
  in the log.
- **Repair command.** `POST /dsh-context/api/repair` finds a history fragment that
  separates a tool call from its result and replaces the fragment with one user
  message that preserves the text. Dry run by default; `{"apply":true}` commits.
  Raw events stay in the log, so the archive and the original call remain
  recoverable.
- Configuration also exposes `maxNoteBytes` and `maxNoteAbstractBytes`, and the
  `prune-cancel` HTTP action.
- **Public packaging.** npm name `endless-memory`, MIT license, DSH engine range
  `>=0.2.1-rc.5 <0.3`, publishable metadata, and a files whitelist limited to
  runtime files plus this changelog and the license.

### Changed

- The bundle row id and the loader module specifier are `endless-memory`
  (previously `dsh-context-manager`). On-disk state paths, config keys, slash
  commands, and the durable message source kind stay `dsh-context-manager`
  unchanged, so existing notes, archives, state, and logged frames keep working.

## [0.1.0] - internal baseline (unpublished)

Internal baseline (`@local/dsh-context-manager`), never published on npm.

### Added

- Session-scoped Markdown notes under `<workspace>/.sciagent/memory/<session-id>/`
  as the editable authority for facts, decisions, and claims.
- Background ContextManager: a curator pass maintains notes from the current
  model-visible snapshot and the note directory.
- Reversible pruning: the pruner selects contiguous surface spans, replaces each
  with one summary plus `memory://pruning/...` pointers, and archives every
  original under `.sciagent/context-manager/archives/`.
- Bounded note catalog injection at the first step of a session or after a lost
  checkpoint, and a fresh checkpoint after each pruning pass.
- `/compact` (mounted inside each root agent's scope, taking precedence over the
  preset's native compaction command) and `/contextmanager`
  `status | on | off | prune | cancel | curate`.
- Per-session off switch and the diagnostic HTTP surface under
  `/dsh-context/api/`.
- Offline verification scripts (`scripts/smoke.mjs`,
  `scripts/verify-step-boundary.mjs`, `scripts/check-surface.mjs`,
  `scripts/inspect-render.mjs`).

### Known issue

- A publish triggered from an HTTP handler could append a checkpoint between a
  tool call and its result, producing a history that the Messages protocol
  rejects with `tool calls need immediate results`. The 0.2.0 prepare/commit
  split plus the repair command address this.
