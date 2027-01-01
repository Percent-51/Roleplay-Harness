import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { panelText } from '../client/runtime-shell/at-template-projection.mjs';
export { atTemplateValues } from '../client/runtime-shell/at-template-projection.mjs';
import { compileStShellCard, renderStMessage } from '../compatibility/st-shell-session.mjs';
import { consumeStatusBlocks, escapeUnconsumedBlocks, hideProtocolBlocksOnly, panelSourceGuard,
  sanitizeDisplayHtml } from '../compatibility/play-display-regex.mjs';
import { expandHostMacros } from '../compatibility/st-compat/display-host-macros.mjs';
import { stClockMacros } from '../compatibility/st-compat/macros.mjs';
import { findUpdateMarkupBlocks } from '../compatibility/st-compat/mvu-update-markup.mjs';
import { readSuggestionSceneView, sceneFailure, suggestionPublicScene } from '../agent-tavern-runtime/suggestion-public-scene.mjs';
import { activeHelperScripts } from '../agent-tavern-runtime/helper-read-projection.mjs';
import { withOriginalUiLibraries } from '../agent-tavern-runtime/original-ui-libraries.mjs';
import { bindCardPanels, cardRegexAllowed, issueCardStage, panelResourceGeneration } from './rph-0.2-st-shell-host.mjs';
import { indexPanelDeclarations } from './st-panel-declarations.mjs';
import { fields, hostError } from './batch1-02-host-support.mjs';

// Adapt only the published display inputs. No second session, prompt, book or model.
export function inspectAtLegacyDomains(pack, iframe, compatible) {
  return prepare(pack, iframe, compatible).index.domains;
}

