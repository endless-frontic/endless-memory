import { fileURLToPath } from 'node:url'
import { directSkillReads, isRestoredSkill } from './direct-skill.js'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { withResidentRouter } from './skill-surface.js'
import { eventAt, eventsOf, surfaceSeqs } from './transcript.js'

const SKILL_CONTENT = /<skill_content\s+name="([^\"]+)">([\s\S]*?)<\/skill_content>/g

function staticSkill() {
  if (process.env.ENDLESS_SUITE !== 'prl') return undefined
  const name = 'prl-bench-researcher'
  const file = fileURLToPath(new URL('../prl.md', import.meta.url))
  const sha256 = '81ba25940cf3bb541a035b21b9c0c9ac90735a5c4ca499bdcd0cb5e63ba57e31'
  if (!name || !/^[a-zA-Z0-9._-]+$/.test(name) || !file || !isAbsolute(file) ||
      !/^[a-f0-9]{64}$/.test(sha256 ?? '')) {
    throw new Error('Incomplete or invalid shared Skill configuration')
  }
  const bytes = readFileSync(file)
  if (createHash('sha256').update(bytes).digest('hex') !== sha256) {
    throw new Error('Shared Skill file hash mismatch')
  }
  const body = bytes.toString('utf8')
  if (!body.trim() || !Buffer.from(body).equals(bytes)) {
    throw new Error('Shared Skill must contain nonempty UTF-8 text')
  }
  return { name, sha256, body }
}

function messageOf(event) {
  return event?.data?.message ?? event?.data ?? {}
}

function valueId(value) {
  return value?.toolCallId ?? value?.tool_call_id ?? value?.callId ?? value?.id
}

function toolCalls(event) {
  const message = messageOf(event)
  const blocks = Array.isArray(message.content) ? message.content : []
  const calls = blocks.filter(block => block?.type === 'tool-call')
  if (event?.type === 'tool/call') {
    calls.push({
      name: message.name ?? message.toolName ?? message.tool_name,
      id: valueId(message),
    })
  }
  return calls.filter(call => call?.name === 'skill').map(call => ({
    id: valueId(call),
    seq: event.seq,
    matched: false,
  }))
}

function toolResultTexts(event) {
  const message = messageOf(event)
  const blocks = Array.isArray(message.content) ? message.content : []
  const nested = blocks.filter(block => block?.type === 'tool-result')
  const contents = nested.length ? nested.flatMap(block => block.content ?? []) : blocks
  return contents.filter(block => block?.type === 'text' && typeof block.text === 'string')
    .map(block => block.text)
}

function resultCallId(event) {
  const message = messageOf(event)
  const nested = (message.content ?? []).find(block => block?.type === 'tool-result')
  return valueId(nested) ?? valueId(message) ?? valueId(event?.data)
}

function resultToolName(event) {
  const message = messageOf(event)
  const nested = (message.content ?? []).find(block => block?.type === 'tool-result')
  return nested?.name ?? nested?.toolName ?? message.name ?? message.toolName ?? event?.data?.name
}

