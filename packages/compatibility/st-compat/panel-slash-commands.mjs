import { parseScript } from './vendor/cica-stscript/parser.mjs';
import { parseStSlashCommand } from './slash-commands.mjs';

const fail = message => Object.assign(new Error(message), { code: 'ST_COMMAND_UNSUPPORTED' });
const aliases = { setchatvar: 'setvar', getchatvar: 'getvar', return: 'pass' };
const parameters = { send: ['return', 'compact', 'name'], sys: ['return', 'compact', 'name'], comment: ['return', 'compact'],
  echo: ['severity', 'title'], setvar: ['key', 'index', 'as'], getvar: ['key', 'index'], pass: [], trigger: ['await'] };
export function parsePanelSlash(command) {
  if (typeof command !== 'string' || !command.trim().startsWith('/')) throw fail('斜杠命令需要以 / 开头');
  const commands = parseScript(command, { rawQuotes: ['send', 'sys', 'comment', 'echo'] });
  if (!commands.length) throw fail('斜杠命令为空');
  for (const row of commands) {
    row.name = aliases[row.name] ?? row.name;
    if (!Object.hasOwn(parameters, row.name)) throw fail(`未支持的斜杠命令：/${row.name}`);
    if (row.lead !== undefined || row.unnamed !== null && typeof row.unnamed !== 'string' ||
      Object.values(row.named).some(value => typeof value !== 'string')) throw fail(`/${row.name} 尚未接入 closure`);
    for (const key of Object.keys(row.named)) if (!parameters[row.name].includes(key)) throw fail(`/${row.name} 尚未接入参数 ${key}`);
    for (const text of [row.unnamed, ...Object.values(row.named)]) if (text && /\{\{(?!pipe\}\}|user\}\}|char\}\}|getvar::[^{}]+\}\})/i.test(text))
      throw fail(`/${row.name} 含未接入宏`);
    if (row.name === 'trigger' && row.unnamed) throw fail('/trigger 尚未接入指定群成员');
    if (row.name === 'setvar' && !row.named.key) throw fail('/setvar 必须提供 key');
    if (row.named.return && !['none', 'pipe'].includes(row.named.return)) throw fail(`尚未接入 return=${row.named.return}`);
    if (row.named.as && !['string', 'number', 'boolean', 'object'].includes(row.named.as)) throw fail(`尚未接入 as=${row.named.as}`);
  }
  return { commands, writes: commands.some(row => ['send', 'sys', 'comment', 'setvar', 'trigger'].includes(row.name)) };
}

// A draft or an AT player turn must be exactly the text the player can see.
// Never extract one /send from a longer script or expand an unevaluated macro.
export function literalPanelSend(command) {
  // Use the same strict grammar for the draft, ST and AT, including pipes and quotes.
  try {
    const { commands: [first], generates } = parseStSlashCommand(command);
    if (first.name === 'send' && !first.text.includes('{:')) return { text: first.text, trigger: generates };
  } catch (error) {
    if (!['ST_COMMAND_UNSUPPORTED', 'ST_COMMAND_INPUT', 'ST_COMMAND_SCOPE'].includes(error.code)) throw error;
  }
}

/** Host operations are injected owners, not a second message/state implementation. */
export async function executePanelSlash(plan, owner) {
  let pipe = '';
  for (const [index, row] of plan.commands.entries()) {
    const expand = source => String(source ?? '').replace(/\{\{(pipe|user|char|getvar::([^{}]+))\}\}/gi,
      (_, name, key) => name.toLowerCase() === 'pipe' ? pipe : key ? owner.getVariable(key) : owner[name.toLowerCase()]);
    const args = Object.fromEntries(Object.entries(row.named).map(([key, value]) => [key, expand(value)]));
    const text = row.unnamed === null && index ? pipe : expand(row.unnamed);
    if (['send', 'sys', 'comment'].includes(row.name)) {
      const message = await owner.appendMessage(row.name, text.trim(), args);
      pipe = args.return === 'pipe' ? message.text : '';
    } else if (row.name === 'setvar') pipe = String(await owner.setVariable(args.key, text, args));
    else if (row.name === 'getvar') pipe = String(owner.getVariable(args.key ?? text, args));
    else if (row.name === 'echo') { await owner.echo(text, args); pipe = text; }
    else if (row.name === 'pass') pipe = text;
    else { await owner.trigger(['on', 'true', '1'].includes(args.await?.trim().toLowerCase())); pipe = ''; }
  }
  return pipe;
}
