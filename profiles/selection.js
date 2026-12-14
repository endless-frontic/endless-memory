// Explicit startup selection. An unset profile keeps the existing desktop behavior.
export function selection() {
  const mode = process.env.ENDLESS_PROFILE
  if (!mode) return
  const suite = process.env.ENDLESS_SUITE
  if (!['memory', 'skill', 'both'].includes(mode) || !['math', 'broken', 'tcs', 'prl'].includes(suite))
    throw new Error('Expected ENDLESS_PROFILE=memory|skill|both and ENDLESS_SUITE=math|broken|tcs|prl')
  return { mode, suite }
}
