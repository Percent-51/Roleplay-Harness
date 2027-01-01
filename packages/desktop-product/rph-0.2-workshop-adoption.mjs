import { fields, hostError, required } from './batch1-02-host-support.mjs';
import { importedAuthorState } from './at-card-import.mjs';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { normalizeAgentTavernIntake } from '../agent-tavern-runtime/card-intake.mjs';
import { validateLegacyCardRules } from '../agent-tavern-runtime/legacy-card-compat.mjs';
import { extractDeclaredFormulas } from '../agent-tavern-runtime/declared-formulas.mjs';
import { extractDeclaredOwners, naturalOwnersFor } from '../agent-tavern-runtime/declared-owners.mjs';
import { changedRuleGroups, normalizePack, validateRuleAdoption } from '../agent-tavern-runtime/pack.mjs';
import { previewWorkshopTriggers } from '../compatibility/workshop-semantics.mjs';

const atTarget = { runtimeId: 'agent-tavern' };
const switches = groups => ({ ...(groups.includes('formulas') && { declaredFormulas: 'on' }),
  ...(groups.includes('owners') && { declaredOwners: 'on' }) });

function intakeOptions(groups) {
  return {
    ...(groups.includes('authorState') && { authorState: { enabled: true } }),
    ...(groups.includes('workshopTriggers') && { workshopSemantics: { enabled: true,
      ...(groups.includes('joinRanges') && { repairSplitQuantifiers: true }) } }),
  };
}

// Only the exact combinations that compiled with an active opening receive a
// ticket. A bad optional declaration must not hide the ordinary rule choices.
function previewAuthorState(carrier, triggers, sign) {
  const operationId = randomUUID(), choices = [], unavailable = [];
  const combinations = [['authorState']];
  if (triggers) {
    combinations.push(['authorState', 'workshopTriggers']);
    if (triggers.joins) combinations.push(['authorState', 'workshopTriggers', 'joinRanges']);
  }
  for (const groups of combinations) {
    let scope;
    try {
      const { pack } = normalizeAgentTavernIntake({ input: carrier.input, id: 'at-rule-preview', ...intakeOptions(groups) });
      validateRuleAdoption(pack);
      scope = importedAuthorState(pack);
    } catch (error) {
      unavailable.push({ groups, code: error.code === 'AUTHOR_STATE_INVALID' ? error.code : 'AT_STATE_PREVIEW_UNAVAILABLE' });
      continue;
    }
    const { enabled, ...openings } = scope;
    if (!enabled) unavailable.push({ groups, code: 'AT_STATE_NO_OPENING' });
    else choices.push({ groups, proposalId: sign(groups, operationId), ...openings });
  }
  return { available: choices.length > 0, ...(choices.length && { operationId }), choices, unavailable };
}

