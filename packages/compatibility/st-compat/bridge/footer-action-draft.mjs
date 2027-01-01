import { openingActionDraft } from './opening-action-draft.mjs';

// Only a signed footer can offer this to the player. A displayed balance is
// part of the line, not a named command argument or an instruction to write it.
export function footerActionDraft(command) {
  const prefix = '/command {{user}}：';
  if (typeof command !== 'string' || !command.startsWith(prefix)) return;
  const action = command.slice(prefix.length);

  // Mask only literal punctuation for the shared single-action grammar. Each
  // replacement has the same UTF-8 width, including at the command size limit.
  const line = action.replace(/(?<=[\p{L}\p{N}] )\/(?= [\p{L}\p{N}])|(?<=\p{Script=Han})\/(?=\p{Script=Han})/gu, ' ');
  const balance = /([：:，,；; ][a-zA-Z_][a-zA-Z_0-9]*)=(?=[+-]?\d+(?:\.\d+)?(?:$|[ ,，;；。！？]))/gu;
  const first = line.search(balance);
  if (first >= 0 && !/\p{L}/u.test(line.slice(0, first))) return;
  if (openingActionDraft(prefix + line.replace(balance, '$1 ')) !== undefined) return action;
}
