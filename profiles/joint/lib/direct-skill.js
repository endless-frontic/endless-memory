import { createHash, randomUUID } from 'node:crypto'
import { readFileSync, realpathSync } from 'node:fs'
import path from 'node:path'
import { approvedFiles } from './approved-skill-files.js'
import { NAME } from './config.js'
import { visibleSkillResults } from './skill-surface.js'

const digest = value => createHash('sha256').update(value).digest('hex')
const normalized = text => text.replaceAll('\r\n', '\n').trim()
let catalog
const inspected = new WeakMap()

function installedCatalog() {
  if (catalog) return catalog
  const root = process.env.ENDLESS_V12_SKILLS || globalThis[Symbol.for('endless.v12.library')]
  if (!root) return []
  const entries = []
  for (const [relative, hashes] of Object.entries(approvedFiles)) {
    const file = path.resolve(root, relative)
    try {
      if (realpathSync(file) !== file) continue
      const raw = readFileSync(file)
      if (!hashes.includes(digest(raw))) continue
      const body = normalized(raw.toString('utf8'))
      entries.push({ name: path.basename(path.dirname(file)), body, sha256: digest(body) })
    } catch (error) {
      if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error
    }
  }
  catalog = entries
  return entries
}

function blocksOf(message) {
  return Array.isArray(message?.content) ? message.content : []
}

function resultText(blocks) {
  return blocks.flatMap(block => block.type === 'tool-result' ? blocksOf(block) : [block])
    .filter(part => part.type === 'text' && typeof part.text === 'string').map(part => part.text).join('\n')
}

// Only evidence actually returned to the solver can introduce a specialist Skill.
// The hashes describe the installed plugin packages; the files supply their bodies.
export function directSkillReads(events) {
  const calls = new Map()
  const reads = []
  for (const event of events) {
    const msg = event?.data?.message
    const blocks = blocksOf(msg)
    if (event?.type === 'assistant/message') {
      for (const block of blocks) {
        if (block.type !== 'tool-call' || !['bash', 'read'].includes(block.name)) continue
        const args = block.arguments ?? block.input
        const text = typeof args === 'string' ? args : JSON.stringify(args)
        const id = block.id ?? block.callId ?? block.toolCallId
        if (id != null && /SKILL\.md|\/benchmark-skills\/|\/opt\/dsh-rsi\/skills\//i.test(text ?? '')) {
          calls.set(id, { seq: event.seq, name: block.name })
        }
      }
      continue
    }
    if (event?.type !== 'tool/result') continue
    const nested = blocks.find(b => b.type === 'tool-result')
    const id = msg?.toolCallId ?? event.data?.toolCallId ?? nested?.toolCallId
    const call = calls.get(id)
    if (!call) continue
    calls.delete(id)
    if (msg?.isError || nested?.isError) continue
    let matches = inspected.get(event)
    if (matches === undefined) {
      const text = normalized(resultText(blocks))
      const unnumbered = call.name === 'read' ? text.replace(/^[ \t]*\d+(?:\t| *[|:] ?)/gm, '') : text
      matches = installedCatalog().filter(s => text.includes(s.body) || unnumbered.includes(s.body))
      inspected.set(event, matches)
    }
    for (const skill of matches) reads.push({ ...skill, call_seq: call.seq, event_seq: event.seq })
  }
  return reads
}

export function isRestoredSkill(event) {
  const source = event?.data?.source
  return event?.type === 'user/message' && source?.kind === NAME && source.form === 'loaded-skill'
}

// Preserve the installed text when a cut removes the last direct read. The shell
// transcript, the task's working files and any other stdout remain prunable.
export function restoreRemovedSkills(session, reads, remaining) {
  if (!reads.length) return
  const bySeq = new Map(remaining.filter(Boolean).map(e => [e.seq, e]))
  const visible = new Set(bySeq.keys())
  const retained = new Set(remaining.filter(isRestoredSkill).map(e => e.data.source.sha256))
  const dedicatedBodies = [...visibleSkillResults([...visible], seq => bySeq.get(seq))]
    .map(seq => normalized(resultText(blocksOf(bySeq.get(seq)?.data?.message))))
  for (const e of remaining) {
    if (e?.type === 'user/message' && e.data?.source?.kind === 'dsh-rsi-skill' &&
        e.data.source.form === 'instructions') dedicatedBodies.push(normalized(resultText(blocksOf(e.data))))
  }
  for (const read of reads) {
    if (visible.has(read.event_seq)) retained.add(read.sha256)
  }
  for (const read of reads.slice().reverse()) {
    if (retained.has(read.sha256) || dedicatedBodies.some(text => text.includes(read.body))) continue
    session.append('user/message', {
      id: randomUUID(), role: 'user', content: [{ type: 'text', text: read.body }],
      source: { kind: NAME, form: 'loaded-skill', name: read.name, sha256: read.sha256,
        readSeq: read.event_seq, callSeq: read.call_seq },
    }, { surfaceOp: 'append', sourceEventSeqs: [read.event_seq] })
    retained.add(read.sha256)
  }
}
