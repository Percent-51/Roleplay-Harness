import { assertStJson } from '../st-shell-semantics.mjs';

const fail = (code, message) => Object.assign(new Error(message), { code });
const unsupported = detail => fail('ST_COMMAND_UNSUPPORTED', `仅原生：${detail}未支持`);
export const ST_SLASH_COMMANDS = Object.freeze(['send', 'trigger', 'echo']);
export const ST_SESSION_VARIABLE_COMMANDS = Object.freeze(['setvar', 'getvar']);

export function compileSlashCommandGrant(declaration) {
  if (declaration === undefined) return { allowed: [] };
  if (!declaration || Object.keys(declaration).some(key => key !== 'allowed') || !Array.isArray(declaration.allowed) ||
    declaration.allowed.some(name => typeof name !== 'string' || !/^[a-z][a-z0-9_-]*$/.test(name)) ||
    new Set(declaration.allowed).size !== declaration.allowed.length)
    throw fail('ST_COMMAND_DECLARATION', '斜杠授权须声明 allowed 命令名数组（不带 /，不得重复）');
  return { allowed: [...declaration.allowed] };
}

/**
 * Behaviour references: ST SlashCommandParser.js (AGPL-3.0) quoting/escaping,
 * CicaTavern web/stscript.js (AGPL-3.0-only) command separators. No code copied.
 * Cica's compatibility rule preserves a bare pipe unless another slash command
 * follows it; native ST instead ends the command at every unescaped pipe.
 */
function splitCommands(source) {
  const parts = []; let start = 0, quoted = false;
  for (let index = 0; index < source.length; index++) {
    const character = source[index];
    if (character === '\\' && ['\\', '|', '"'].includes(source[index + 1])) { index++; continue; }
    if (character === '"') { quoted = !quoted; continue; }
    if (!quoted && character === '|' && /^\s*\//.test(source.slice(index + 1))) {
      parts.push(source.slice(start, index)); start = index + 1;
    }
  }
  if (quoted) throw fail('ST_COMMAND_INPUT', '命令引号未闭合');
  parts.push(source.slice(start)); return parts;
}

