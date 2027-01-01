// SPDX-License-Identifier: AGPL-3.0
import { consumeStatusBlocks, hideProtocolBlocksOnly, panelSourceGuard, renderPlayDisplay, sanitizeDisplayHtml } from '../compatibility/play-display-regex.mjs';
import { checkedProseText, EmptyDisplayProse, isolatedDisplayDiagnostic, readPublicDisplayProse, readSanitizedProse } from '../compatibility/public-display-prose.mjs';
import { expandHostMacros } from '../compatibility/st-compat/display-host-macros.mjs';
import { failure } from './protocol.mjs';

const unverified = () => failure('OPTIONS_SCENE_UNVERIFIED', '无法确认本楼的公开正文，本次建议未采用。');
export const sceneFailure = code => code === 'OPTIONS_SCENE_EMPTY'
  ? failure(code, '本楼没有可用的公开正文，未请求行动建议。') : unverified();

function readScene(reader, value) {
  try { return reader(value); }
  catch (error) {
    if (error instanceof EmptyDisplayProse) throw sceneFailure('OPTIONS_SCENE_EMPTY');
    throw unverified();
  }
}

export const checkedSceneText = value => readScene(checkedProseText, value);
export const readSuggestionSceneView = view => readScene(readPublicDisplayProse, view);

export function checkSceneProof(current) {
  let valid = false;
  try { valid = typeof current === 'function' && current() === true; } catch { /* Never expose a host error to the reader. */ }
  if (!valid) throw unverified();
}

export function suggestionPublicScene({ pack, session, turn, userName, playerPersona }) {
  if (typeof turn?.text !== 'string' || turn.truncated ||
      (pack && turn.cardVersion != null && turn.cardVersion !== pack.version)) throw unverified();
  const depth = Number(!!session?.pendingInput) + (session?.commandMessages ?? []).filter(m => m.afterTurns === session.turns.length).length;
  const identity = { user: session?.userName ?? userName ?? '你', char: pack?.characters?.[0]?.name, persona: playerPersona };
  let view, withoutPrivate, incomplete;
  try {
    const text = expandHostMacros(turn.text, identity);
    if (/<%|\{\{/.test(text)) throw unverified();
    const rules = [];
    for (const rule of pack?.displayRules ?? []) {
      // projectMessageDisplay keeps styles from suppressed initial copies, even
      // when the replacement is inactive. Their markup is never public prose.
      if (rule.cleanRoomUi?.renderMode === 'passive-static-fallback') {
        const template = sanitizeDisplayHtml(expandHostMacros(rule.replaceString ?? '', identity));
        if (template.css.trim() || !template.diagnostics.every(isolatedDisplayDiagnostic)) throw unverified();
        continue;
      }
      if (rule.disabled || rule.enabled === false || rule.promptOnly) continue;
      const replacement = expandHostMacros(rule.replaceString ?? rule.replacement ?? rule.replace_string ?? rule.replace ?? '', identity);
      if (rule.scope === 'host-ejs-display' || /<%|\{\{(?!match\}\})/.test(replacement)) throw unverified();
      rules.push({ ...rule, replaceString: replacement });
    }
    if (pack?.cardOrigin?.family === 'legacy-st' && (rules.length || text.includes('<'))) throw unverified();
    const render = (source, streaming = false) => renderPlayDisplay({ text: source, rules, depth, streaming,
      authorOutput: true, collectAuthorPanels: true, cardTitle: pack?.title });
    view = render(text);
    // The final reader intentionally reveals unfinished unknown wrappers. A suggestion
    // cannot assume that the payload of such a wrapper was intended as public prose.
    incomplete = text.includes('<') && render(text, true).html !== view.html;
    // A rule can erase a protocol's delimiters before the final display filter. Require
    // the same public result without those private inputs; never send the alternate render.
    if (text.includes('<') && panelSourceGuard(text)(0, text.length)) {
      const stripped = hideProtocolBlocksOnly(consumeStatusBlocks(text), { streaming: true, original: text });
      if (stripped !== text) withoutPrivate = render(stripped);
    }
  } catch { throw unverified(); }
  const scene = readSuggestionSceneView(view);
  if (incomplete || withoutPrivate && readScene(readSanitizedProse, withoutPrivate.html) !== scene) throw unverified();
  return scene;
}