function extractSkills(session) {
  const events = eventsOf(session)
  const surface = new Set(surfaceSeqs(session))
  const pending = []
  const loaded = []

  for (const event of events) {
    pending.push(...toolCalls(event))
    if (event?.type !== 'tool/result') continue

    const id = resultCallId(event)
    let call = id === undefined ? undefined : pending.find(item => item.id === id && !item.matched)
    if (call === undefined && resultToolName(event) === 'skill') {
      call = pending.find(item => !item.matched)
    }
    if (call === undefined && id === undefined) {
      const unmatched = pending.filter(item => !item.matched)
      if (unmatched.length === 1) [call] = unmatched
    }
    if (call === undefined) continue
    call.matched = true

    for (const text of toolResultTexts(event)) {
      for (const match of text.matchAll(SKILL_CONTENT)) {
        const name = match[1]
        const body = match[2].replace(/^\r?\n|\r?\n$/g, '').trim()
        if (!name || !body) continue
        const sha256 = createHash('sha256').update(body).digest('hex')
        if (loaded.some(skill => skill.name === name && skill.sha256 === sha256)) continue
        loaded.push({ name, sha256, body, event_seq: event.seq, call_seq: call.seq,
          event_on_surface: surface.has(event.seq) })
      }
    }
  }

  const configured = staticSkill()
  if (configured) {
    for (const event of events) {
      const source = event?.data?.source
      if (event?.type !== 'user/message' || source?.kind !== 'dsh-rsi-skill' ||
          source.form !== 'instructions' || source.name !== configured.name) continue
      const wrapper = `<shared_skill name="${configured.name}" sha256="${configured.sha256}">\n${configured.body}\n</shared_skill>`
      if (event.data.content?.some(block => block?.type === 'text' && block.text === wrapper)) {
        loaded.push({ ...configured, event_seq: event.seq, call_seq: undefined,
          event_on_surface: surface.has(event.seq) })
        break
      }
    }
    if (!loaded.some(skill => skill.name === configured.name && skill.sha256 === configured.sha256)) {
      loaded.push({ ...configured, event_seq: undefined, call_seq: undefined,
        event_on_surface: false, available: true })
    }
  }

  const restored = new Set([...surface].map(seq => eventAt(session, seq))
    .filter(isRestoredSkill).map(event => event.data.source.sha256))
  for (const skill of new Map(directSkillReads(events).map(skill => [skill.sha256, skill])).values()) {
    if (!loaded.some(item => item.event_seq !== undefined && item.body.includes(skill.body))) {
      const available = loaded.findIndex(item => item.available && item.name === skill.name &&
        item.body.includes(skill.body))
      if (available >= 0) loaded.splice(available, 1)
      loaded.push({ ...skill, origin: 'direct-file-read',
        event_on_surface: surface.has(skill.event_seq), restored_on_surface: restored.has(skill.sha256) })
    }
  }
  return loaded
}

export function sharedSkillRequest(session, prompt) {
  const request = specialistRequest(session, prompt)
  return withResidentRouter(request, surfaceSeqs(session), seq => eventAt(session, seq))
}

function specialistRequest(session, prompt) {
  const skills = extractSkills(session)
  const loaded = skills.filter(skill => skill.event_seq !== undefined)
  const state = loaded.length ? 'loaded' : (skills.length ? 'available' : 'not-loaded')
  const metadata = {
    session: session?.header?.id,
    state,
    skills: skills.map(({ name, sha256, event_seq, call_seq, event_on_surface, available, origin, restored_on_surface }) => ({
      name, sha256, event_seq, call_seq, event_on_surface, ...(origin ? { origin, restored_on_surface } : {}), ...(available ? { available: true } : {}),
    })),
  }

  if (skills.length === 1) {
    const [skill] = skills
    Object.assign(metadata, {
      name: skill.name,
      sha256: skill.sha256,
      ...(skill.event_seq === undefined ? {} : {
        event_seq: skill.event_seq,
        call_seq: skill.call_seq,
        event_on_surface: skill.event_on_surface,
      }),
      ...(skill.available ? { available: true } : {}),
      input: prompt.includes(skill.body) ? 'already-present' : 'added',
    })
  }

  const references = loaded.filter(skill => !prompt.includes(skill.body))
  if (!references.length) return { prompt, sharedSkill: metadata }

  const label = 'Read-only reference: the main solver loaded the following Skill. The main solver chooses the solution and methods. Use this reference only to interpret the recorded work, within your own assigned role.'
  const blocks = references.map(skill =>
    `Skill: ${skill.name} (SHA-256 ${skill.sha256})\n${skill.body}`)
  return {
    prompt: `${prompt}\n\n${label}\n${blocks.join('\n\n')}`,
    sharedSkill: metadata,
  }
}