function prepare(pack, iframe, compatible) {
  const scripts = activeHelperScripts(pack).map(script => ({ type: 'script', value: { ...script, enabled: true } }));
  const input = { data: { name: pack.characters[0].name, first_mes: pack.openings[0], extensions: {
    regex_scripts: pack.displayRules.filter(rule => !rule.cleanRoomUi), tavern_helper: { scripts },
  } } };
  const compiled = compileStShellCard({ input, cardUi: { iframe }, authorScripts: { kind: 'html-click-callback', enabled: iframe } });
  const index = indexPanelDeclarations(compiled, compatible);
  const { cardUi, authorScripts, stageApps } = compiled;
  const name = compiled.card.data.name;
  const client = { card: { data: { name } }, book: { name: pack.stCompatibility?.worldbook.name ?? name },
    cardUi, authorScripts, stageApps, surfaces: [],
    ...(iframe && { authorPanelLibraries: withOriginalUiLibraries({ html: '',
      script: [input.data.first_mes, ...compiled.rules.map(rule => rule.replaceString)].join('\n') }).html }) };
  const staged = new Set(stageApps.filter(app => app.enabled && app.entry.kind === 'card-script')
    .map(app => scripts[app.entry.index]?.value.id));
  // MVU core imports are markers, not additional network-enabled Helper frames.
  for (const script of compiled.mvu.scripts) if (script.kind === 'mvu-core') staged.add(script.id);
  // A depth-sensitive result changes only at a rule boundary. Never reuse live
  // clock, EJS or message-variable expansions across snapshots.
  const hasTemplates = compiled.rules.some(rule => rule.replaceString?.includes('<%'));
  const cacheable = !hasTemplates && !compiled.rules.some(rule => [rule.findRegex, rule.replaceString, ...(rule.trimStrings ?? [])]
    .some(text => /{{\s*(?:time|date|weekday|isodate|isotime|(?:format|get)_message_variable::)/i.test(text)));
  const boundaries = [...new Set(compiled.rules.flatMap(rule => [Number(rule.minDepth), Number(rule.maxDepth ?? -1) + 1])
    .filter(n => n > 0))].sort((a, b) => a - b);
  return { compiled, index, client, staged, iframe, compatible, hasTemplates, cacheable, boundaries, resourceDeclarations: new WeakMap() };
}

// A protocol-only projection also unwraps the author's narrative tags. Removing
// those tags can bypass the very rule that keeps a transcript out of the prose.
function comparisonSource(source) {
  const filter = text => hideProtocolBlocksOnly(consumeStatusBlocks(text), { streaming: true, original: source });
  const plain = filter(source);
  const blocks = findUpdateMarkupBlocks(source, 'update');
  if (!blocks.length) return plain;
  let retained = '', cursor = 0;
  for (const block of blocks) {
    if (!block.closed || block.start < cursor) return plain;
    retained += source.slice(cursor, block.start);
    cursor = block.end;
  }
  retained += source.slice(cursor);
  // Retaining tags must not restore any other discarded bytes, including
  // machine payloads and decision logs without XML boundaries.
  if (panelSourceGuard(retained)(0, retained.length) || filter(retained) !== plain ||
      retained.replace(/<\/?[a-z][\w:.-]*>/gi, '') !== plain) return plain;
  return retained;
}

// Give each use its own witness. One occurrence inside a document cannot
// stand in for a second in the prose, even when both came from the same rule.
function isolatedSceneHtml(project, clock) {
  const clockReads = [];
  const clockValues = read => {
    const values = {};
    for (const key of Object.keys(clock)) Object.defineProperty(values, key, { get: () => read(key) });
    return values;
  };
  const actual = project(clockValues(key => {
    clockReads.push(key);
    return clock[key];
  }));
  if (!clockReads.length && !actual.literals.size) return actual.view.html;
  if (!actual.view.authorPanel) throw sceneFailure();

  const prefix = '\uE000' + randomUUID() + ':', values = [];
  const mark = value => prefix + (values.push(value) - 1) + '\uE001';
  let index = 0;
  const probes = clockValues(key => {
    if (clockReads[index++] !== key) throw sceneFailure();
    return mark(clock[key]);
  });
  // This stage leaves random substitutions literal. Never draw a fresh value
  // for the suggestion model, nor change the real display's macro table.
  const pending = new Set(actual.literals);
  for (const name of actual.literals) Object.defineProperty(probes, name, { get() {
    pending.delete(name);
    return mark('{{' + name + '}}');
  } });
  const marked = project(probes);
  if (index !== clockReads.length || pending.size || !marked.view.authorPanel ||
      actual.outside !== marked.outside || actual.view.html !== marked.view.html ||
      !isDeepStrictEqual(actual.view.appliedRuleIds, marked.view.appliedRuleIds)) throw sceneFailure();

  const parts = panel => [panel, ...(panel.additionalPanels ?? [])];
  const original = parts(actual.view.authorPanel), copies = parts(marked.view.authorPanel);
  if (original.length !== copies.length) throw sceneFailure();
  const seen = new Set(), marker = new RegExp(prefix + '(\\d+)\uE001', 'g');
  for (const [i, part] of copies.entries()) {
    const restored = part.html.replace(marker, (_, id) => {
      if (seen.has(id) || !Object.hasOwn(values, id)) throw sceneFailure();
      seen.add(id);
      return values[id];
    });
    if (original[i].sourceEntryId !== part.sourceEntryId || original[i].html !== restored) throw sceneFailure();
  }
  if (seen.size !== values.length) throw sceneFailure();
  return actual.view.html;
}

// The saved floor and the pending text choose the same sources. Only the
// saved floor renders replacements; the preview recognizes whole blocks.
export function selectAtDisplayRules(cardRules, config) {
  const enabled = cardRegexAllowed(config);
  const globals = (config?.regex?.entries ?? []).filter(rule => !rule.disabled);
  return { enabled, globals, rules: [...globals, ...(enabled ? cardRules : [])] };
}

export function createAtCardDisplay({ rowFor, stageFrames, dataRoot, displayConfig, getGate, displayRenderer, publishPanelActions,
  readBoundWorldbook, ejsEnabled, messageFrameFor }) {
  const prepared = new WeakMap(), sessions = new Map();
  function planFor(pack, gate, cardIdentity, config) {
    const iframe = gate.isGranted(cardIdentity, 'card_iframe'), compatible = gate.enabled(cardIdentity);
    let plan = prepared.get(pack);
    if (!plan || plan.iframe !== iframe || plan.compatible !== compatible) {
      plan = prepare(pack, iframe, compatible);
      prepared.set(pack, plan);
    }
    const relaxedDisplayTags = config?.stCompat?.relaxedDisplayTags ?? true;
    return { plan, iframe, relaxedDisplayTags, ...selectAtDisplayRules(plan.compiled.rules, config) };
  }
  function current(row) {
    const { sessionId, branchId, workspaceId } = row.scope;
    if ((row.issued ? !row.issued() : sessions.get(sessionId) !== row) || row.grant === undefined ||
        getGate().grantVersion(row.cardIdentity, 'card_iframe') !== row.grant) return false;
    const head = row.store.readHead(sessionId);
    return head.workspaceId === workspaceId && head.branchId === branchId && head.revision === row.revision;
  }
  return {
    retire(id) { sessions.delete(id); },
    async suggestionScene({ scope, cardIdentity, pack, session, turn, userName, playerPersona }) {
      const gate = getGate();
      if (!stageFrames || !gate || pack.cardOrigin?.family !== 'legacy-st') {
        const text = suggestionPublicScene({ pack, session, turn, userName, playerPersona });
        return { text, current: () => getGate() === gate };
      }
      if (turn.truncated || turn.cardVersion != null && turn.cardVersion !== pack.version) throw sceneFailure();
      const config = await displayConfig(scope);
      const { plan, rules, relaxedDisplayTags } = planFor(pack, gate, cardIdentity, config);
      const grant = gate.grantVersion(cardIdentity, 'card_iframe');
      const current = () => gate === getGate() && gate.enabled(cardIdentity) === plan.compatible &&
        gate.isGranted(cardIdentity, 'card_iframe') === plan.iframe && gate.grantVersion(cardIdentity, 'card_iframe') === grant;
      const macros = { user: userName || '你', char: pack.characters[0].name, persona: playerPersona };
      const source = expandHostMacros(turn.text, macros);
      const knownDepth = Number(!!session.pendingInput) + (session.commandMessages ?? []).filter(m => m.afterTurns === session.turns.length).length;
      // Render this floor alone. Never publish a frame, invoke a Helper or evaluate a template for the model.
      const unavailable = () => { throw sceneFailure(); };
      if (/<%|\{\{/.test(source) || rules.some(rule => [rule.substituteRegex && rule.findRegex, ...(rule.trimStrings ?? [])]
        .some(value => /\{\{(?:get|format)_message_variable::/i.test(value)))) unavailable();
      // A reader can recover the tail of an unfinished tag. It is not evidence of permission to send it.
      if (source.includes('<') && escapeUnconsumedBlocks(source, [], { streaming: true }) !== escapeUnconsumedBlocks(source, []))
        unavailable();
      const project = (content, supplied) => {
        let outside;
        const view = renderStMessage({ id: turn.id, role: 'assistant', content }, {
          compiled: plan.compiled, rules, macros, knownDepth, relaxedDisplayTags,
          resourceDeclarations: plan.resourceDeclarations, createClockMacros: () => supplied,
          onDisplayText: value => { outside = value; }, onRuleError: unavailable,
        });
        const literals = new Set();
        for (const [index, rule] of rules.entries()) {
          if (!view.appliedRuleIds.includes(rule.id ?? 'regex-' + index)) continue;
          if (/<%|\{\{(?!(?:user|char|persona|match)\s*\}\}|\s*(?:time|date|weekday|isodate|isotime)\s*\}\}|random::[^{}]+\}\})/i.test(rule.replaceString))
            unavailable();
          for (const [, name] of rule.replaceString.matchAll(/\{\{(random::[^{}]+)\}\}/gi)) literals.add(name);
        }
        return { view, outside, literals };
      };
      const verify = () => {
        let instant;
        const clock = stClockMacros(() => instant ??= new Date());
        const render = content => {
          const html = isolatedSceneHtml(values => project(content, values), clock);
          return readSuggestionSceneView(sanitizeDisplayHtml(html));
        };
        const text = render(source);
        if (source.includes('<') && panelSourceGuard(source)(0, source.length)) {
          const withoutPrivate = comparisonSource(source);
          if (withoutPrivate !== source && render(withoutPrivate) !== text) unavailable();
        }
        return { text, instant };
      };
      let proof = verify();
      const { text } = proof;
      return { text, current: () => {
        if (!current() || proof.text !== text) return false;
        // The finest calendar macro displays minutes. A slow reply may cross
        // that boundary; a changed clock can also change a later regex match.
        if (proof.instant && Math.floor(proof.instant.getTime() / 60000) !== Math.floor(Date.now() / 60000)) proof = verify();
        return proof.text === text;
      } };
    },
    async projectCardDisplay(value) {
      const scope = value.memoryScope, cardIdentity = value.cardUiIdentity, gate = getGate();
      if (!stageFrames || !gate || !scope || value.cardSourceFamily !== 'legacy-st' || !value.messages) return;
      const config = await displayConfig(scope);
      const owner = rowFor(scope), { store, issuedHeads } = owner, { pack } = store, revision = Number(value.revision);
      if (pack.cardOrigin?.family !== 'legacy-st' || pack.version !== cardIdentity.cardRevision ||
          issuedHeads.get(scope.sessionId) !== revision) throw hostError('PLAY_ACTION_STALE', '请重新读取当前卡片');
      const { plan, iframe, enabled, globals, relaxedDisplayTags, rules } = planFor(pack, gate, cardIdentity, config);
      const { compiled, index, client, staged, resourceDeclarations } = plan;
      value.cardCapabilities = gate.register(cardIdentity, index.domains, { displayOnly: true,
        sessionId: scope.sessionId, branchId: scope.branchId });
      const grant = gate.grantVersion(cardIdentity, 'card_iframe');
      let row = sessions.get(scope.sessionId);
      const renderTemplate = enabled && plan.hasTemplates && pack.stCompatibility && displayRenderer(owner, value);
      const cacheable = plan.cacheable && !globals.length;
      const prior = cacheable && row?.plan === plan && isDeepStrictEqual(row.scope, scope) ? row.cache : null;
      if (!row || row.plan !== plan || row.revision !== revision || row.grant !== grant || !isDeepStrictEqual(row.scope, scope)) {
        row = { scope, cardIdentity, revision, plan, store, grant, displayGeneration: Symbol(),
          stagePlans: index.plans, panelDeclarations: index.resolve };
      }
      const state = value.visualUi.snapshot.values, { user, char, persona } = state;
      const messages = value.messages.map(({ messageId: id, role, text, displayText }) =>
        ({ id, role, content: panelText(value, role, displayText ?? text) }));
      const helper = value.helperReadState;
      const variables = new Map(helper?.messages.filter(m => !m.is_hidden).map(m => [m.messageId, m.data]));
      const snapshot = { revision, state, messages, variableDomains: { chat: helper?.chat ?? {}, character: helper?.character ?? {},
        script: helper?.scripts ?? {}, messages: messages.map(m => variables.get(m.id) ?? {}) } };
      const cache = new Map(), personaKey = JSON.stringify([user, char, persona, relaxedDisplayTags, enabled]);
      let budget = 8 * 1024 * 1024;
      const display = [];
      for (const [i, message] of messages.entries()) {
        const knownDepth = messages.length - 1 - i;
        const group = plan.boundaries.findIndex(n => n > knownDepth);
        const hit = prior?.get(message.id);
        if (hit && hit.size <= budget && hit.group === group && hit.content === message.content && hit.role === message.role && hit.personaKey === personaKey) {
          cache.set(message.id, hit);
          budget -= hit.size;
          display.push({ id: message.id, ...hit.view });
          continue;
        }
        try {
          const projected = renderStMessage({ ...message, data: variables.get(message.id) }, {
            compiled, snapshot, macros: { user, char, persona }, knownDepth,
            resourceDeclarations, relaxedDisplayTags, rules,
            ...(renderTemplate && message.role === 'assistant' && {
              renderRuleEjs: (source, ruleId) => renderTemplate(source, ruleId, i),
              onDisplayText: text => { value.messages[i].displayText = text; },
            }),
          });
          const view = projected instanceof Promise ? await projected : projected;
          if (cacheable && budget > 0) {
            const size = message.content.length + view.html.length + (view.authorPanel ? JSON.stringify(view.authorPanel).length : 0);
            if (size <= budget) {
              cache.set(message.id, { content: message.content, role: message.role, personaKey, group, view, size });
              budget -= size;
            }
          }
          display.push({ id: message.id, ...view });
        } catch (error) {
          if (error.ejsError) throw error;
          // A broken author rule must neither fail the save nor publish its unfiltered input.
          display.push({ id: message.id, html: '<p role="alert">本楼显示规则执行失败</p>', requiresIsolation: true,
            authorPanel: null, appliedRuleIds: [], displayError: { code: error.code ?? 'ST_DISPLAY_FAILED' } });
        }
      }
      if (renderTemplate && (issuedHeads.get(scope.sessionId) !== revision || gate.grantVersion(cardIdentity, 'card_iframe') !== grant))
        throw hostError('PLAY_ACTION_STALE', '面板授权或存档已变化，请重新打开本档');
      bindCardPanels(row, compiled, snapshot, display, stageFrames);
      row.cache = cache;
      row.messageIds = messages.map(message => message.id);
      sessions.set(scope.sessionId, row);
      value.stShellState = { displayOnly: true, scope, cardIdentity, snapshot, display,
        compiled: { ...client, ejsTemplates: { enabled: Boolean(pack.stCompatibility && ejsEnabled) } } };
      if (value.originalUi && iframe) {
        const ui = value.originalUi;
        if (display[0]?.authorPanel) ui.templates = ui.templates.filter(item => item.id !== 'original-opening');
        if (ui.helperScripts) ui.helperScripts = ui.helperScripts.filter(item => !staged.has(item.id));
      }
      const panelIds = new Set();
      for (const panels of row.panelSources.values()) panels.forEach(({ sourceEntryId }, i) => {
        if (sourceEntryId) panelIds.add(`message-panel-${i}:${sourceEntryId}`);
      });
      publishPanelActions(owner, value, panelIds, row.panelSources.has('opening'));
    },
    verifyPanelSource(scope, revision, source) {
      fields(source, ['messageId', 'panelIndex', 'sourceEntryId', 'cardRevision'], 'AT_PANEL_SOURCE');
      const row = sessions.get(scope.sessionId);
      if (!row || !isDeepStrictEqual(scope, row.scope) || revision !== row.revision ||
          row.cardIdentity.cardRevision !== source.cardRevision || !current(row))
        throw hostError('PLAY_ACTION_STALE', '面板授权或存档已变化，请重新打开本档');
      const { panelIndex, messageId, sourceEntryId } = source;
      const panel = Number.isSafeInteger(panelIndex) && panelIndex >= 0 && row.panelSources.get(messageId)?.[panelIndex];
      if (!panel || panel.sourceEntryId !== sourceEntryId) throw hostError('AT_PANEL_SOURCE', '操作来源不是当前楼层的已授权面板');
      return { messageIds: row.messageIds, panel };
    },
    stage(method, input, checkBinding, gate) {
      let row = sessions.get(input.scope.sessionId);
      if (!row && method === 'prepareFrame' && input.appId === undefined && stageFrames) {
        row = messageFrameFor?.(input);
        if (row) row.grant = gate.grantVersion(row.cardIdentity, 'card_iframe');
      }
      if (!row || !isDeepStrictEqual(row.scope, input.scope) || row.cardIdentity.cardRevision !== input.cardRevision ||
          String(row.revision) !== input.expectedRevision || !current(row))
        throw hostError('ST_STAGE_APP_STALE', '舞台来源或存档已变化');
      if (method === 'readWorldbook') {
        checkBinding();
        return { name: input.name, revision: String(row.revision), entries: readBoundWorldbook(input) };
      }
      return issueCardStage({ method, input, row, compiled: row.plan?.compiled, gate, stageFrames, dataRoot, checkBinding,
        current: () => current(row), valid: () => current(row), swipes: () => Array(row.messageIds.length).fill(0) });
    },
    panelResourceOwner(input, compatible) {
      const row = sessions.get(input.scope.sessionId);
      if (row && isDeepStrictEqual(row.scope, input.scope) && isDeepStrictEqual(row.cardIdentity, input.card) && current(row))
        return panelResourceGeneration(row, input, compatible);
    },
  };
}
