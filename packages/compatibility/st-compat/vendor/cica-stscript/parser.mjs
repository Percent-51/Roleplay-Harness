// STscript, SillyTavern's slash command language, as card interfaces send it
// Parsing excerpt: Copyright Shikasar7 and CicaTavern contributors, AGPL-3.0-only.
// Source de92bb029a1b0641ccbfb554c6a7715ae685d13c web/stscript.js; see LICENSE.
// Runtime and unknown-command skipping are not adopted. The AT adapter
// validates the complete command plan before asking its existing owners to run it.

/** A closure: commands run when called, in a scope of their own under the one it was written in. */
class Closure {
  constructor(commands) {
    this.commands = commands
  }
}

// ─── Parsing ────────────────────────────────────────────────────────────

/** Where a command line ends: `|` before the next command (`| /…`), or the end. A `|` in plain text stays in it. */
const SEPARATOR = /^\|\s*(?=\/)/

/**
 * The commands in a script: [{ name, named: { key: text | Closure }, unnamed: text | Closure | null }].
 * Lenient where SillyTavern is strict: a `|` not followed by a command is part of the text (`/setinput A|B`),
 * and text before the first command is left out.
 */
export function parseScript(text, { rawQuotes = [] } = {}) {
  const parser = { src: String(text ?? ''), at: 0, rawQuotes }
  return parseCommands(parser, false)
}

function parseCommands(p, inClosure) {
  const commands = []
  for (;;) {
    // Up to the next command (or the closure's end).
    while (p.at < p.src.length && !p.src.startsWith('/', p.at) && !(inClosure && p.src.startsWith(':}', p.at))) p.at++
    if (p.at >= p.src.length) return commands
    if (inClosure && p.src.startsWith(':}', p.at)) {
      p.at += 2
      return commands
    }
    p.at++ // the slash
    // `//` and `/#` are comments, to the end of the command.
    if (p.src[p.at] === '/' || p.src[p.at] === '#') {
      readText(p, inClosure)
      continue
    }
    const name = /^[^\s|]+/.exec(p.src.slice(p.at))?.[0] ?? ''
    p.at += name.length
    const command = { name: name.replace(/:}$/, '').toLowerCase(), named: {}, unnamed: null }
    if (name.endsWith(':}')) p.at -= 2
    // Named arguments, then the rest is the unnamed one.
    for (;;) {
      skipSpace(p)
      const arg = /^([A-Za-z_][\w-]*)=/.exec(p.src.slice(p.at))
      if (!arg) break
      p.at += arg[0].length
      command.named[arg[1].toLowerCase()] = readValue(p, inClosure)
    }
    skipSpace(p)
    if (p.src.startsWith('{:', p.at)) {
      p.at += 2
      command.unnamed = new Closure(parseCommands(p, true))
      trailingNamed(p, command, inClosure)
    } else if (p.src[p.at] === '"') {
      const start = p.at
      const quoted = readQuoted(p)
      const value = p.rawQuotes.includes(command.name) ? p.src.slice(start, p.at) : quoted
      const rest = readText(p, inClosure)
      command.unnamed = rest ? `${value} ${rest}`.trim() : value
    } else {
      // Words, then perhaps a closure (`/times 3 {: … :}`, `/let name {: … :}`): the words are its lead.
      const text = readText(p, inClosure, true)
      if (p.src.startsWith('{:', p.at)) {
        p.at += 2
        command.lead = text
        command.unnamed = new Closure(parseCommands(p, true))
        trailingNamed(p, command, inClosure)
      } else command.unnamed = text === '' ? null : text
    }
    commands.push(command)
  }
}

/** After a closure, named arguments cards often write there (`{: … :} else={: … :}`); the rest up to the separator is dropped. */
function trailingNamed(p, command, inClosure) {
  for (;;) {
    skipSpace(p)
    const arg = /^([A-Za-z_][\w-]*)=/.exec(p.src.slice(p.at))
    if (!arg) break
    p.at += arg[0].length
    const value = readValue(p, inClosure)
    command.named[arg[1].toLowerCase()] = command.named[arg[1].toLowerCase()] ?? (value)
  }
  readText(p, inClosure)
}

function skipSpace(p) {
  while (p.at < p.src.length && /\s/.test(p.src[p.at])) p.at++
}

/** A named argument's value: quoted, a closure, a [list] or {object}, or a word. */
function readValue(p, inClosure) {
  const c = p.src[p.at]
  if (c === '"') return readQuoted(p)
  if (p.src.startsWith('{:', p.at)) {
    p.at += 2
    return new Closure(parseCommands(p, true))
  }
  if (c === '[' || c === '{') return readBalanced(p)
  const start = p.at
  while (p.at < p.src.length && !/\s/.test(p.src[p.at]) && !SEPARATOR.test(p.src.slice(p.at)) && !(inClosure && p.src.startsWith(':}', p.at))) p.at++
  return p.src.slice(start, p.at)
}

function readQuoted(p) {
  p.at++ // the opening quote
  let out = ''
  while (p.at < p.src.length && p.src[p.at] !== '"') {
    if (p.src[p.at] === '\\' && p.at + 1 < p.src.length) {
      out += p.src[p.at + 1]
      p.at += 2
    } else out += p.src[p.at++]
  }
  p.at++ // the closing quote
  return out
}

/** `[…]` or `{…}` (JSON as cards write it), brackets in quotes not counted. */
function readBalanced(p) {
  const start = p.at
  let depth = 0
  let quoted = false
  for (; p.at < p.src.length; p.at++) {
    const c = p.src[p.at]
    if (quoted) {
      if (c === '\\') p.at++
      else if (c === '"') quoted = false
    } else if (c === '"') quoted = true
    else if (c === '[' || c === '{') depth++
    else if (c === ']' || c === '}') {
      depth--
      if (depth === 0) {
        p.at++
        break
      }
    }
  }
  return p.src.slice(start, p.at)
}

/**
 * The unnamed text, up to the separator (or the closure's end); `\|` is a `|`, a nested closure is kept whole,
 * or, with `toClosure`, ends the text (left at its `{:`).
 */
function readText(p, inClosure, toClosure = false) {
  let out = ''
  let depth = 0
  while (p.at < p.src.length) {
    const rest = p.src.slice(p.at, p.at + 2)
    if (depth === 0 && SEPARATOR.test(p.src.slice(p.at, p.at + 64))) {
      p.at++
      break
    }
    if (depth === 0 && inClosure && rest === ':}') break
    if (depth === 0 && toClosure && rest === '{:') break
    if (p.src[p.at] === '\\' && (p.src[p.at + 1] === '|' || p.src[p.at + 1] === '\\')) {
      out += p.src[p.at + 1]
      p.at += 2
      continue
    }
    if (rest === '{:') depth++
    else if (rest === ':}' && depth > 0) depth--
    out += p.src[p.at++]
  }
  return out.trim()
}

