import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { createLocalDecisions } from './local-card-consent.mjs';
import { createStShellHost02 } from './rph-0.2-st-shell-host.mjs';
import { versionIdentity } from './st-save-definition.mjs';
import { declaredMvuVersion } from './card-sandbox-policy.mjs';
import { ST_SLASH_COMMANDS, ST_SESSION_VARIABLE_COMMANDS } from '../compatibility/st-compat/slash-commands.mjs';
import { hostError } from './batch1-02-host-support.mjs';

// One compiler, grant policy and save owner for ST. The caller supplies the edition,
// storage root and admission check. A trial never receives a published save owner.
export async function createStPlayBinding({ dataRoot, workspaceId, originals, definitions, sourceVersionFor, cardIdentityFor,
  checkPlay, managing, external, deniedOnOpen = {}, backupStWork, engineConfigFor, personaFor, defaultPlayerName, writingPresets,
  stageFrames, panelGeneration, scriptGrants, readStPreferences, stShellModel, approveStMvu, approveStRollPool,
  stAuthorStateFor, stMvuSubmitUpdateFor, stAuthorScriptsFor, stSlashCommandsFor, stCardUiFor, stEjsFor, stEjsRenderer,
  stCardBridgeHandlers }) {
  let cardCapabilityGate;
  const poolDecisions = createLocalDecisions(join(dataRoot, 'rph-0.2', 'st-roll-pool-grants.json'));
  const sameWork = (a,b) => a.workspaceId === b.workspaceId && a.workId === b.workId && a.runtimeId === b.runtimeId;
  const uiIdentity = ({workspaceId,runtimeId,workId,cardRevision}) => ({workspaceId,runtimeId,workId,cardRevision});
  const poolState = async (card, resolveCard) => {
    const rows = await poolDecisions.read() ?? [];
    const identity = uiIdentity(card);
    if (cardCapabilityGate?.deniedByUser?.(identity,'card_iframe')) return 'denied';
    if (resolveCard && rows.some(row => sameWork(row.card,card))) card = await resolveCard();
    const match = rows.find(row => row.capability === 'script.rollPool' && isDeepStrictEqual(row.card,card));
    if (match?.allow === false) return 'denied';
    if (match?.version === 1) return 'allowed';
    if (deniedOnOpen.pool || rows.some(row => row.allow === false && sameWork(row.card,card))) return 'denied';
    return cardCapabilityGate?.enabled?.(identity) ? 'allowed' : 'needsApproval';
  };
  const rollPoolGranted = async card => await poolState(card) === 'allowed';
  const mvuDecisions = createLocalDecisions(join(dataRoot, 'rph-0.2', 'st-mvu-grants.json'));
  // Copy only restrictions when a player starts an isolated trial. Any new
  // approval must bind the compiled trial card, never the source or a sibling.
  const refused = (rows, card) => rows?.some(row => sameWork(row.card, card) && row.allow === false) === true;
  const sourceDenials = async card => ({
    mvu: refused(await mvuDecisions.read(), card), pool: refused(await poolDecisions.read(), card),
  });
  const mvuDenied = (rows, card) => refused(rows, card) ||
    (deniedOnOpen.mvu && !rows?.some(row => row.allow && isDeepStrictEqual(row.card, card)));
  // A work-level permission is for the edition a new game would use. A pinned
  // older session retains its own identity and cannot borrow this permission.
  const mvuCard = async input => {
    const { workId } = input;
    const version = await definitions.versionFor(workId);
    const identity = version ? { workspaceId, runtimeId: 'sillytavern', workId, cardRevision: versionIdentity(version) }
      : await cardIdentityFor(input);
    return { ...identity, sourceVersion: await sourceVersionFor(input) };
  };
  const mvuDecision = async (card,readDeclaredVersion) => {
    const stored = await mvuDecisions.read() ?? [];
    const match = stored.find(row => isDeepStrictEqual(row.card, card) && row.capability === 'mvu.submit_update');
    const denied = mvuDenied(stored, card);
    let version = denied ? null : match?.version ?? null;
    if (!match && !denied && cardCapabilityGate?.enabled?.(card)) {
      if (readDeclaredVersion) version = readDeclaredVersion();
      else {
        const current = await definitions.read(card.workId);
        if (current.version && versionIdentity(current.version) !== card.cardRevision)
          throw hostError('ST_MVU_CARD_STALE', '卡版本已变更，请重新读取并确认');
        version = declaredMvuVersion(current.card);
      }
    }
    return { card, capability:'mvu.submit_update', enabled:[1,2].includes(version), version };
  };
  const currentSubmitGrant = async ({ cardIdentity, capability, readDeclaredVersion }) => {
    if (capability !== 'mvu.submit_update') return;
    const source = await mvuCard(cardIdentity);
    if (source.cardRevision !== cardIdentity.cardRevision) return;
    const grant = await mvuDecision(source,readDeclaredVersion);
    if (grant.enabled) return { enabled:true, cardIdentity, version:grant.version };
  };
  const granted = async (input, capability) => cardCapabilityGate?.isGranted(input.cardIdentity ?? await cardIdentityFor(input), capability) === true;
  const sandboxProjection = async (row,compiled,{ readOnly = false } = {}) => {
    if (!cardCapabilityGate?.register) return;
    const card = row.cardIdentity, submit = compiled.mvuSubmitUpdate;
    const denied = submit && !submit.enabled && mvuDenied(await mvuDecisions.read(), card);
    const pool = row.ejsTemplates.enabled && await row.useOpenedSource() ? await poolState(card,row.rollPoolCard) :
      cardCapabilityGate.deniedByUser(card,'card_iframe') ? 'denied' : 'needsApproval';
    const script = await row.scripts?.states();
    const mvu = !submit ? 'unsupported' : submit.enabled ? 'allowed' : denied ? 'denied' : 'needsApproval';
    if (readOnly) return { states: { ...cardCapabilityGate.project(card).states, 'script.rollPool': pool,
      'mvu.submit_update': mvu, 'script.events': script?.events ?? 'unsupported', generateRaw: script?.generate ?? 'unsupported' } };
    return cardCapabilityGate.register(card,row.scriptDomains,{pool,...script,sessionId:row.scope.sessionId,branchId:row.scope.branchId,
      mvu, mvuVersion:submit?.enabled ? submit.version ?? 1 : null });
  };
  sandboxProjection.enabled = card => cardCapabilityGate?.enabled?.(card) === true;
  // Explicit disabled declarations prevent author-owned extension fields from self-authorizing.
  const stShell = external ? undefined : await createStShellHost02({ playMode: true, dataRoot, workspaceId, originals,
    engineConfigFor, personaFor, defaultPlayerName, writingPresets,
    definitions, sourceVersionFor, backupStWork,
    cardIdentityFor, rollPoolGranted, stageFrames, panelGeneration: panelGeneration && { ...panelGeneration,
      authorizationFor: card => cardCapabilityGate.panelAuthorization(card) },
    scriptGrants, sandboxProjection, openingGrantVersion: card => cardCapabilityGate?.grantVersion(card, 'card_iframe'),
    panelBookGrantVersion: card => cardCapabilityGate?.isGranted(card, 'panel_dynamic_code')
      ? cardCapabilityGate.grantVersion(card, 'card_iframe') : undefined,
    authorStateFor: stAuthorStateFor, mvuSubmitUpdateFor: stMvuSubmitUpdateFor ?? currentSubmitGrant,
    authorScriptsFor: stAuthorScriptsFor ?? (async input => ({ kind: 'html-click-callback', enabled: await granted(input, 'card_iframe') })),
    slashCommandsFor: stSlashCommandsFor ?? (async input => ({ allowed: await granted(input, 'auto_send_message')
      ? [...ST_SLASH_COMMANDS, ...ST_SESSION_VARIABLE_COMMANDS] : [] })),
    cardUiFor: stCardUiFor ?? (async input => ({ iframe: await granted(input, 'card_iframe') })),
    ejsFor: stEjsFor ?? (async input => await granted(input, 'card_iframe') ? { enabled: true } : undefined),
    ejsRenderer: stEjsRenderer, cardBridgeHandlers: stCardBridgeHandlers,
    readStPreferences, model: stShellModel ?? { generate: async () => { throw hostError('MODEL_NOT_CONFIGURED', '请供应 ST 卡模型端口'); } } });
  const grants = {
    ...(scriptGrants && stShell && { scriptOperation(method,input) {
      checkPlay(input);
      return stShell.scriptOperation(method,input);
    } }),
    async readStRollPoolGrant(input) {
      checkPlay(input);
      if (!stShell) throw hostError('PLAY_OPERATION_UNSUPPORTED', '仅同进程 ST 支持骰池授权');
      const card = await stShell.rollPoolCard(input);
      const enabled = await granted({cardIdentity:uiIdentity(card)},'card_iframe') && await rollPoolGranted(card);
      return { card, capability: 'script.rollPool', enabled, version: enabled ? 1 : null };
    },
    async decideStRollPoolGrant(input) {
      const { card, capability, allow, version, confirmation } = input;
      const current = await grants.readStRollPoolGrant(input);
      const stale = () => hostError('ST_ROLL_POOL_STALE', '卡片、分支或世界书已变更，请重新确认');
      if (!isDeepStrictEqual(card, current.card)) throw stale();
      if (capability !== current.capability || approveStRollPool?.({ kind: 'st-roll-pool', card, capability, allow, version, confirmation }) !== true)
        throw hostError('ST_ROLL_POOL_DENIED', '须由用户确认本档骰池权限');
      await poolDecisions.change(async (rows = []) => {
        checkPlay(input);
        if (!isDeepStrictEqual(card, await stShell.rollPoolCard(input))) throw stale();
        const value = rows.filter(row => ['workspaceId', 'runtimeId', 'workId', 'sessionId', 'branchId'].some(k => row.card[k] !== card[k]));
        value.push({ card, capability, version, allow });
        return { value };
      });
      return grants.readStRollPoolGrant(input);
    },
    async readStMvuGrant(input) {
      checkPlay(input);
      if (!stShell || stMvuSubmitUpdateFor) throw hostError('PLAY_OPERATION_UNSUPPORTED', '当前底座由外部授权端口管理');
      return mvuDecision(await mvuCard(input));
    },
    async decideStMvuGrant(input) {
      const { workId, card, capability, allow, version, confirmation } = input;
      const current = await grants.readStMvuGrant(input);
      if (!isDeepStrictEqual(card, current.card)) throw hostError('ST_MVU_CARD_STALE', '卡版本已变更，请重新读取并确认');
      if (capability !== current.capability || approveStMvu?.({ kind: 'st-mvu', card, capability, allow, version, confirmation }) !== true)
        throw hostError('ST_MVU_DENIED', '须由用户明确确认本版卡的变量提交权限');
      checkPlay(input);
      managing.add(workId);
      try {
        await mvuDecisions.change(async (rows = []) => {
          if (!isDeepStrictEqual(card, await mvuCard(input))) throw hostError('ST_MVU_CARD_STALE', '卡版本已变更，请重新确认');
          const value = rows.filter(row => row.card.workId !== workId || row.card.workspaceId !== workspaceId);
          value.push({ card, capability, version, allow });
          return { value };
        });
        // Recompile on the next read. In-flight commits recheck the durable decision before writing.
        await stShell.retireWork(workId);
        return mvuDecision(await mvuCard(input));
      } finally { managing.delete(workId); }
    },
  };
  return { stShell, grants, sourceDenials, bindGate(gate) { cardCapabilityGate = gate; } };
}
