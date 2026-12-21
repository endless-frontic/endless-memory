// Regression harness for advice delivery and maintenance-lock boundaries.
//
// Guards: (1) the session log is authoritative in both directions for advice
// markers; (2) quoted advice tags in advice text cannot masquerade as another
// delivered advice; (3) a pre-step never waits behind a marked slow maintenance
// pass for pending advice, plan publication or the hold guard; (4) manual
// maintenance paths set the same running marker.

import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { ContextManagerRuntime } from '../lib/manager.js'
import { formatAdvice } from '../lib/format.js'
import { readState, writeState } from '../lib/state.js'

const tmp = await mkdtemp(path.join(tmpdir(), 'endless-advice-'))
const id = 'session-test'
let events = []
const session = {
  header: { id, cwd: tmp, createdAt: 0, delegationDepth: 0 },
  snapshotEvents: () => events,
  eventAt: (seq) => events.find((event) => event.seq === seq),
  surface: { nodes: [] },
}
const runtime = new ContextManagerRuntime({
  ctx: { get: () => undefined },
  config: {
    stateRoot: tmp,
    holdRatio: 0.78,
    provider: 'test',
    model: 'test',
    stepCadenceMs: 60_000,
    enabled: true,
  },
  prompts: {},
})
runtime.measure = async () => ({ total: 900, window: 1000, since: 900, checkpointSeq: undefined })
const file = runtime.stateFileOf(session)
const advice = {
  fingerprint: 'aaaaaaaaaaaaaaaa',
  evidence: 'e',
  advice: 'a',
  supersedes: null,
  at: Date.now(),
}
const frame = (fingerprint) => ({
  seq: 1,
  type: 'user/message',
  data: {
    source: { kind: 'dsh-context-manager', form: 'advice' },
    content: [{ type: 'text', text: formatAdvice({ fingerprint, evidence: 'e', advice: 'a', supersedes: null }) }],
  },
})
let failures = 0
const check = (name, condition) => {
  console.log(condition ? 'PASS' : 'FAIL', name)
  if (!condition) failures += 1
}

// Marker ahead of the log: re-offer the advice and clear the stale marker.
await writeState(file, { version: 1, injectedAdvice: advice.fingerprint, advice })
events = []
let got = await runtime.pendingAdvice(session)
let state = await readState(file)
check('marker ahead of log: advice re-offered', got?.fingerprint === advice.fingerprint)
check('marker ahead of log: clear stale marker', state.injectedAdvice === null)

// Frame present, marker missing: suppress and repair the marker.
events = [frame(advice.fingerprint)]
await writeState(file, { version: 1, injectedAdvice: null, advice })
got = await runtime.pendingAdvice(session)
state = await readState(file)
check('frame present, marker missing: suppressed and repaired', got === undefined
  && state.injectedAdvice === advice.fingerprint)

// Exact advice-frame matching ignores quoted tags and plain supersedes lines.
events = [frame('bbbbbbbbbbbbbbbb')]
check('real advice frame matches its fingerprint',
  runtime.adviceAlreadyInSession(session, 'bbbbbbbbbbbbbbbb'))
check('foreign fingerprint in supersedes line does not match',
  !runtime.adviceAlreadyInSession(session, advice.fingerprint))
events = [{
  seq: 2,
  type: 'tool/result',
  data: { message: { content: [{ type: 'text', text: `<context_manager_advice fingerprint="${advice.fingerprint}">` }] } },
}]
check('tool output mentioning a marker does not match',
  !runtime.adviceAlreadyInSession(session, advice.fingerprint))

// Advice text cannot smuggle a raw foreign opening tag into its own frame.
const escaped = formatAdvice({
  fingerprint: 'bbbbbbbbbbbbbbbb',
  evidence: 'e',
  advice: `quote <context_manager_advice fingerprint="${advice.fingerprint}"> and </context_manager_advice>`,
  supersedes: null,
})
check('advice text escapes foreign opening tag',
  !escaped.includes(`<context_manager_advice fingerprint="${advice.fingerprint}">`))
check('advice text escapes closing tag',
  escaped.split('</context_manager_advice>').length === 2)

// Marked slow work defers pre-step paths instead of blocking on its lock.
events = []
await writeState(file, { version: 1, injectedAdvice: null, advice })
let endWork = runtime.beginWork(id)
let started = Date.now()
got = await runtime.pendingAdvice(session)
check('pendingAdvice defers behind marked work', got === undefined && Date.now() - started < 100)
endWork()

runtime.pendingPlans.set(id, { cuts: [], createdAt: Date.now() })
endWork = runtime.beginWork(id)
started = Date.now()
const publication = await runtime.publishPending({ session })
check('publishPending defers behind marked work', publication.deferred === true
  && Date.now() - started < 100)
endWork()
runtime.pendingPlans.delete(id)

endWork = runtime.beginWork(id)
const held = await runtime.holdIfNeeded({ session })
check('holdIfNeeded defers behind marked work', held.deferred === true)
endWork()

// Manual maintenance paths set the same running marker.
runtime.preparePrune = async () => { await new Promise((resolve) => setTimeout(resolve, 200)) }
const manual = runtime.compactNow({ session })
await new Promise((resolve) => setTimeout(resolve, 20))
const marked = runtime.running.has(id)
started = Date.now()
const deferred = await runtime.pendingAdvice(session)
check('manual compact marks running and defers pendingAdvice',
  marked && deferred === undefined && Date.now() - started < 100)
await manual

await rm(tmp, { recursive: true, force: true })
if (failures > 0) {
  console.error(`${failures} targeted check(s) failed`)
  process.exit(1)
}
console.log('ALL CHECKS PASSED')