/** Only this explicit author operation may publish a workshop candidate. */
export function createWorkshopAdoption02({ importer, runtimeIds, workingCards, readEditState, readProject, listedWorkIds, agentCardLibrary, creationReceipts,
  adoptAgentCard, updateAgentCard, adoptStDefinition, readStDefinitionHead, assertAccess, assertDraftReady, approve, enableAtRules = false }) {
  const adopted = new Map(), pending = new Map();
  const publishing = new Set(), unresolved = new Map();
  // A stop belongs to the saved copy, even when the author never reopened
  // the chat. Only a local read can retire an older ticket in a live chat.
  async function checkReview(scope, revision, target) {
    if (!workingCards?.pendingCheckpoint) return;
    const pending = await workingCards.pendingCheckpoint({ scope });
    assertAccess('original-read-export', scope);
    checkTarget(target);
    if (pending)
      throw hostError('WORKSHOP_EDIT_PENDING', '请先确认里程碑抽检或取消这次停顿，再采用');
    return { noCheckpointThrough: revision };
  }
  const unknownReceipt = () => Object.assign(hostError('WORKSHOP_ADOPTION_RECEIPT', '采用结果未核实，请核对正式版本'), { unknown: true });
  async function reconcileStAdoption(input) {
    fields(input, ['workId']);
    const workId = required(input.workId, 'workId'), scope = { runtimeId: 'sillytavern', workId };
    assertAccess('original-read-export', scope);
    const attempt = unresolved.get(workId);
    if (!attempt || !readStDefinitionHead) throw unknownReceipt();
    const head = await readStDefinitionHead({ workId });
    if (attempt !== unresolved.get(workId) || head?.revision !== attempt.expectedSourceRevision + 1 ||
        head.draftRevision !== attempt.expectedRevision || typeof head.version !== 'string' || !head.version) throw unknownReceipt();
    unresolved.delete(workId);
    return { ...scope, status: 'committed', mode: 'update', created: false,
      revision: head.revision, version: head.version, draftRevision: head.draftRevision };
  }
  async function updateSt({ source, expectedRevision, expectedSourceRevision }) {
    fields(source, ['kind', 'runtimeId', 'workId']);
    const workId = required(source.workId, 'workId'), scope = { runtimeId: 'sillytavern', workId };
    if (!adoptStDefinition || !assertDraftReady)
      throw hostError('WORKSHOP_ADOPTION_RUNTIME', '当前原作不支持就地更新，请另建作品');
    assertAccess('original-read-export', source);
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1)
      throw hostError('WORKSHOP_COPY_STALE', '请先保存并重新核对草稿修订');
    if (!Number.isSafeInteger(expectedSourceRevision) || expectedSourceRevision < 0)
      throw hostError('NATIVE_EDIT_CONFLICT', '请重新核对正式版本');
    if (unresolved.has(workId)) throw unknownReceipt();
    if (publishing.has(workId)) throw hostError('AGENT_BUSY', '正在采用该作品，请等待结果');
    publishing.add(workId);
    let attempted = false;
    try {
      const draft = await workingCards.readStored(scope);
      if (draft?.revision !== expectedRevision) throw hostError('WORKSHOP_COPY_STALE', '当前稿已变化，请重新读取后采用');
      if (!draft.stOrigin) throw hostError('NATIVE_EDIT_CONFLICT', '旧稿未绑定原作，可继续编辑或另建作品');
      const review = await checkReview(scope, draft.revision, scope.runtimeId);
      assertDraftReady(scope, review);
      attempted = true;
      const receipt = await adoptStDefinition({ workId, expectedRevision, expectedSourceRevision });
      if (receipt?.workId !== workId || receipt.draftRevision !== expectedRevision ||
          receipt.revision !== expectedSourceRevision + 1 || typeof receipt.version !== 'string' || !receipt.version ||
          typeof receipt.previousVersion !== 'string' || !receipt.previousVersion || receipt.previousVersion === receipt.version)
        throw unknownReceipt();
      const { revision, version, previousVersion, draftRevision } = receipt;
      return { ...scope, status: 'committed', mode: 'update', created: false, revision, version, previousVersion, draftRevision };
    } catch (error) {
      if (attempted && error?.unknown === true) unresolved.set(workId, { expectedRevision, expectedSourceRevision });
      throw error;
    } finally { publishing.delete(workId); }
  }
  const runtimeChoices = importer.runtimeChoices.filter(row => runtimeIds.includes(row.runtimeId));
  const atRulesEnabled = enableAtRules && runtimeChoices.some(row => row.runtimeId === atTarget.runtimeId);
  const ownerMode = process.env.RPH_AT_NATURAL_OWNERS;
  const signingKey = atRulesEnabled && randomBytes(32);
  const readNewCard = async projectId => {
    const project = await readProject({ projectId });
    if (!project.complete) throw hostError('WORKSHOP_CARD_INCOMPLETE', '请先逐块确认全部四块内容');
    return { scope: { runtimeId: 'sillytavern', workId: projectId }, card: project.card,
      revision: project.state.version, proposals: project.proposal ? [project.proposal] : [] };
  };
  const read = async source => {
    if (source?.kind === 'working-copy') {
      fields(source, ['kind', 'runtimeId', 'workId']); required(source.workId, 'workId');
      if (!['sillytavern', 'agent-tavern'].includes(source.runtimeId))
        throw hostError('WORKSHOP_ADOPTION_SOURCE', `工作副本采用尚不支持 ${source.runtimeId}`);
      assertAccess('original-read-export', source);
      const scope = { runtimeId: source.runtimeId, workId: source.workId };
      const current = await workingCards.read(scope);
      return current.generation ? readNewCard(scope.workId) : { ...current, scope };
    }
    if (source?.kind === 'edit-card') {
      fields(source, ['kind', 'sessionId']); required(source.sessionId, 'sessionId');
      return readEditState({ sessionId: source.sessionId });
    }
    if (source?.kind === 'project') {
      fields(source, ['kind', 'projectId']); required(source.projectId, 'projectId');
      return readNewCard(source.projectId);
    }
    throw hostError('WORKSHOP_ADOPTION_SOURCE', '请选择已保存的工作副本、改卡会话或新卡项目');
  };
  async function readRuleCarrier({ source, expectedRevision }) {
    if (!atRulesEnabled) throw hostError('AT_RULES_DISABLED', '本机未启用 AT 规则核对');
    if (source?.kind !== 'working-copy' || source.runtimeId !== 'sillytavern')
      throw hostError('AT_RULES_SOURCE', '请从已保存的 ST 原卡或工作副本另建');
    fields(source, ['kind', 'runtimeId', 'workId']);
    const scope = { runtimeId: source.runtimeId, workId: required(source.workId, 'workId') };
    const access = () => {
      assertAccess('original-read-export', scope); assertAccess('card-import', atTarget);
    };
    access();
    const current = await workingCards.read(scope);
    if (current.generation || current.proposals?.length) throw hostError('AT_RULES_SOURCE', '请先完成原卡并处理待审修改');
    if (current.revision !== expectedRevision) throw hostError('WORKSHOP_COPY_STALE', '当前稿已变化，请重新核对规则');
    const review = await checkReview(scope, current.revision, atTarget.runtimeId);
    const recheck = () => { access(); assertDraftReady?.(scope, review); };
    recheck();
    const carrier = await importer.atRuleSource({ ...current, scope });
    recheck();
    const { format, input, cover } = carrier;
    // An approval belongs to one exact carrier, not just a mutable filename or draft counter.
    const identity = createHmac('sha384', signingKey).update(JSON.stringify([scope, current.revision, format]))
      .update(format === 'json' ? JSON.stringify(input) : input).update(cover ?? '').digest('base64url');
    return { current: { ...current, scope }, carrier, identity, recheck };
  }
  async function readRules(request) {
    const { current, carrier, identity, recheck } = await readRuleCarrier(request);
    const { pack, sourceFamily, originalCard } = normalizeAgentTavernIntake({ input: carrier.input, id: 'at-rule-preview' });
    if (sourceFamily === 'native') throw hostError('AT_RULES_SOURCE', '原生 AT 作品请直接在原生工坊编辑');
    const owners = extractDeclaredOwners(pack);
    const natural = ownerMode !== '0' && owners.groups.length ? naturalOwnersFor(pack, owners) : undefined;
    if (ownerMode === '1' && natural) owners.natural = natural;
    const proposal = (groups, binding = owners.natural) => createHmac('sha384', signingKey).update(identity)
      .update(JSON.stringify([groups, groups.includes('owners') && binding])).digest('base64url');
    const stateProposal = (groups, operationId) => createHmac('sha384', signingKey).update(identity)
      .update(JSON.stringify(['authorState', operationId, groups])).digest('base64url');
    const checkDraft = async () => {
      const latest = workingCards.readStored ? await workingCards.readStored(current.scope) : await workingCards.read(current.scope);
      if ((latest?.revision ?? 0) !== current.revision) throw hostError('WORKSHOP_COPY_STALE', '当前稿已变化，请重新核对规则');
      recheck();
    };
    const beforeImport = async () => {
      // The importer has staged a private copy. Re-read the actual carrier,
      // then catch a concurrent save during reconstruction of its attachments.
      const fresh = await readRuleCarrier(request);
      if (fresh.identity !== identity) throw hostError('AT_RULES_STALE', '原件或所选规则已变化，请重新预览');
      await checkDraft();
    };
    return { current, carrier, proposal, stateProposal, recheck, checkDraft, beforeImport, pack, originalCard, owners, natural };
  }
  async function previewAtRules(input) {
    fields(input, ['source', 'expectedRevision', 'includeAuthorState']);
    const { includeAuthorState } = input;
    if (includeAuthorState !== undefined && typeof includeAuthorState !== 'boolean')
      throw hostError('HOST_02_INPUT', '请明确是否核对原状态更新');
    if (includeAuthorState && (typeof creationReceipts?.read !== 'function' || typeof creationReceipts.run !== 'function'))
      throw hostError('HOST_02_BINDING', '宿主未接入另建作品核账');
    const { current, pack, originalCard, owners, proposal, stateProposal, carrier, natural } = await readRules(input);
    const formulas = extractDeclaredFormulas(pack);
    const { rules, rejected, ownedFields } = formulas;
    const restrictions = [];
    for (const [label, openings] of [['普通', pack.openingStates], ['群聊', pack.groupOpeningStates]]) {
      for (const [i, state] of (openings ?? []).entries()) {
        if (!state) continue;
        const opening = { ...pack, ...state };
        const changed = changedRuleGroups(opening, { formulas, owners });
        for (const group of changed)
          restrictions.push({ group, reason: `${label}开场 ${i + 1} 的规则范围与原卡不同，暂不能启用。` });
        if (natural && !owners.natural && !changed.includes('owners') &&
            changedRuleGroups(opening, { owners: { ...owners, natural } }).length)
          restrictions.push({ group: 'natural', reason: `${label}开场 ${i + 1} 的人物身份或简称与原卡不同，仅可按全名核对。` });
      }
    }
    const available = ['formulas', 'owners'].filter(group => (group === 'formulas' ? rules.length : owners.groups.length)
      && !restrictions.some(row => row.group === group));
    if (available.length) normalizePack({ ...pack, ...switches(available) });
    const combinations = available.map(group => [group]);
    if (available.length === 2) {
      const personFields = new Set([...owners.groups, ...owners.rejected.filter(row => row.blocked)].flatMap(row => row.fields));
      const overlap = ownedFields.filter(field => personFields.has(field));
      if (overlap.length) restrictions.push({ group: 'both', reason: `两类规则都要管理 ${overlap.join('、')}，只能选一类。` });
      else combinations.push(available);
    }
    const triggers = previewWorkshopTriggers(pack.stCompatibility.worldbook);
    if (triggers) {
      // preserveLegacyCardRules keeps the original regex table only in this
      // dialect. The ordinary mapper's adapted table cannot prove it usable.
      const body = originalCard.data ?? originalCard.character ?? originalCard;
      const regexScripts = body.extensions?.regex_scripts ?? body.regex_scripts ?? [];
      try { validateLegacyCardRules({ ...pack.stCompatibility, regexScripts }); }
      catch (error) {
        if (error.code !== 'PACK_INVALID') throw error;
        restrictions.push({ group: 'workshopTriggers', reason: '原卡的正则表格式与工坊触发不兼容，请先核对原表。' });
      }
    }
    if (triggers && !restrictions.some(row => row.group === 'workshopTriggers')) {
      for (const groups of [[], ...combinations]) {
        combinations.push([...groups, 'workshopTriggers']);
        if (triggers.joins) combinations.push([...groups, 'workshopTriggers', 'joinRanges']);
      }
    }
    return { revision: current.revision, fieldCount: Object.keys(pack.stateSchema).length, ...(triggers && { triggers }),
      ...(includeAuthorState && { authorState: previewAuthorState(carrier, triggers, stateProposal) }),
      formulas: { rules, rejected, ownedFields }, owners, restrictions,
      ...(natural && !owners.natural && available.includes('owners') && !restrictions.some(r => r.group === 'natural') && { naturalVariant: {
        binding: natural, choices: combinations.filter(groups => groups.includes('owners'))
          .map(groups => ({ groups, proposalId: proposal(groups, natural) })),
      } }),
      choices: combinations.map(groups => ({ groups, proposalId: proposal(groups) })) };
  }
  function checkTarget(target) {
    assertAccess('card-import', { runtimeId: target });
    if (!runtimeChoices.some(row => row.runtimeId === target))
      throw hostError('WORKSHOP_ADOPTION_RUNTIME', `采用目标 ${target} 未支持或未部署`);
  }

  function checkSource(source) {
    if (source?.kind === 'project') {
      fields(source, ['kind', 'projectId']);
      // Match the guided project list's grants. Ownership also requires readProject below.
      const scope = { runtimeId: 'sillytavern', workId: required(source.projectId, 'projectId') };
      assertAccess('workshop', scope);
      assertAccess('original-read-export', scope);
      assertAccess('agents', { kind: 'workshop', ...scope });
    } else if (source?.kind === 'working-copy' && ['sillytavern', 'agent-tavern'].includes(source.runtimeId)) {
      fields(source, ['kind', 'runtimeId', 'workId']);
      required(source.workId, 'workId');
      assertAccess('original-read-export', source);
    } else throw hostError('WORKSHOP_ADOPTION_SOURCE', '另建操作号只适用于持久项目或工作副本');
  }

  // A receipt describes a past delivery. Authorize its original scope without
  // requiring the draft to still have that revision or a live approval ticket.
  async function creationBinding(input) {
    fields(input, ['operationId', 'source', 'targetRuntimeId', 'expectedRevision', 'expectedSourceRevision', 'mode', 'atRules']);
    const { operationId, source, expectedRevision, expectedSourceRevision, atRules } = input;
    if (input.mode !== undefined && input.mode !== 'create')
      throw hostError('WORKSHOP_ADOPTION_MODE', '另建操作号不能用于更新原作');
    if (typeof operationId !== 'string' || !operationId.trim()) throw hostError('OPERATION_ID', '请提供唯一操作编号');
    checkTarget(required(input.targetRuntimeId, 'targetRuntimeId'));
    checkSource(source);
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0)
      throw hostError('WORKSHOP_COPY_STALE', '请提供原草稿修订');
    if (expectedSourceRevision !== undefined && !(Number.isSafeInteger(expectedSourceRevision) && expectedSourceRevision >= 0))
      required(expectedSourceRevision, 'expectedSourceRevision');
    if (atRules !== undefined) {
      fields(atRules, ['groups', 'proposalId']);
      required(atRules.proposalId, 'proposalId');
      if (!Array.isArray(atRules.groups) || atRules.groups.some(group => typeof group !== 'string'))
        throw hostError('AT_RULES_STALE', '请选择已预览的规则');
    }
    if (typeof creationReceipts?.read !== 'function' || typeof creationReceipts.run !== 'function')
      throw hostError('HOST_02_BINDING', '宿主未接入另建作品核账');
    const binding = structuredClone({ ...input, mode: 'create' });
    // Restore and authenticate the real owner before looking up even an old receipt.
    // A queued first write must read afresh inside prepareAdoption, not use this snapshot.
    if (binding.source.kind === 'project') await readProject({ projectId: binding.source.projectId });
    return binding;
  }

  async function prepareAdoption(input, mode) {
    const target = input.targetRuntimeId;
    let checked;
    if (input.atRules !== undefined) {
      fields(input.atRules, ['groups', 'proposalId']);
      if (target !== atTarget.runtimeId || mode !== 'create' || input.expectedSourceRevision !== undefined)
        throw hostError('AT_RULES_TARGET', '已核对的规则只能另建 AT 作品');
      checked = await readRules(input);
      const { groups, proposalId } = input.atRules;
      if (!Array.isArray(groups)) throw hostError('AT_RULES_STALE', '请选择已预览的规则');
      // The selected ticket, not a client-supplied alias list, determines the binding.
      if (groups.includes('authorState')) {
        if (!input.operationId) throw hostError('OPERATION_ID', '请使用原状态预览返回的另建操作编号');
        if (checked.stateProposal(groups, input.operationId) !== proposalId)
          throw hostError('AT_RULES_STALE', '原件、操作编号或所选规则已变化，请重新预览');
      } else if (checked.proposal(groups) !== proposalId) {
        if (!groups.includes('owners') || !checked.natural || checked.proposal(groups, checked.natural) !== proposalId)
          throw hostError('AT_RULES_STALE', '原件或所选规则已变化，请重新预览');
        checked.owners.natural = checked.natural;
      }
      if (await approve({ sessionId: checked.current.scope.workId, proposalId }) !== true)
        throw hostError('AT_RULES_APPROVAL', '请重新确认本次规则选择');
      checked.recheck();
    }
    const current = checked?.current ?? await read(input.source);
    if (!checked && current.scope) {
      const review = input.source.kind === 'project' ? undefined : await checkReview(current.scope, current.revision, target);
      assertDraftReady?.(current.scope, review);
    }
    if (current.proposals?.length) throw hostError('WORKSHOP_EDIT_PENDING', '请先确认或拒绝剩余差异，再采用');
    if (current.revision !== input.expectedRevision) throw hostError('WORKSHOP_COPY_STALE', '当前稿已变化，请重新读取后采用');
    const nativeAt = current.scope?.runtimeId === 'agent-tavern';
    if (nativeAt && target !== 'agent-tavern')
      throw hostError('WORKSHOP_ADOPTION_RUNTIME', 'AT 原生作品不能无损转成 ST 卡，请选择 Agent-Tavern');
    const reviewed = nativeAt && (current.card.declaredFormulas === 'on' || current.card.declaredOwners === 'on' ||
      current.card.authorState?.enabled) && normalizePack(current.card);
    if (reviewed) validateRuleAdoption(reviewed, agentCardLibrary.readWork(current.scope.workId).pack);
    if (mode === 'update' && (!nativeAt || !updateAgentCard))
      throw hostError('WORKSHOP_ADOPTION_RUNTIME', '当前原作不支持就地更新，请另建作品');
    if ((mode === 'update' || input.expectedSourceRevision !== undefined) &&
        (current.sourceChanged || current.sourceRevision !== input.expectedSourceRevision || current.sourceRevision === undefined))
      throw hostError('NATIVE_EDIT_CONFLICT', '正式作品已变化或缺少来源修订，请重新核对差异');
    const execute = async creationOperation => {
      if (nativeAt) {
        // Recording an operation can yield between approval and creation.
        if (creationOperation && reviewed?.authorState?.enabled) {
          try { validateRuleAdoption(reviewed, agentCardLibrary.readWork(current.scope.workId).pack); }
          catch (error) { throw Object.assign(error, { beforeWrite: true }); }
        }
        // Native packs must not pass through the generic ST field mapper.
        const work = mode === 'update'
          ? await updateAgentCard({ workId: current.scope.workId, expectedRevision: input.expectedSourceRevision, pack: current.card })
          : agentCardLibrary.importCard({ runtimeId: target, input: current.card, naturalOwners: current.card.naturalOwners,
            workshopCreation: true, ...(creationOperation && { workId: creationOperation.importId, creationOperation }) });
        if (mode === 'create') await adoptAgentCard({ workId: work.workId, work: work.pack, directory: work.directory });
        return { status: 'committed', mode, runtimeId: target, workId: work.workId, title: work.pack.title,
          version: work.pack.version, revision: work.revision, sourceRevision: current.revision, created: mode === 'create' };
      }
      if (checked) {
        // Approval and recording an operation can both yield to a draft save.
        try { await checked.checkDraft(); }
        catch (error) { throw Object.assign(error, { beforeWrite: true }); }
      }
      const carrier = checked?.carrier ?? { format: 'json', input: current.card };
      const payload = carrier.format === 'json' ? { payload: carrier.input } : { base64: carrier.input.toString('base64') };
      if (checked) Object.assign(payload, intakeOptions(input.atRules.groups));
      const receipt = await importer.invoke('import', { runtimeId: target, format: carrier.format, ...payload },
        checked && { ...switches(input.atRules.groups), recheck: checked.beforeImport, cover: carrier.cover,
          ...(input.atRules.groups.includes('owners') && { naturalOwners: checked.owners.natural }) },
        { workshopCreation: true, ...(creationOperation && { creationOperation }) });
      if (receipt.status !== 'committed' || !receipt.workId)
        throw hostError('WORKSHOP_ADOPTION_RECEIPT', '采用未返回正式作品，请核对作品库');
      const work = target === 'agent-tavern' ? agentCardLibrary.readWork(receipt.workId) : undefined;
      return { ...receipt, mode, version: work?.pack.version ?? '1', revision: work?.revision ?? 'draft-0',
        sourceRevision: current.revision, created: true, ...(checked && { ruleGroups: input.atRules.groups }) };
    };
    return { current, execute };
  }

  function delivery(binding, { current, execute }) {
    return async creationOperation => {
      try {
        if (creationOperation?.operationId !== binding.operationId || !creationOperation.importId)
          throw hostError('HOST_02_BINDING', '另建操作缺少匹配的交付标识');
        checkTarget(binding.targetRuntimeId);
        checkSource(binding.source);
        const review = binding.source.kind === 'working-copy'
          ? await checkReview(current.scope, current.revision, binding.targetRuntimeId) : undefined;
        assertDraftReady?.(current.scope, review);
      } catch (error) {
        throw Object.assign(error, { beforeWrite: true });
      }
      return execute(creationOperation);
    };
  }

  return Object.freeze({ runtimeChoices, atRulesEnabled, previewAtRules, reconcileStAdoption,
    async listCardAdoptions(input) {
      fields(input, ['projectId']);
      const source = { kind: 'project', projectId: required(input.projectId, 'projectId') };
      checkSource(source);
      await readProject({ projectId: source.projectId });
      if (!creationReceipts?.listProject || !listedWorkIds)
        throw hostError('HOST_02_BINDING', '当前版本未接入项目采用记录');
      const rows = await creationReceipts.listProject(source.projectId);
      const visible = new Map();
      for (const { runtimeId } of runtimeChoices) {
        if (!rows.some(row => row.targetRuntimeId === runtimeId)) continue;
        try {
          checkTarget(runtimeId);
          visible.set(runtimeId, await listedWorkIds(runtimeId));
        } catch (error) {
          if (error.code !== 'HOST_02_ACCESS') throw error;
        }
      }
      checkSource(source);
      return rows.filter(({ targetRuntimeId, workId }) => visible.has(targetRuntimeId) &&
        (workId === undefined || visible.get(targetRuntimeId).has(workId)));
    },
    async readCardAdoption(input) {
      const binding = await creationBinding(input);
      return creationReceipts.read(binding);
    },
    async adoptCard(input) {
      // Keep one selection through async approval, journalling and delivery.
      // No-ID callers otherwise retain a mutable reference to the selected groups.
      if (input?.atRules !== undefined) input = structuredClone(input);
      if (input && Object.hasOwn(input, 'operationId')) {
        const binding = await creationBinding(input);
        return creationReceipts.run(binding, async () => delivery(binding, await prepareAdoption(binding, 'create')));
      }
      fields(input, ['source', 'targetRuntimeId', 'expectedRevision', 'expectedSourceRevision', 'mode', 'atRules']);
      const target = required(input.targetRuntimeId, 'targetRuntimeId');
      const mode = input.mode ?? 'create';
      if (!['create', 'update'].includes(mode)) throw hostError('WORKSHOP_ADOPTION_MODE', '请选择另建作品或更新原作');
      checkTarget(target);
      if (mode === 'update' && input.atRules === undefined && target === 'sillytavern' &&
          input.source?.kind === 'working-copy' && input.source.runtimeId === target) return updateSt(input);
      const { current, execute } = await prepareAdoption(input, mode);
      const identity = current.scope ? [current.scope.runtimeId, current.scope.workId] : [input.source.sessionId];
      const key = JSON.stringify([mode, ...identity, current.revision, current.sourceRevision, target, input.atRules?.proposalId]);
      if (mode === 'create' && adopted.has(key)) return { ...adopted.get(key), created: false };
      if (pending.has(key)) return { ...await pending.get(key), created: false };
      // Keep the no-ID entry point's original in-process deduplication and receipt shape.
      // The host ID is assigned only to the winning project creation, never to an update.
      const create = async () => {
        if (mode !== 'create' || input.source.kind !== 'project' || !creationReceipts?.run) return execute();
        const binding = { ...input, operationId: randomUUID() };
        const { operationId, state, ...receipt } = await creationReceipts.run(binding,
          async () => delivery(binding, { current, execute }));
        return receipt;
      };
      const task = create().then(result => {
        if (mode === 'create') adopted.set(key, result);
        return result;
      });
      pending.set(key, task);
      try { return await task; } finally { pending.delete(key); }
    },
  });
}
