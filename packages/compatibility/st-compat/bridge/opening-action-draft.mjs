import { parseStSlashCommand } from '../slash-commands.mjs';

// Only the action is authored text. The host supplies the verified speaker
// and offers a draft; this function never expands a macro or runs a command.
export function openingActionDraft(command) {
  const prefix = '/command {{user}}：';
  if (typeof command !== 'string' || !command.startsWith(prefix) || !command.isWellFormed()) return;
  const action = command.slice(prefix.length);
  if (!/\p{L}/u.test(action) || /[/|\\{}<>\x60=\p{Cc}\p{Zl}\p{Zp}]/u.test(action)) return;
  try {
    parseStSlashCommand(command, { sessionVariables: true });
  } catch (error) {
    if (error.code === 'ST_COMMAND_UNSUPPORTED') return action;
    if (error.code !== 'ST_COMMAND_INPUT' && error.code !== 'ST_COMMAND_SCOPE') throw error;
  }
}