function commandText(source) {
  const decode = value => value.replace(/\\([\\|"])/g, '$1');
  if (!source.startsWith('"')) return decode(source);
  let end = 1;
  while (end < source.length) {
    if (source[end] === '\\' && ['\\', '|', '"'].includes(source[end + 1])) { end += 2; continue; }
    if (source[end] === '"') break;
    end++;
  }
  if (end === source.length) throw fail('ST_COMMAND_INPUT', '命令引号未闭合');
  const tail = source.slice(end + 1).trim();
  return decode(source.slice(1, end)) + (tail ? ` ${decode(tail)}` : '');
}

function variableCommand(name, argument) {
  const named = {}; let text = argument;
  while (/^[\w-]+=/.test(text)) {
    const match = /^([\w-]+)=("(?:\\.|[^"\\])*"|[^\s]+)(?:\s+|$)/.exec(text);
    if (!match) throw fail('ST_COMMAND_INPUT', `/${name} 命名参数无效`);
    const key = match[1], value = commandText(match[2]);
    if (['scope', 'type'].includes(key) && value === 'global' || key === 'global')
      throw fail('ST_COMMAND_SCOPE', '不开放跨卡 global 变量；斜杠变量只作用于当前作品的当前会话');
    if (!['key', 'index'].includes(key) || Object.hasOwn(named, key)) throw unsupported(`/${name} 参数 ${key}`);
    named[key] = value; text = text.slice(match[0].length);
  }
  const key = named.key ?? (name === 'getvar' ? commandText(text) : undefined);
  if (!key) throw fail('ST_COMMAND_INPUT', `/${name} 变量名不能为空`);
  if (key.includes('{{')) throw unsupported('命令宏');
  if (name === 'getvar' && named.key !== undefined && text) throw unsupported('/getvar 多余正文');
  assertStJson({ [key]: '', ...(named.index === undefined ? {} : { [named.index]: '' }) });
  if (named.index !== undefined) throw unsupported(`/${name} index 参数`);
  const value = name === 'setvar' ? commandText(text) : undefined;
  if (/\{\{/.test(value ?? '') && (value ?? '').replaceAll('{{pipe}}', '').includes('{{')) throw unsupported('命令宏');
  return { name, key, ...(name === 'setvar' ? { text: value, fromPipe: text === '' } : {}) };
}

/** The legacy session consumer only accepts send/trigger/echo; variable callers opt in through dispatchStCommand. */
export function parseStSlashCommand(command, { sessionVariables = false } = {}) {
  if (typeof command !== 'string' || !command.trim() || new TextEncoder().encode(command).byteLength > 65536)
    throw fail('ST_COMMAND_INPUT', '命令须为非空文本且不超过64KiB');
  const parts = splitCommands(command.trim());
  const commands = parts.map(part => {
    const match = /^\s*\/([a-z][a-z0-9_-]*)(?:\s+([\s\S]*))?$/i.exec(part.trim());
    if (!match) throw unsupported('该命令语法');
    const name = match[1].toLowerCase(), argument = match[2] ?? '';
    if (['setglobalvar', 'getglobalvar'].includes(name))
      throw fail('ST_COMMAND_SCOPE', '不开放跨卡 global 变量；斜杠变量只作用于当前作品的当前会话');
    if (sessionVariables && ST_SESSION_VARIABLE_COMMANDS.includes(name)) return variableCommand(name, argument);
    if (!ST_SLASH_COMMANDS.includes(name)) throw unsupported(`/${name}`);
    if (/\{\{/.test(argument)) throw unsupported('命令宏');
    if (name === 'trigger') {
      if (argument) throw unsupported('/trigger 参数');
      return { name };
    }
    if (name === 'send') {
      if (/^[\w-]+=/.test(argument)) throw unsupported('/send 命名参数');
      const text = commandText(argument);
      if (!text.trim()) throw fail('ST_COMMAND_INPUT', '/send 正文不能为空');
      return { name, text };
    }
    const severityMatch = /^severity=(info|success|warning|error)\s+([\s\S]+)$/.exec(argument);
    if (!severityMatch && /^[\w-]+=/.test(argument)) throw unsupported('/echo 参数');
    const rawText = severityMatch ? severityMatch[2] : argument;
    if (/^[\w-]+=/.test(rawText)) throw unsupported('/echo 参数');
    const text = commandText(rawText);
    if (!text.trim()) throw fail('ST_COMMAND_INPUT', '/echo 正文不能为空');
    return { name, text, severity: severityMatch?.[1] ?? 'info' };
  });
  if (commands.length > 1 && !(commands.length === 2 && commands[0].name === 'send' && commands[1].name === 'trigger') &&
    !(sessionVariables && commands.every(item => ST_SESSION_VARIABLE_COMMANDS.includes(item.name))))
    throw unsupported('该管道组合');
  return { commands, generates: commands.at(-1).name === 'trigger' };
}

export function assertSlashCommandGrant(plan, grant) {
  for (const { name } of plan.commands) if (!grant?.allowed?.includes(name))
    throw fail('ST_COMMAND_DENIED', `当前作品未声明允许 /${name}，命令已拒绝`);
}

export async function dispatchStCommand(session, command, { expectedRevision, grant = session?.compiled?.slashCommands } = {}) {
  const plan = parseStSlashCommand(command, { sessionVariables: true });
  if (plan.commands.every(item => ST_SESSION_VARIABLE_COMMANDS.includes(item.name))) {
    assertSlashCommandGrant(plan, grant);
    if (typeof session?.readCardVariables !== 'function' || typeof session?.readSnapshot !== 'function' ||
      plan.commands.some(item => item.name === 'setvar') && typeof session?.writeCardVariables !== 'function')
      throw unsupported('当前宿主会话变量入口');
    const before = session.readSnapshot().revision;
    if (expectedRevision !== undefined && expectedRevision !== before) throw fail('ST_COMMAND_STALE', '命令的会话版本已变化，请重新读取');
    const variables = session.readCardVariables({ type: 'chat' }), writes = {};
    let pipe = '';
    for (const item of plan.commands) {
      if (item.name === 'setvar') {
        pipe = item.fromPipe ? pipe : item.text.replaceAll('{{pipe}}', pipe);
        variables[item.key] = pipe;
        writes[item.key] = pipe;
      } else {
        const value = Object.hasOwn(variables, item.key) ? variables[item.key] : undefined;
        pipe = value === undefined || value === null ? '' : typeof value === 'object' ? JSON.stringify(value)
          : typeof value === 'string' && value.trim() && !Number.isNaN(Number(value)) ? String(Number(value)) : String(value);
      }
    }
    // Reading a sibling key does not make it part of the command's write set.
    if (Object.keys(writes).length) await session.writeCardVariables(writes, { type: 'chat' }, 'merge');
    return { status: 'applied', revision: session.readSnapshot().revision, pipe, generated: false, appended: false };
  }
  if (typeof session?.command !== 'function') throw unsupported('当前宿主命令入口');
  return session.command(command, expectedRevision === undefined ? {} : { expectedRevision });
}
