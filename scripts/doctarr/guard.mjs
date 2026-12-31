// Claude Code asks this before every tool call. It lets through one simple `get ...` or `fix ...` and nothing else:
// no pipes, no chaining, no substitution, no redirects, no other program, no other tool.
import { text } from 'node:stream/consumers'

const WORD = String.raw`(?:[\w./:=,%@+-]|"[^"$\x60\\!\x00-\x1f]*"|'[^'\x00-\x1f]*')+`
const COMMAND = new RegExp(`^(?:get|fix)(?: +${WORD})+ *$`)

export const allowed = (tool, input) =>
  tool === 'Bash' && typeof input?.command === 'string' && input.command.length <= 2000 && COMMAND.test(input.command)

if (import.meta.main) {
  const { tool_name, tool_input } = JSON.parse(await text(process.stdin))
  if (!allowed(tool_name, tool_input)) {
    console.error('Refused. Only one plain `get ...` or `fix ...` per call: no pipes, chaining, variables or other programs.')
    process.exit(2) // 2 is "blocked" to Claude Code; onFailure covers every other way this could end
  }
}
