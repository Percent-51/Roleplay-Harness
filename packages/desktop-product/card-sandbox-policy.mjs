import { isDeepStrictEqual } from 'node:util';
import { hostError } from './batch1-02-host-support.mjs';
import { declaresMvuSubmit } from '../compatibility/st-shell-semantics.mjs';
import { indexPanelDeclarations } from './st-panel-declarations.mjs';
import { compileStShellCard } from '../compatibility/st-shell-session.mjs';
import { readLocalWorldbook, parseCleanRoomCard } from '../compatibility/clean-room-card-mapper.mjs';
import { resolveCardRuntimeFamily } from '../compatibility/clean-room-runtime-family.mjs';

export function declaredMvuVersion(card) {
  const parsed = parseCleanRoomCard(card);
  if (resolveCardRuntimeFamily(parsed.original) !== 'st-card') return null;
  const source = parsed.original.data ?? parsed.original.character ?? parsed.original;
  const book = readLocalWorldbook(source) ?? source.character_book;
  const versions = new Set();
  for (const row of Object.values(book?.entries ?? {})) if (declaresMvuSubmit(row)) {
    const markers = [...row.content.matchAll(/\bmvu_submit_update\/v(\d+)\b/g)];
    if (!markers.length) versions.add(1);
    for (const match of markers) versions.add(Number(match[1]));
  }
  const [version] = versions;
  if (versions.size !== 1 || ![1,2].includes(version)) return null;
  // Ask the compiler about competing dialects instead of guessing from card names.
  const compiled = compileStShellCard({input:card,cardUi:{iframe:false},slashCommands:{allowed:[]},
    authorScripts:{kind:'html-click-callback',enabled:false}});
  return compiled.mvu.core || compiled.dialect || compiled.sessionUpdates ? null : version;
}

export function stScriptDomains(compiled) {
  return indexPanelDeclarations(compiled).domains;
}

export const identityKey = card => JSON.stringify([card.workspaceId,card.runtimeId,card.workId,card.cardRevision]);
const scoped = card => ['sillytavern','agent-tavern'].includes(card.runtimeId);
const denied = () => hostError('CUSTOM_UI_CAPABILITY_DENIED','本卡能力未获准或已撤销');

