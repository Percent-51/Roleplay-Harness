import { parseCleanRoomCard, mapParsedCleanRoomCard } from '../clean-room-card-mapper.mjs';
import { resolveCardRuntimeFamily } from '../clean-room-runtime-family.mjs';
import { normalizeCategoricalWorldbook } from './worldbook/index.mjs';
import { compileLegacyWorkshopCard } from './legacy-workshop-card/index.mjs';
import { compileSlashCommandGrant } from './slash-commands.mjs';
import { compileCardUiDeclaration } from './card-ui-declaration.mjs';
export { renderDeclarativeShellPanels } from './declarative-shell-panels.mjs';

const fail = (code, message) => Object.assign(new Error(message), { code });

/** A distinct dialect entry, sharing the host session/commit and existing author-rule compiler. */
export function compileDeclarativeShellCard({ input, family = 'declarative-card', cardUi, panelBindings, authorScripts, slashCommands } = {}) {
  const parsed = parseCleanRoomCard(input);
  if (resolveCardRuntimeFamily(parsed.original, { family }) !== 'declarative-card') throw fail('CARD_RUNTIME_FAMILY_CONFLICT', '该入口只接受声明式卡方言');
  const source = parsed.original.data ?? parsed.original.character ?? parsed.original;
  const declaration = authorScripts ?? source.extensions?.rph_author_scripts;
  if (declaration !== undefined && (!declaration || declaration.kind !== 'html-click-callback' || typeof declaration.enabled !== 'boolean' ||
    Object.keys(declaration).some(key => !['kind', 'enabled'].includes(key))))
    throw fail('ST_AUTHOR_SCRIPT_DECLARATION', '作者脚本须声明 html-click-callback 类型与 enabled 布尔值');
  const mapped = mapParsedCleanRoomCard(parsed, { includeUnmappedOriginal: false });
  const effective = mapped.originalWorldbook ? { ...source, character_book: mapped.originalWorldbook } : source;
  const legacy = compileLegacyWorkshopCard(mapped.originalWorldbook ? { data: effective } : parsed.original, { panelBindings });
  const authorCallbackRuleIds = mapped.card.data.extensions.regex_scripts.filter(row => /\bonclick\s*=/i.test(row.replaceString ?? '')).map(row => row.id);
  const rawTemplates = [];
  for (const name of ['uiTemplates', 'ui_templates']) if (Array.isArray(source[name])) rawTemplates.push(...source[name]);
  for (const [name, rows] of Object.entries(source.extensions ?? {})) if (/(?:^|_)ui_templates$/.test(name) && Array.isArray(rows)) rawTemplates.push(...rows);
  return { contract: 'declarative-shell-card/v1', family: 'declarative-card', card: mapped.card, original: parsed.original,
    slashCommands: compileSlashCommandGrant(slashCommands ?? source.extensions?.rph_slash_commands),
    book: normalizeCategoricalWorldbook(structuredClone(effective.character_book ?? mapped.card.data.character_book ?? { entries: [] }), source), rules: mapped.card.data.extensions.regex_scripts, authorCallbackRuleIds,
    initialState: structuredClone(legacy.initialState), legacy,
    authorTemplates: legacy.templates.map(template => ({ id: template.id, html: rawTemplates.find(row => row.id === template.id)?.htmlTemplate ?? rawTemplates.find(row => row.id === template.id)?.html ?? template.html })),
    authorScripts: { kind: 'html-click-callback', enabled: declaration?.enabled === true, present: /<script\b|\bonclick\s*=/i.test(source.first_mes ?? '') || authorCallbackRuleIds.length > 0 },
    cardUi: compileCardUiDeclaration(source, cardUi), surfaces: [], adaptationItems: legacy.adaptationItems,
    pendingRuntime: { helperScripts: mapped.card.data.extensions.tavern_helper.scripts.length, openingScript: /<script\b|\bon\w+\s*=/i.test(source.first_mes ?? ''), uiScript: legacy.templates.some(row => row.scripted) } };
}

