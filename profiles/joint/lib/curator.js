import { sharedSkillRequest } from './shared-skill.js'
/**
 * ContextManager pass: read the session snapshot and current notes, ask the
 * secretary model for validated note operations, and apply them.
 */

import { applyNoteOperations, readNotes, renderCatalog } from './notes.js'
import { measureSurface, surfaceSeqs } from './transcript.js'
import { renderCuratorSnapshot } from './recent-work.js'
import { completeText, parseJsonOutput } from './llm.js'

function noteBody(entry) {
  return [
    entry.title,
    `kind: ${entry.kind}`,
    `status: ${entry.status}`,
    `abstract: ${entry.abstract}`,
    '',
    entry.body,
  ].join('\n')
}

function fill(template, values) {
  return template.replace(/\{\{([a-z_]+)\}\}/g, (match, key) => values[key] ?? match)
}

/**
 * Run one curator pass.
 * @param options services, session, note directory, route, prompts, config.
 * @returns applied operations and diagnostics.
 */
export async function runCurator({ ctx, config, session, notesDir, route, prompts, signal, meter }) {
  const notes = await readNotes(notesDir, {
    maxNotes: config.maxNotesForCurator,
    maxAbstractBytes: config.maxNoteAbstractBytes,
  })
  const catalog = renderCatalog(notes.entries, {
    maxBytes: config.maxCatalogBytes,
    root: notesDir,
    complete: notes.complete,
  })
  const bodies = notes.entries.map(entry => `### ${entry.id}\n${noteBody(entry)}`).join('\n\n')
  // Capture the cadence baseline in the same synchronous turn as the input.
  const { living: inputLivingTokens, window, windowSource } = measureSurface(session, meter)
  const lastSurfaceSeq = surfaceSeqs(session).at(-1) ?? null
  const surface = renderCuratorSnapshot(session, config.maxTranscriptBytes)
  const prompt = fill(prompts.curator, {
    notes_dir: notesDir,
    catalog,
    notes: bodies === '' ? '(no notes yet)' : bodies,
    transcript: surface,
  })
  const output = await completeText(ctx, {
    operation: 'curator',
    curatorSnapshot: { inputLivingTokens, lastSurfaceSeq, window: window ?? config.contextWindowFallback, windowSource },
    route,
    system: undefined,
    ...sharedSkillRequest(session, prompt),
    maxTokens: config.curatorMaxOutputTokens,
    timeoutMs: config.requestTimeoutMs,
    signal,
  })
  const parsed = parseJsonOutput(output)
  const operations = Array.isArray(parsed?.operations) ? parsed.operations : []
  const result = await applyNoteOperations(notesDir, operations, config)
  return {
    inputLivingTokens,
    notesRead: notes.entries.length,
    applied: result.applied,
    rejected: result.rejected,
    outputChars: output.length,
  }
}