// These decisions never enter the generic script bridge's capability set.
export const panelCapabilities = ['panel_dynamic_code', 'panel.generate'];
export function createSandboxPolicy(base, options, source) {
  const decisions = new Map(), projections = new Map();
  const versions = new Map(), refusals = new Map(), externalChoices = new Map();
  let config = options, revision = 0, generation = 0, closed = false;
  const workKey = card => JSON.stringify([card.workspaceId,card.runtimeId,card.workId]);
  const current = card => versions.get(workKey(card)) ?? generation;
  const touch = card => versions.set(workKey(card),++revision);
  const decision = (card,name) => decisions.get(identityKey(card))?.get(name) ?? refusals.get(workKey(card))?.get(name);
  // A denial follows the work. Permission to fetch public assets belongs to
  // one local card revision and never becomes a generic script capability.
  function chooseExternal(card, mode) {
    if (mode === 'follow') externalChoices.delete(workKey(card));
    else externalChoices.set(workKey(card), { revision: card.cardRevision, mode });
    touch(card);
  }
  function selectedMode(card) {
    const choice = externalChoices.get(workKey(card));
    if (choice && (choice.mode === 'restricted' || choice.revision === card.cardRevision)) return choice.mode;
    return 'follow';
  }
  // A workshop trial sees current restrictions, never a source card's positive grants.
  const resourceEpoch = card => source ? current(card) + ':' + source.gate.resourceEpoch(source.card) : String(current(card));
  const defaultMode = () => source ? source.gate.externalDefault() : config.externalAccess ?? 'standard';
  const sourceDenial = name => source && source.gate.deniedByUser(source.card, name);
  function resourceMode(card) {
    const override = selectedMode(card);
    return override === 'follow' ? defaultMode() : override;
  }
  function externalAccess(card) {
    const override = selectedMode(card);
    const blockedBy = !allowed(card, 'card_iframe') || sourceDenial('card_iframe') ? 'card_iframe'
      : deniedByUser(card, 'network_fetch') || sourceDenial('network_fetch') ? 'network_fetch'
      : deniedByUser(card, 'remote_script') || sourceDenial('remote_script') ? 'remote_script'
      : source?.gate.selectedMode(source.card) === 'restricted' ? 'external_access' : undefined;
    const effectiveMode = blockedBy ? 'restricted' : resourceMode(card);
    return { defaultMode: defaultMode(), override, effectiveMode, ...(blockedBy && { blockedBy }) };
  }
  function remember(row) {
    const key = identityKey(row.card);
    if (!decisions.has(key)) decisions.set(key,new Map());
    decisions.get(key).set(row.capability,row);
    const work = workKey(row.card);
    if (!refusals.has(work)) refusals.set(work,new Map());
    if (row.allow) refusals.get(work).delete(row.capability);
    else refusals.get(work).set(row.capability,row);
    touch(row.card);
  }
  const enabled = card => !closed && scoped(card) && config.defaultSandbox === true;
  // An authenticated, host-matched message frame is narrower than a card-wide
  // projection. Never register a whole workshop card as an ST display to use it.
  const compatibleFrame = card => enabled(card) && allowed(card, 'card_iframe') &&
    decision(card, 'panel_dynamic_code')?.allow !== false;
  const allowed = (card,name) => {
    if (closed) return false;
    if (name === 'card_iframe') {
      const explicit = base.isGranted(card,name); // validates all identity fields
      return explicit || (enabled(card) || card.runtimeId === 'sillytavern' && config.trustCardUi === true) &&
        decision(card,name)?.allow !== false;
    }
    const st = card.runtimeId === 'sillytavern';
    const display = st || projections.get(identityKey(card))?.st?.displayOnly === true;
    if (panelCapabilities.includes(name) || st && name === 'auto_send_message') {
      if (!(st || display && name === 'panel_dynamic_code') || !allowed(card,'card_iframe')) return false;
      if (name === 'panel.generate' && decision(card,'invoke_model')?.allow === false) return false;
      const selected = decision(card,name);
      if (selected) return selected.allow === true;
      return enabled(card) && (name === 'auto_send_message' ? config.autoSend === true :
        name === 'panel_dynamic_code' || config.panelGeneration === true);
    }
    if (name === 'network_fetch' && scoped(card) && (resourceMode(card) === 'restricted' || sourceDenial(name) ||
        source?.gate.selectedMode(source.card) === 'restricted' || deniedByUser(card, name))) return false;
    if (name === 'static_media' || name === 'remote_script') {
      if (scoped(card)) {
        const mode = externalAccess(card).effectiveMode;
        if (mode !== 'standard') return mode === 'public';
      }
      if (!allowed(card,'card_iframe') || decision(card,'network_fetch')?.allow === false) return false;
      if (name === 'static_media') return decision(card,'remote_script')?.allow !== false && (enabled(card) || base.isGranted(card,'network_fetch'));
      const row = decision(card,name), domains = projections.get(identityKey(card))?.domains;
      return !!domains?.length && (row ? row.allow === true && isDeepStrictEqual(row.domains,domains) : display && enabled(card));
    }
    return base.isGranted(card,name);
  };
  const deniedByUser = (card,name) => decision(card,name)?.allow === false;
  // A strict sandbox can require a frame and still have a separate refusal for the resource.
  function state(card, name, blockedBy) {
    if (allowed(card, name)) return 'allowed';
    const resource = name === 'remote_script' || name === 'static_media';
    const panel = panelCapabilities.includes(name) || (name === 'auto_send_message' && card.runtimeId === 'sillytavern');
    const missing = [];
    if ((resource || panel) && !allowed(card, 'card_iframe')) missing.push('card_iframe');
    if (resource && deniedByUser(card, 'network_fetch')) missing.push('network_fetch');
    if (name === 'static_media' && deniedByUser(card, 'remote_script')) missing.push('remote_script');
    if (resource && scoped(card)) {
      const access = externalAccess(card);
      if (access.effectiveMode === 'restricted' && (!access.blockedBy || access.blockedBy === 'external_access' ||
          sourceDenial(access.blockedBy))) {
        if (blockedBy) blockedBy[name] = access.blockedBy ?? 'external_access';
        return 'denied';
      }
    }
    if (name === 'panel.generate' && deniedByUser(card, 'invoke_model')) missing.push('invoke_model');
    if (blockedBy && missing.length) blockedBy[name] = missing[0];
    return deniedByUser(card, name) || missing.some(cause => deniedByUser(card, cause)) ? 'denied' : 'needsApproval';
  }
  function panelAuthorization(card) {
    const status = state(card,'panel.generate');
    if (status !== 'allowed') return status === 'denied' ? 'denied' : 'once';
    return decision(card,'panel.generate') ? 'card' : 'default';
  }
  function project(card) {
    const entry = projections.get(identityKey(card)), domains = entry?.domains ?? [];
    const blockedBy = {};
    const effective = name => state(card, name, blockedBy);
    const choice = decision(card, 'remote_script');
    const matches = choice && domains.length && (!choice.allow || isDeepStrictEqual(choice.domains, domains));
    const access = scoped(card) ? externalAccess(card) : undefined;
    return {defaultSandbox:enabled(card), ...(access && { externalAccess:access, resourceEpoch:resourceEpoch(card) }), remoteScriptDomains:[...domains], mvuVersion:entry?.st?.mvuVersion ?? null,
      ...(matches && { remoteScriptDecision: choice.allow }),
      ...(entry?.st && {sessionId:entry.st.sessionId,branchId:entry.st.branchId}),
      risks:{'panel.generate':'发送面板提示给主模型，可能产生费用',panel_dynamic_code:'允许在本卡隔离帧执行动态代码',
        'script.events':'读取获准消息与变量，更新当前楼变量',generateRaw:'可将获准范围的内容发送给主模型并产生费用',
        remote_script:'外部作者可更新代码并读取本面板已获准的数据',auto_send_message:'可能产生模型费用'},
      states:{card_iframe:effective('card_iframe'), static_media:effective('static_media'),
        ...(entry?.st?.displayOnly && { panel_dynamic_code:effective('panel_dynamic_code') }),
        ...(card.runtimeId === 'sillytavern' && { panel_dynamic_code:effective('panel_dynamic_code'),
          'panel.generate':effective('panel.generate') }),
        remote_script:domains.length || access?.effectiveMode === 'public' ? effective('remote_script') : 'unsupported',
        auto_send_message:effective('auto_send_message'), 'script.rollPool':entry?.st?.pool ?? 'unsupported',
        'mvu.submit_update':entry?.st?.mvu ?? 'unsupported', 'script.events':entry?.st?.events ?? 'unsupported',
        generateRaw:entry?.st?.generate ?? 'unsupported',
        credentials:'denied',otherWorks:'denied',filesystem:'denied',shell:'denied',unregisteredModules:'denied'},
      ...(Object.keys(blockedBy).length && { blockedBy }) };
  }
  return Object.freeze({ ...base, remember, enabled, project, deniedByUser, panelAuthorization, compatibleFrame,
    externalAccess, chooseExternal, selectedMode, externalDefault: defaultMode, resourceEpoch,
    configure(next) {
      const { externalAccess: before, ...previous } = config;
      const { externalAccess: after, ...updated } = next;
      const reset = !isDeepStrictEqual(previous, updated);
      if (reset || before !== after) { generation = ++revision; versions.clear(); }
      if (reset) projections.clear();
      config = next;
      return reset;
    },
    inspectWork(card, domains, displayOnly) {
      const prior = projections.get(identityKey(card));
      if (prior && !isDeepStrictEqual(prior.domains, domains))
        throw hostError('PLAY_ACTION_STALE', '作品的外链声明已变化，请重新核对版本。');
      if (!prior) projections.set(identityKey(card), { domains: [...domains], st: displayOnly ? { displayOnly: true } : undefined });
      return project(card);
    },
    register(card,domains,st) {
      const key = identityKey(card);
      if (!isDeepStrictEqual(domains, projections.get(key)?.domains)) touch(card);
      projections.set(key,{domains:[...domains],st});
      return project(card);
    },
    assertDomains(card,domains,allow) {
      const current = projections.get(identityKey(card))?.domains;
      if (!Array.isArray(domains) || allow && (!current?.length || !isDeepStrictEqual(domains,current)))
        throw hostError('CUSTOM_UI_CAPABILITY_DECISION','请重读此卡并核对全部远程脚本域名。');
    },
    resourceVersion(card,kind,url) {
      const passive = ['image','css','binary'].includes(kind);
      if (!allowed(card,passive?'static_media':'remote_script')) throw denied();
      const address = new URL(url);
      if (address.protocol !== 'https:' || address.username || address.password || address.port ||
          !passive && !(scoped(card) && externalAccess(card).effectiveMode === 'public') &&
          !projections.get(identityKey(card))?.domains.includes(address.hostname)) throw denied();
      return resourceEpoch(card);
    },
    bindScript({ card, handlers }) {
      if (!handlers?.network_fetch || !scoped(card)) return base.bindScript({ card, handlers });
      const version = resourceEpoch(card);
      function check() {
        if (version !== resourceEpoch(card) || !allowed(card, 'network_fetch')) throw denied();
      }
      return base.bindScript({ card, handlers: { ...handlers, async network_fetch(request) {
        check();
        const data = await handlers.network_fetch(request);
        check();
        return data;
      } } });
    },
    isGranted:allowed,
    assertGranted(card,name) { if (!allowed(card,name)) throw denied(); },
    grantVersion(card,name) {
      if (name === 'card_iframe') return allowed(card,name) ? current(card) : undefined;
      if (name === 'network_fetch' && !allowed(card,name)) return undefined;
      return base.grantVersion(card,name);
    },
    async close() { closed=true; projections.clear(); decisions.clear(); refusals.clear(); externalChoices.clear(); versions.clear(); await base.close(); },
  });
}
