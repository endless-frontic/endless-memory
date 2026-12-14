import { createHash } from 'node:crypto'

function instructionSource(event) {
  const source = event?.data?.source
  return event?.type === 'user/message' && source?.kind === 'dsh-rsi-skill'
    && source.form === 'instructions' ? source : undefined
}

export function isSkillInstruction(event) {
  return Boolean(instructionSource(event))
}

export function withResidentRouter(request, seqs, lookup) {
  for (let i = seqs.length - 1; i >= 0; i--) {
    const e = lookup(seqs[i])
    if (instructionSource(e)?.name !== 'rsi-skill-router') continue
    const body = (e.data.content ?? []).filter(b => b.type === 'text' && typeof b.text === 'string')
      .map(b => b.text).join('\n')
    if (!body.trim()) continue
    const present = request.prompt.includes(body)
    return {
      ...request,
      prompt: present ? request.prompt : request.prompt + '\n\nRead-only reference from the main session: the installed Skill router provides the following guidance to the main solver. Use it only to interpret the solver\'s recorded work. Continue your assigned memory role.\n' + body,
      sharedSkill: { ...request.sharedSkill, router: { seq: e.seq,
        sha256: createHash('sha256').update(body).digest('hex'), input: present ? 'already-present' : 'added' } },
    }
  }
  return request
}

// Keep one successful, visible load per distinct Skill. Mark only the result:
// the pruner's existing pair-completeness check also keeps its tool call.
export function visibleSkillResults(seqs, lookup) {
  const calls = new Set()
  const latest = new Map()
  for (const seq of seqs) {
    const e = lookup(seq)
    const msg = e?.data?.message
    const blocks = Array.isArray(msg?.content) ? msg.content : []
    if (e?.type === 'assistant/message') {
      for (const b of blocks) {
        if (b.type !== 'tool-call' || b.name !== 'skill') continue
        const id = b.id ?? b.callId ?? b.toolCallId
        if (id != null) calls.add(id)
      }
    }
    if (e?.type !== 'tool/result') continue
    const id = msg?.toolCallId ?? e.data?.toolCallId
    if (!calls.has(id)) continue
    for (const b of blocks) {
      const texts = b.type === 'tool-result' && Array.isArray(b.content) ? b.content : [b]
      for (const part of texts) {
        if (part.type !== 'text' || typeof part.text !== 'string') continue
        for (const match of part.text.matchAll(/<skill_content\s+name="([^"]+)">([\s\S]*?)<\/skill_content>/g)) {
          if (match[2].trim()) latest.set(match[1], seq)
        }
      }
    }
  }
  return new Set(latest.values())
}
