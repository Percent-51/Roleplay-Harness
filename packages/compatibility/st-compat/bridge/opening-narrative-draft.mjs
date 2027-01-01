import { parseStSlashCommand } from '../slash-commands.mjs';

// Some original openings use /題名 as part of the player's first line. This
// recognizes a draft only. A rejected command is not, by itself, a draft.
export function openingNarrativeDraft(command) {
  if (typeof command !== 'string' || !command.startsWith('/')) return;
  try {
    parseStSlashCommand(command, { sessionVariables: true });
    return;
  } catch (error) {
    if (error.code === 'ST_COMMAND_INPUT' || error.code === 'ST_COMMAND_SCOPE') return;
    if (error.code !== 'ST_COMMAND_UNSUPPORTED') throw error;
  }

  // Require an explicit non-command heading and continuous authored prose.
  // No pipes, escaped fragments, nested commands, macros or named arguments.
  const heading = /^\/\p{Script=Han}+(?:[：:]|\s+)/u.exec(command);
  if (!heading) return;
  const body = command.slice(heading[0].length);
  if (/[/|\\{}<>\x60\x00-\x08\x0b\x0c\x0e-\x1f]|(?:^|\s)[a-z_][\w-]*=/iu.test(body)) return;
  if (!/[。！？!?][\s」』”’）]*$/u.test(body)) return;
  const clauses = body.split(/[。！？!?；]+/u);
  clauses.pop(); // after the final punctuation: whitespace or closing quotes
  if (clauses.length < 2 || !clauses.every(part => /\p{Script=Han}/u.test(part))) return;
  return command;
}
