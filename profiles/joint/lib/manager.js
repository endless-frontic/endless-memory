/**
 * Per-session orchestration: bootstrap context, background curator passes, and
 * prepared pruning published at the next safe boundary.
 */

import { existsSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { mkdir, readdir, rm, writeFile, appendFile } from 'node:fs/promises'
import path from 'node:path'
import { readNotes, renderCatalog } from './notes.js'
import { adviceFingerprint, formatResidentIndex, isCheckpointEvent, isResidentIndexEvent, residentIndexMessage, residentIndexText } from './format.js'
import { measureSurface, eventsOf, eventAt, atSafeBoundary, surfaceSeqs, openToolCalls, stepIsOpen } from './transcript.js'
import { readState, writeState } from './state.js'
import { planPrune, publishPlan } from './pruning.js'
import { runCurator } from './curator.js'
import { runAdviser } from './adviser.js'
import { disabledMarker, notesDir as notesDirOf, stateFile } from './paths.js'

function sessionIdOf(session) {
  return session?.header?.id
}

function isRootSession(session) {
  const header = session?.header
  if (header === undefined) return false
  if (header.parentSession !== undefined && header.parentSession !== null) return false
  if (header.origin === 'subagent') return false
  return (header.delegationDepth ?? 0) === 0
}

export class ContextManagerRuntime {
  constructor({ ctx, config, prompts }) {
    this.ctx = ctx
    this.config = config
    this.prompts = prompts
    this.timers = new Map()
    this.pendingPlans = new Map()
    this.running = new Set()
    // Adviser calls run outside `running` so a pre-step can publish a plan
    // while the model is thinking. This set still prevents a second cadence
    // pass from starting the same adviser concurrently.
    this.adviserRunning = new Set()
    this.locks = new Map()
    this.lastStepCheck = new Map()
    this.catalogRevision = new WeakMap()
    this.visibleCatalogRevision = new WeakMap()
    this.lifecycle = new AbortController()
    this.lastError = undefined
    this.lastActivity = undefined
  }

  log(level, message) {
    this.ctx.logger?.[level]?.(`[dsh-context-manager] ${message}`)
  }

  dispose() {
    for (const timer of this.timers.values()) clearTimeout(timer)
    this.timers.clear()
    this.pendingPlans.clear()
    this.adviserRunning.clear()
    this.lifecycle.abort(new Error('dsh-context-manager disposed'))
  }

  cwdOf(session) {
    const headerCwd = session?.header?.cwd
    if (typeof headerCwd === 'string' && headerCwd !== '') return headerCwd
    const fallback = this.ctx.get?.('workingDirectory')?.defaultDirectory
    return typeof fallback === 'string' && fallback !== '' ? fallback : process.cwd()
  }

  notesDirOf(session) {
    return notesDirOf(this.cwdOf(session), sessionIdOf(session))
  }

  stateFileOf(session) {
    return stateFile(this.config.stateRoot, sessionIdOf(session))
  }

  disabled(session) {
    return existsSync(disabledMarker(this.cwdOf(session), sessionIdOf(session)))
  }

  /** Turn automatic maintenance on or off for one session (marker file). */
  async setEnabled(session, enabled) {
    const marker = disabledMarker(this.cwdOf(session), sessionIdOf(session))
    if (enabled) {
      await rm(marker, { force: true })
    } else {
      await mkdir(path.dirname(marker), { recursive: true })
      await writeFile(marker, 'disabled\n', 'utf8')
    }
    return { enabled: !existsSync(marker), marker }
  }

  route() {
    if (this.config.provider !== undefined) {
      return {
        provider: this.config.provider,
        model: this.config.model,
        ...this.config.reasoningEffort === undefined ? {} : { reasoningEffort: this.config.reasoningEffort },
      }
    }
    const selection = this.ctx.get?.('agentDefaultModel')?.currentSelection?.()
    if (typeof selection?.provider !== 'string' || typeof selection?.model !== 'string') return undefined
    return {
      provider: selection.provider,
      model: selection.model,
      ...this.config.reasoningEffort === undefined ? {} : { reasoningEffort: this.config.reasoningEffort },
    }
  }

  meter() {
    return this.ctx.get?.('tokenMeter')
  }

  async withLock(sessionId, operation) {
    const previous = this.locks.get(sessionId) ?? Promise.resolve()
    const next = previous.then(operation, operation)
    this.locks.set(sessionId, next.catch(() => {}))
    return next
  }

  residentIndexEvent(session) {
    for (const seq of surfaceSeqs(session)) {
      const event = eventAt(session, seq)
      if (isResidentIndexEvent(event)) return event
    }
  }

  async renderResidentIndex(session) {
    const dir = this.notesDirOf(session)
    const notes = await readNotes(dir, {
      maxNotes: this.config.maxNotesForCurator,
      maxAbstractBytes: this.config.maxNoteAbstractBytes,
    })
    if (notes.entries.length === 0 && notes.complete && notes.unreadable.length === 0) {
      return formatResidentIndex({ catalog: null })
    }
    const catalog = renderCatalog(notes.entries, {
      maxBytes: this.config.maxCatalogBytes,
      root: dir,
      complete: notes.complete && notes.unreadable.length === 0,
    })
    return formatResidentIndex({ catalog })
  }

  async bootstrapResidentIndex(session) {
    if (!atSafeBoundary(session)) return
    const revision = this.catalogRevision.get(session) ?? 0
    const resident = this.residentIndexEvent(session)
    if (resident && this.visibleCatalogRevision.get(session) === revision) return
    const text = await this.renderResidentIndex(session)
    if (!atSafeBoundary(session) || this.residentIndexEvent(session)?.seq !== resident?.seq) return
    if (!resident) {
      this.visibleCatalogRevision.set(session, revision)
      return residentIndexMessage(text)
    }
    if (text !== residentIndexText(resident)) {
      session.append('user/message', residentIndexMessage(text), {
        surfaceOp: { op: 'replace', startSeq: resident.seq, endSeq: resident.seq },
        sourceEventSeqs: [resident.seq],
      })
    }
    this.visibleCatalogRevision.set(session, revision)
  }

  /** Baseline checkpoint seq: persisted state when still visible, else the latest marker. */
  checkpointSeqOf(session, state) {
    const visible = new Set(surfaceSeqs(session))
    if (typeof state.checkpointSeq === 'number' && visible.has(state.checkpointSeq)) return state.checkpointSeq
    let latest
    for (const event of eventsOf(session)) {
      if (isCheckpointEvent(event)) latest = event.seq
    }
    if (latest !== undefined && visible.has(latest)) return latest
    return undefined
  }

  async measure(session, state) {
    const checkpointSeq = this.checkpointSeqOf(session, state)
    const { total, living, since, window } = measureSurface(session, this.meter(), checkpointSeq)
    const usable = window ?? this.config.contextWindowFallback
    return { total, living, since, window: usable, checkpointSeq }
  }

  dueForCurator(metrics, state = {}) {
    // Curator cadence is measured from the last curator's living surface
    // total. A pruning checkpoint resets `metrics.since` to zero, but it must
    // not erase tokens accumulated since the previous curator pass.
    const baseline = Number.isFinite(state.lastCuratorTokens)
      ? state.lastCuratorTokens
      : 0
    return (metrics.living ?? metrics.total) - baseline >= metrics.window * this.config.maintenanceRatio
  }

  dueForPrune(metrics) {
    return metrics.since >= metrics.window * this.config.pruneNewRatio
      || (metrics.living ?? metrics.total) >= metrics.window * this.config.pruneLivingRatio
  }

  /** Schedule one background pass for a session after a turn ends. */
  schedule(sessionId, reason, delayMs = this.config.idleDelayMs) {
    if (!this.config.enabled) return
    if (this.timers.has(sessionId)) return
    const timer = setTimeout(() => {
      this.timers.delete(sessionId)
      void this.afterTurn(sessionId, reason)
    }, Math.max(0, delayMs))
    timer.unref?.()
    this.timers.set(sessionId, timer)
  }

  /** Background: run the curator and/or prepare a pruning plan. */
  async afterTurn(sessionId, reason) {
    const agent = this.ctx.get?.('agents')?.get?.(sessionId)
    if (agent === undefined) return
    if (!isRootSession(agent.session) || this.disabled(agent.session)) return
    if (this.running.has(sessionId)) return
    this.running.add(sessionId)
    try {
      await this.withLock(sessionId, async () => {
        const session = agent.session
        const file = this.stateFileOf(session)
        const state = await readState(file)
        const metrics = await this.measure(session, state)
        const route = this.route()
        if (route === undefined) {
          this.lastError = 'no auxiliary model route'
          return
        }
        this.lastActivity = { sessionId, reason, at: Date.now(), ...metrics }
        if (this.dueForCurator(metrics, state)) {
          await this.curate(session, route, state, file)
        }
        if (this.dueForPrune(metrics) && !this.pendingPlans.has(sessionId)) {
          await this.preparePrune(session, route, state, file)
        }
      })
    } catch (error) {
      if (this.lifecycle.signal.aborted) return
      this.lastError = error?.message ?? String(error)
      this.log('warn', `after-turn pass failed: ${this.lastError}`)
    } finally {
      this.running.delete(sessionId)
    }
  }

  /**
   * Mid-turn cadence: a long turn keeps adding steps, so prepare the next
   * pruning pass as soon as the new-token threshold is crossed instead of
   * waiting for `turn/end`. Publishing still happens at a later
   * `agent/pre-step`; this only reads state and prepares an in-memory plan.
   *
   * Curator work stays on `turn/end` so notes are not rewritten mid-turn.
   */
  async stepCadence(sessionId, step = 0, turn = 0) {
    if (!this.config.enabled || this.config.stepCadenceMs === 0) return
    const now = Date.now()
    const last = this.lastStepCheck.get(sessionId) ?? 0
    if (now - last < this.config.stepCadenceMs) return
    this.lastStepCheck.set(sessionId, now)
    if (this.running.has(sessionId) || this.adviserRunning.has(sessionId) || this.pendingPlans.has(sessionId)) return
    const agent = this.ctx.get?.('agents')?.get?.(sessionId)
    if (agent === undefined) return
    const session = agent.session
    if (!isRootSession(session) || this.disabled(session)) return
    this.running.add(sessionId)
    try {
      let adviserWork
      await this.withLock(sessionId, async () => {
        const file = this.stateFileOf(session)
        const state = await readState(file)
        const metrics = await this.measure(session, state)
        const wantCurator = this.dueForCurator(metrics, state)
        const wantPrune = this.dueForPrune(metrics)
        const wantAdviser = this.dueForAdviser(state, step, turn)
        if (!wantCurator && !wantPrune && !wantAdviser) return
        const route = this.route()
        if (route === undefined) return
        this.lastActivity = { sessionId, reason: 'step-cadence', step, turn, at: Date.now(), ...metrics }
        const operations = []
        if (wantCurator) operations.push(['curator', () => this.curate(session, route, state, file)])
        if (wantPrune && !this.pendingPlans.has(sessionId)) {
          operations.push(['pruner', () => this.preparePrune(session, route, state, file)])
        }
        if (wantAdviser) {
          // The adviser performs a long auxiliary model request. Keep only
          // curator/pruner state transitions under the session lock so a
          // foreground boundary can publish an already-prepared plan while
          // advice is being generated.
          adviserWork = { route, file, step, turn }
          this.adviserRunning.add(sessionId)
        }
        for (const [role, run] of operations) {
          if (this.lifecycle.signal.aborted) return
          try {
            await run()
          } catch (error) {
            if (this.lifecycle.signal.aborted) return
            this.lastError = `${role}: ${error?.message ?? String(error)}`
            this.log('warn', `step-cadence pass failed: ${this.lastError}`)
          }
        }
      })
      if (adviserWork !== undefined && !this.lifecycle.signal.aborted) {
        this.running.delete(sessionId)
        try {
          const latest = await readState(adviserWork.file)
          await this.advise(session, adviserWork.route, latest, adviserWork.file, adviserWork.step, adviserWork.turn)
        } catch (error) {
          if (!this.lifecycle.signal.aborted) {
            this.lastError = `adviser: ${error?.message ?? String(error)}`
            this.log('warn', `step-cadence pass failed: ${this.lastError}`)
          }
        } finally {
          this.adviserRunning.delete(sessionId)
        }
      }
    } catch (error) {
      if (this.lifecycle.signal.aborted) return
      this.lastError = error?.message ?? String(error)
      this.log('warn', `step-cadence pass failed: ${this.lastError}`)
    } finally {
      this.running.delete(sessionId)
      this.adviserRunning.delete(sessionId)
    }
  }

  dueForAdviser(state, step, turn = 0) {
    if (this.config.adviserEverySteps === 0) return false
    if (!Number.isFinite(step) || step <= 0) return false
    // `step` is turn-local in the DSH agent loop, so the stored baseline must
    // be scoped to the turn; otherwise a new turn (or a continuation run)
    // starts below the old baseline and the adviser never fires again.
    const sameTurn = state.adviserTurn === turn
    const baseline = sameTurn ? (state.adviserStep ?? 0) : 0
    return step - baseline >= this.config.adviserEverySteps
  }

  /**
   * Hard guard: block the next model request while the surface is already at
   * `holdRatio` of the window. Prefers an already-prepared plan; otherwise it
   * prepares and publishes one inside the hold, so native compaction (0.8 by
   * default in compaction-basic) never gets the first move.
   */
  async holdIfNeeded(agent) {
    const session = agent?.session
    if (session === undefined || !isRootSession(session) || this.disabled(session)) {
      return { held: false }
    }
    const sessionId = sessionIdOf(session)
    const file = this.stateFileOf(session)
    const before = await this.measure(session, await readState(file))
    const limit = before.window * this.config.holdRatio
    if (before.total < limit) return { held: false, total: before.total, limit }
    this.log('warn', `hold: ${before.total} tokens >= ${Math.round(limit)} (${this.config.holdRatio} of window)`)
    const route = this.route()
    if (route === undefined) {
      this.lastError = 'hold: no auxiliary model route'
      return { held: false, error: this.lastError }
    }
    const started = Date.now()
    this.running.add(sessionId)
    try {
      await this.withLock(sessionId, async () => {
        const state = await readState(file)
        const metrics = await this.measure(session, state)
        if (metrics.total < limit) return
        if (!this.pendingPlans.has(sessionId)) {
          await this.preparePrune(session, route, state, file)
        }
      })
    } catch (error) {
      this.lastError = `hold prepare failed: ${error?.message ?? String(error)}`
      this.log('warn', this.lastError)
      return { held: false, error: this.lastError }
    } finally {
      this.running.delete(sessionId)
    }
    let published
    try {
      published = await this.publishPending(agent, { allowRunning: true })
    } catch (error) {
      this.lastError = `hold publish failed: ${error?.message ?? String(error)}`
      this.log('warn', this.lastError)
      return { held: false, error: this.lastError }
    }
    const after = await this.measure(session, await readState(file))
    const result = {
      held: true,
      before: before.total,
      after: after.total,
      limit,
      ms: Date.now() - started,
      published: published?.published === true,
    }
    if (after.total >= limit) {
      this.lastError = `hold: pruning insufficient (${after.total} >= ${Math.round(limit)})`
      this.log('error', this.lastError)
    } else {
      this.log('info', `hold released: ${before.total} -> ${after.total} tokens in ${result.ms}ms`)
    }
    try {
      await this.withLock(sessionIdOf(session), async () => {
        const state = await readState(file)
        state.holdCount = (state.holdCount ?? 0) + 1
        state.lastHold = { before: result.before, after: result.after, limit, ms: result.ms, at: Date.now() }
        await writeState(file, state)
      })
    } catch {
      /* state bookkeeping must never break the hold path */
    }
    return result
  }

  /** Run one adviser pass: record the claim, and stage advice for the next boundary. */
  async advise(session, route, state, file, step, turn = 0) {
    const observedSurface = surfaceSeqs(session)
    const currentAdvice = state.advice?.advice
    let result
    let failure
    try {
      result = await runAdviser({
        ctx: this.ctx,
        config: this.config,
        session,
        notesDir: this.notesDirOf(session),
        route,
        prompts: { adviser: this.prompts.adviser },
        signal: this.lifecycle.signal,
        currentAdvice,
      })
    } catch (error) {
      failure = error?.message ?? String(error)
    }
    await this.withLock(sessionIdOf(session), async () => {
      if (failure === undefined) {
        const currentSurface = surfaceSeqs(session)
        const priorContextSurvives = observedSurface.every((seq, index) => currentSurface[index] === seq)
        if (!priorContextSurvives) {
          this.log('info', 'discarded adviser result after the visible surface changed')
          return
        }
      }
      const fresh = await readState(file)
      fresh.lastAdviserAt = Date.now()
      fresh.adviserStep = step
      fresh.adviserTurn = turn
      if (failure !== undefined) {
        fresh.lastError = `adviser: ${failure}`
        await writeState(file, fresh)
        return
      }
      fresh.lastError = null
      if (result.claim !== '') {
        const claimsFile = path.join(path.dirname(file), 'claims.md')
        await mkdir(path.dirname(claimsFile), { recursive: true })
        const stamp = new Date().toISOString()
        await appendFile(claimsFile, `- ${stamp} ${result.claim}\n`, 'utf8')
      }
      if (result.advice === null) {
        fresh.advice = null
      } else {
        const fingerprint = createHash('sha256').update(`${result.advice}\n${result.evidence}`).digest('hex').slice(0, 16)
        if (fresh.advice?.fingerprint !== fingerprint) {
          fresh.advice = {
            fingerprint,
            advice: result.advice,
            evidence: result.evidence,
            supersedes: fresh.advice?.fingerprint ?? null,
            at: Date.now(),
          }
        }
      }
      await writeState(file, fresh)
    })
  }

  /** Advice staged for injection and still absent from the committed log. */
  async pendingAdvice(session) {
    const { advice } = await readState(this.stateFileOf(session))
    if (advice == null) return undefined
    // If a later adviser iteration revisits an earlier suggestion, allow it
    // to supersede the most recent one.
    const events = eventsOf(session)
    for (let index = events.length - 1; index >= 0; index--) {
      const delivered = adviceFingerprint(events[index])
      if (delivered !== undefined) return delivered === advice.fingerprint ? undefined : advice
    }
    return advice
  }

  async curate(session, route, state, file, signal = this.lifecycle.signal) {
    const result = await runCurator({
      ctx: this.ctx,
      meter: this.meter(),
      config: this.config,
      session,
      notesDir: this.notesDirOf(session),
      route,
      prompts: { curator: this.prompts.curator },
      signal,
    })
    if (result.applied.length) {
      this.catalogRevision.set(session, (this.catalogRevision.get(session) ?? 0) + 1)
    }
    state.lastCuratorAt = Date.now()
    state.lastCuratorTokens = result.inputLivingTokens
    state.lastError = result.rejected.length > 0
      ? `rejected note operations: ${result.rejected.map(item => item.error).join('; ')}`
      : null
    // The caller passes a snapshot read before the curator LLM call; re-read so
    // this write does not erase advice/adviserStep written meanwhile.
    const fresh = await readState(file)
    fresh.lastCuratorAt = state.lastCuratorAt
    fresh.lastCuratorTokens = state.lastCuratorTokens
    fresh.lastError = state.lastError
    await writeState(file, fresh)
    if (this.config.verbose || result.applied.length > 0) {
      this.log('info', `curator applied ${result.applied.length} note operation(s)`)
    }
  }

  async preparePrune(session, route, state, file, signal = this.lifecycle.signal) {
    let diagnostics
    const plan = await planPrune({
      ctx: this.ctx,
      config: this.config,
      session,
      notesDir: this.notesDirOf(session),
      route,
      prompts: { pruner: this.prompts.pruner },
      signal,
      onDiagnostics: (value) => { diagnostics = value },
    })
    if (diagnostics !== undefined) {
      this.lastActivity = { ...this.lastActivity, pruner: diagnostics }
      this.log('info', `pruner: ${diagnostics.rawCuts} raw cut(s) -> ${diagnostics.cuts} usable of ${diagnostics.itemCount} item(s)`)
    }
    if (plan === undefined) {
      // Re-read: the caller's state snapshot predates the pruner LLM call and
      // writing it back would erase advice/adviserStep written meanwhile.
      const fresh = await readState(file)
      fresh.lastError = null
      await writeState(file, fresh)
      return
    }
    this.pendingPlans.set(sessionIdOf(session), plan)
    this.log('info', `prepared a pruning plan with ${plan.cuts.length} cut(s)`)
  }

  /** Publish one pending plan at the next safe boundary. */
  async publishPending(agent, { allowRunning = false } = {}) {
    const session = agent.session
    if (!isRootSession(session)) return { published: false }
    const sessionId = sessionIdOf(session)
    const plan = this.pendingPlans.get(sessionId)
    if (plan === undefined) return { published: false }
    // Normal pre-steps must never wait behind an auxiliary adviser or curator
    // request. The hard hold path opts in because it owns the running slot and
    // must publish before allowing the foreground request to continue.
    if (!allowRunning && this.running.has(sessionId)) {
      return { published: false, deferred: true, maintenance: true }
    }
    if (Date.now() - plan.createdAt > 10 * 60_000) {
      this.pendingPlans.delete(sessionId)
      this.log('info', 'dropped a pruning plan older than 10 minutes')
      return { published: false, expired: true }
    }
    // A publish appends user messages; while a tool call has no result yet they
    // would land between its call and result. Keep the plan for the next step.
    if (!atSafeBoundary(session)) return { published: false, deferred: true }

    return this.withLock(sessionId, async () => {
      const file = this.stateFileOf(session)
      const state = await readState(file)
      const before = await this.measure(session, state)
      let result
      try {
        result = await publishPlan({
          session,
          plan,
          cwd: this.cwdOf(session),
          state,
          meter: this.meter(),
        })
      } catch (error) {
        // A plan that no longer matches the surface can never publish; drop it
        // so the next cadence check prepares a fresh one.
        this.pendingPlans.delete(sessionId)
        state.lastError = `pruning publish failed: ${error?.message ?? String(error)}`
        await writeState(file, state)
        throw error
      }
      if (result.deferred === true) {
        await writeState(file, state)
        this.log('info', 'pruning publish deferred: a tool call is still unanswered')
        return { published: false, deferred: true }
      }
      this.pendingPlans.delete(sessionId)
      if (result.skipped !== true) {
        try {
          const resident = this.residentIndexEvent(session)
          if (resident !== undefined) {
            const text = await this.renderResidentIndex(session)
            if (text !== residentIndexText(resident) && atSafeBoundary(session)
              && this.residentIndexEvent(session)?.seq === resident.seq) {
              session.append('user/message', residentIndexMessage(text), {
                surfaceOp: { op: 'replace', startSeq: resident.seq, endSeq: resident.seq },
                sourceEventSeqs: [resident.seq],
              })
            }
          }
        } catch (error) {
          this.log('warn', `resident index refresh failed: ${error?.message ?? String(error)}`)
        }
        // Keep the curator baseline in the new surface coordinate system. A
        // pruning checkpoint can shrink the visible total, and simply keeping
        // the old absolute baseline would postpone curator work indefinitely.
        const after = await this.measure(session, state)
        state.lastCuratorTokens = (state.lastCuratorTokens ?? 0)
          + (after.living ?? after.total) - (before.living ?? before.total)
      }
      await writeState(file, state)
      this.lastActivity = { sessionId, pruned: result.replacements, at: Date.now() }
      this.log('info', `published pruning pass ${result.passId}: ${result.replacements} replacement(s)`)
      return { published: true, ...result }
    })
  }

  /** Discard a prepared pass without touching history (codex-lh cancel). */
  cancelPending(sessionId) {
    return this.pendingPlans.delete(sessionId)
  }

  /**
   * Manual `/compact`: take over a prepared pass, or prepare one now.
   *
   * Mirrors codex-lh's manual compaction: the manual request consumes the
   * automatic snapshot when one is already waiting, never recomputes it, and
   * the replacement itself is still applied at the next safe boundary. A
   * failure leaves the conversation untouched.
   *
   * @param agent live root agent.
   * @param signal cancelling signal owned by the command invocation.
   * @returns counts plus whether a plan was taken over or newly prepared.
   */
  async compactNow(agent, signal) {
    const session = agent.session
    if (!isRootSession(session)) return { error: 'the context manager only runs in a root session' }
    const sessionId = sessionIdOf(session)
    const planSummary = plan => ({
      cuts: plan.cuts.length,
      items: plan.cuts.reduce((total, cut) => total + cut.seqs.length, 0),
    })

    const existing = this.pendingPlans.get(sessionId)
    if (existing !== undefined) return { takeover: true, ...planSummary(existing) }

    const route = this.route()
    if (route === undefined) return { error: 'no auxiliary model route is configured' }

    return this.withLock(sessionId, async () => {
      const raced = this.pendingPlans.get(sessionId)
      if (raced !== undefined) return { takeover: true, ...planSummary(raced) }
      const file = this.stateFileOf(session)
      const state = await readState(file)
      await this.preparePrune(session, route, state, file, signal)
      const prepared = this.pendingPlans.get(sessionId)
      if (prepared === undefined) return { prepared: false }
      return { prepared: true, ...planSummary(prepared) }
    })
  }

  /** Manual `/contextmanager curate`: run one maintenance pass now. */
  async curateNow(agent, signal = this.lifecycle.signal) {
    const session = agent.session
    if (!isRootSession(session)) return { error: 'the context manager only runs in a root session' }
    const route = this.route()
    if (route === undefined) return { error: 'no auxiliary model route is configured' }
    return this.withLock(sessionIdOf(session), async () => {
      const file = this.stateFileOf(session)
      const state = await readState(file)
      await this.curate(session, route, state, file, signal)
      const notes = await readNotes(this.notesDirOf(session), {
        maxNotes: 200,
        maxAbstractBytes: this.config.maxNoteAbstractBytes,
      }).catch(() => ({ entries: [] }))
      return { notes: notes.entries.length }
    })
  }

  /** Human-facing status for the `/contextmanager status` command. */
  async describe(agent) {
    const session = agent.session
    const file = this.stateFileOf(session)
    const state = await readState(file)
    const metrics = await this.measure(session, state)
    const dir = this.notesDirOf(session)
    const notes = await readNotes(dir, { maxNotes: 200, maxAbstractBytes: this.config.maxNoteAbstractBytes })
      .catch(() => ({ entries: [] }))
    const plan = this.pendingPlans.get(sessionIdOf(session))
    return {
      enabled: !this.disabled(session),
      notes: notes.entries.length,
      surface: surfaceSeqs(session).length,
      total: metrics.total,
      since: metrics.since,
      window: metrics.window,
      checkpointSeq: metrics.checkpointSeq,
      pending: plan === undefined ? undefined : { cuts: plan.cuts.length, items: plan.cuts.reduce((n, cut) => n + cut.seqs.length, 0) },
      lastPruneAt: state.lastPruneAt,
      lastCuratorAt: state.lastCuratorAt,
      lastError: state.lastError,
      notesDir: dir,
    }
  }

  /** Protocol-boundary diagnostics for the HTTP probe route. */
  async probe(sessionId) {
    const agent = this.ctx.get?.('agents')?.get?.(sessionId)
    if (agent === undefined) throw new Error(`no live session ${sessionId}`)
    const session = agent.session
    const events = eventsOf(session)
    const types = {}
    for (const event of events) types[event.type] = (types[event.type] ?? 0) + 1
    return {
      sessionId,
      agentStatus: agent.status,
      eventsLength: events.length,
      accessor: typeof session.snapshotEvents === 'function'
        ? 'snapshotEvents'
        : Array.isArray(session.events) ? 'events' : 'none',
      lastEvents: events.slice(-12).map(event => `${event.seq}:${event.type}`),
      types,
      stepIsOpen: stepIsOpen(session),
      openToolCalls: openToolCalls(session),
      safeBoundary: atSafeBoundary(session),
      surfaceNodes: surfaceSeqs(session).length,
      pendingPlan: this.pendingPlans.has(sessionId),
    }
  }

  /** Status snapshot for the HTTP route. */
  async status() {    const agents = this.ctx.get?.('agents')?.list?.() ?? []
    const rows = []
    for (const agent of agents) {
      const session = agent.session
      if (!isRootSession(session)) continue
      const file = this.stateFileOf(session)
      const state = await readState(file)
      const metrics = await this.measure(session, state)
      const dir = this.notesDirOf(session)
      const notes = await readNotes(dir, { maxNotes: 200, maxAbstractBytes: this.config.maxNoteAbstractBytes }).catch(() => ({ entries: [] }))
      rows.push({
        sessionId: sessionIdOf(session),
        status: agent.status,
        cwd: this.cwdOf(session),
        notesDir: dir,
        notes: notes.entries.length,
        surfaceNodes: surfaceSeqs(session).length,
        totalTokens: metrics.total,
        sinceCheckpoint: metrics.since,
        window: metrics.window,
        checkpointSeq: metrics.checkpointSeq,
        pendingPrune: this.pendingPlans.has(sessionIdOf(session)),
        disabled: this.disabled(session),
        lastCuratorAt: state.lastCuratorAt,
        lastPruneAt: state.lastPruneAt,
        lastError: state.lastError,
      })
    }
    return {
      enabled: this.config.enabled,
      stateRoot: this.config.stateRoot,
      pendingPlans: this.pendingPlans.size,
      lastError: this.lastError,
      lastActivity: this.lastActivity,
      sessions: rows,
    }
  }

  /** Force one background pass now (curator and/or plan). */
  async runNow(sessionId, { curate = true, prune = false } = {}) {
    const agent = this.ctx.get?.('agents')?.get?.(sessionId)
    if (agent === undefined) throw new Error(`no live session ${sessionId}`)
    const session = agent.session
    return this.withLock(sessionId, async () => {
      const file = this.stateFileOf(session)
      const state = await readState(file)
      const route = this.route()
      if (route === undefined) throw new Error('no auxiliary model route')
      const out = {}
      if (curate) {
        await this.curate(session, route, state, file)
        out.curator = 'ran'
      }
      if (prune) {
        await this.preparePrune(session, route, state, file)
        out.prune = this.pendingPlans.has(sessionId) ? 'prepared' : 'nothing-to-cut'
      }
      return out
    })
  }

  /** Dry plan: build a plan but never publish it; reports what would be cut. */
  async dryRun(sessionId) {
    const agent = this.ctx.get?.('agents')?.get?.(sessionId)
    if (agent === undefined) throw new Error(`no live session ${sessionId}`)
    const session = agent.session
    const route = this.route()
    if (route === undefined) throw new Error('no auxiliary model route')
    let diagnostics
    const plan = await planPrune({
      ctx: this.ctx,
      config: this.config,
      session,
      notesDir: this.notesDirOf(session),
      route,
      prompts: { pruner: this.prompts.pruner },
      signal: this.lifecycle.signal,
      onDiagnostics: (value) => { diagnostics = value },
    })
    if (plan === undefined) return { cuts: [], items: 0, diagnostics }
    return {
      itemCount: plan.itemCount,
      tailStart: plan.tailStart,
      diagnostics,
      cuts: plan.cuts.map(cut => ({
        from: cut.from,
        through: cut.through,
        items: cut.seqs.length,
        originalChars: cut.originalChars,
        summaryChars: cut.summaryChars,
        summary: cut.summary,
      })),
    }
  }
}

/** List note file names for diagnostics. */
export async function listNoteFiles(dir) {
  try {
    return (await readdir(dir)).filter(name => name.endsWith('.md')).sort()
  } catch {
    return []
  }
}
