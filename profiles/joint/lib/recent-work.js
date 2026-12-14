import { eventAt, isPruningBoundary, surfaceItem, surfaceSeqs } from './transcript.js'

const OMIT = '\n[… omitted …]\n'
const GAP = '[Earlier items omitted; the current note catalog is supplied separately.]'

// Both ends matter for tool output: a command often appears first and its
// result or error last. Slice at UTF-8 boundaries, within the actual byte budget.
function bounded(text, limit) {
  const bytes = Buffer.from(text)
  if (bytes.length <= limit) return text
  const available = limit - Buffer.byteLength(OMIT)
  if (available < 4) return ''
  let left = Math.floor(available / 2)
  let right = bytes.length - (available - left)
  while (left > 0 && (bytes[left] & 0xc0) === 0x80) left--
  while (right < bytes.length && (bytes[right] & 0xc0) === 0x80) right++
  return bytes.subarray(0, left).toString() + OMIT + bytes.subarray(right).toString()
}

// The curator maintains existing notes. Give it the task and recent evidence,
// in chronological order. The pruner separately indexes the original surface.
export function renderCuratorSnapshot(session, maxBytes) {
  const seqs = surfaceSeqs(session)
  const task = seqs.find(seq => {
    const e = eventAt(session, seq)
    return e?.type === 'user/message' && e.data?.source?.kind === 'user'
  })
  function entry(seq, limit) {
    const event = eventAt(session, seq)
    if (!event || isPruningBoundary(event)) return ''
    const { role, text } = surfaceItem(event, { fullToolArguments: true })
    if (!text) return ''
    const header = `seq=${seq} ${role}\n`
    const value = bounded(text, Math.min(20_000, limit - Buffer.byteLength(header)))
    return value ? header + value : ''
  }
  const first = task === undefined ? '' : entry(task, Math.floor(maxBytes / 5))
  const tail = []
  let remaining = maxBytes - Buffer.byteLength(first) - Buffer.byteLength(GAP) - 4
  let omitted = false
  for (let i = seqs.length - 1; i >= 0; i--) {
    if (seqs[i] === task) continue
    if (remaining < 96) {
      omitted = true
      break
    }
    const block = entry(seqs[i], remaining)
    if (!block) continue
    tail.push(block)
    remaining -= Buffer.byteLength(block) + 1
  }
  return [first, omitted ? GAP : '', ...tail.reverse()].filter(Boolean).join('\n')
}
