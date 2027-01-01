import { editingError } from '../fields.mjs';
import { createNativeOperationOutcome } from './outcome.mjs';
import { NATIVE_OPERATION_IDS } from './service.mjs';
import { createStRegexOperationController } from './st-regex-owner.mjs';
import { createStWorldbookBindingController } from './st-worldbook-binding/owner.mjs';
import { createStScopedActionController } from './st-scoped-owner.mjs';

/** Compose same-child resource captures with a trusted original browser consumer. */
export function createStNativeOperationOwner({ account, editor, readApprovedResources, getBrowserOwner, assertAuthorized } = {}) {
  if (typeof account?.captureResource !== 'function' || typeof account?.commitResource !== 'function'
    || typeof editor !== 'function' && typeof editor?.read !== 'function' || typeof readApprovedResources !== 'function'
    || typeof assertAuthorized !== 'function') throw new TypeError('same-child account, original editor, approved resources and authority required');
  const outcomes = createNativeOperationOutcome();
  const editorFor = context => typeof editor === 'function' ? editor(context.request) : editor;
  const settingsScope = scope => ({ ...scope, kind: 'settings', workId: null, sessionId: null });
  const current = (scope, context, operation, phase) => {
    if (!context?.request || assertAuthorized({ request: context.request, scope, operation, phase }) !== true) throw editingError('NATIVE_OPERATION_PERMISSION', '原ST操作权限未批准');
    if (phase.startsWith('worldbook-binding-') && assertAuthorized({ request: context.request, scope, operation,
      resource: { kind: 'worldbook-global-binding' }, phase }) !== true) throw editingError('NATIVE_OPERATION_PERMISSION', '原全局世界书绑定权限未批准');
    context.assertAuthorized?.(phase); return true;
  };
  const regexController = createStRegexOperationController({ account, editorFor, current, outcomes });
  const bindingController = createStWorldbookBindingController({ account, editorFor, current, outcomes });
  const scopedController = createStScopedActionController({ account, editorFor, current, outcomes });
  return Object.freeze({
    contract: 'st-native-operation-owner@1',
    async captureOperations(scope, context) {
      current(scope, context, 'readOperations', 'capture');
      const savedScope = settingsScope(scope), settings = await account.captureResource(context.request, { scope: savedScope, resource: { kind: 'settings' } });
      const approved = await readApprovedResources(context.request, scope);
      if (!Array.isArray(approved)) throw editingError('NATIVE_OPERATION_OWNER', '原批准资源列表无效');
      const resources = [], targets = [];
      for (const resource of approved) {
        const capture = await account.captureResource(context.request, { scope: savedScope, resource });
        resources.push({ resource, capture });
        if (resource.kind === 'preset') targets.push({ kind: 'preset', label: resource.name, key: { resource, capture } });
        if (resource.kind === 'worldbook') {
          if (!capture.native?.entries || typeof capture.native.entries !== 'object') throw editingError('NATIVE_OPERATION_OWNER', '原世界书没有完整entries');
          for (const [uid, entry] of Object.entries(capture.native.entries)) targets.push({ kind: 'worldbook-entry',
            label: typeof entry.comment === 'string' && entry.comment ? entry.comment : `${resource.name} #${uid}`,
            storedEnabled: entry.disable !== true,
            key: { resource, capture, uid } });
        }
      }
      const browser = typeof getBrowserOwner === 'function' ? await getBrowserOwner({ scope, request: context.request }) : null;
      const bindingAuthorized = scope.kind === 'settings' && scope.workId === null && scope.sessionId === null
        && assertAuthorized({ request: context.request, scope, operation: 'setWorldbookEnabled', resource: { kind: 'worldbook-global-binding' }, phase: 'binding-catalog' }) === true;
      const binding = await bindingController.captureOperations({ scope, context, settings, savedScope, resources, browser, bindingAuthorized });
      if (binding) targets.push(...binding.targets);
      const regex = await regexController.captureOperations({ scope, context, settings, savedScope, resources, browser });
      if (regex) targets.push(...regex.targets);
      const canGrant = ['grantScopedRegex','settings','card'].every(operation => assertAuthorized({ request: context.request, scope, operation, phase: 'scoped-catalog' }) === true);
      const scoped = canGrant ? await scopedController.capture({ scope, context, settings, savedScope, browser }) : null;
      const operations = Object.fromEntries(NATIVE_OPERATION_IDS.map(id => [id, false]));
      operations.selectPreset = scope.kind === 'settings' && targets.some(row => row.kind === 'preset') && browser?.capabilities?.selectPreset === true;
      operations.setWorldbookEnabled = scope.kind === 'settings' && (targets.some(row => row.kind === 'worldbook-entry') && browser?.capabilities?.setWorldbookEnabled === true || !!binding?.targets.length);
      operations.grantScopedRegex = !!scoped;
      operations.reloadPreview = scope.kind === 'card' && browser?.capabilities?.reloadPreview === true;
      operations.setRegexEnabled = regex?.enabled === true;
      const witness = Object.freeze({ assertCurrent(nextContext = context) {
        current(scope, nextContext, 'witness', 'witness');
        if (nextContext.principal !== undefined && context.principal !== nextContext.principal) throw editingError('NATIVE_OPERATION_PERMISSION', '原操作目录主体已变化');
        account.assertResourceCurrent(nextContext.request, { scope: savedScope, capture: settings });
        for (const row of resources) account.assertResourceCurrent(nextContext.request, { scope: savedScope, capture: row.capture });
        browser?.assertCurrent?.(scope);
        regex?.assertCurrent(nextContext);
        binding?.assertCurrent(nextContext);
        scoped?.verify(nextContext);
        return true;
      } });
      return { witness, operations, targets, context: { settings, savedScope, browser, regex, binding, scoped } };
    },
    async operate({ scope, operationId, operation, targets, capture, assertCurrent }, context) {
      current(scope, context, operation.id, 'operate'); assertCurrent();
      const { browser, settings, savedScope, regex, binding, scoped } = capture.context;
      if (!browser) throw editingError('NATIVE_OPERATION_UNAVAILABLE', '当前原生文档操作owner未接');
      if (operation.id === 'grantScopedRegex') {
        const planned = scopedController.prepare({ scope, context, capture: scoped, enabled: operation.enabled, savedScope });
        if (planned.noOp) return { committed: false, applied: false, requiresReopen: false, current: await editorFor(context).read(scope) };
        try {
          const result = await browser.withCommitOwner({ scope, operationId, saveAndReadBack: planned.saveAndReadBack,
            commitWorldbookAndReadBack() { throw editingError('NATIVE_OPERATION_TARGET', '单卡许可不可写世界书'); } },
          runtime => runtime.grantScopedRegex({ scope, enabled: operation.enabled }));
          return { committed: result.committed === true, applied: result.applied === true, requiresReopen: result.requiresReopen === true,
            current: result.current ?? await editorFor(context).read(scope) };
        } catch (error) { outcomes.inherit(error, account); outcomes.inherit(error, browser); if (planned.readCommitted()) outcomes.markCommitted(error); throw error; }
      }
      if (operation.id === 'setWorldbookEnabled' && targets[0]?.key?.worldbookBinding) {
        const planned = bindingController.prepareOperation({ scope, context, operation, targets, binding, savedScope, assertCurrent });
        if (planned.noOp) return { committed: false, applied: false, requiresReopen: false, current: await editorFor(context).read(scope) };
        if (typeof browser.withCommitOwner !== 'function') throw editingError('NATIVE_OPERATION_UNAVAILABLE', '当前原文档没有可信同笔提交接口');
        try {
          const result = await browser.withCommitOwner({ scope, operationId, saveAndReadBack: planned.saveAndReadBack,
            commitWorldbookAndReadBack() { throw editingError('NATIVE_OPERATION_TARGET', '全局绑定不可写世界书文件'); } },
          runtime => runtime.setWorldbookEnabled({ scope, target: planned.target, enabled: operation.enabled }));
          return { committed: result.committed === true, applied: result.applied === true, requiresReopen: result.requiresReopen === true,
            current: result.current ?? await editorFor(context).read(scope) };
        } catch (error) { outcomes.inherit(error, account); outcomes.inherit(error, browser); if (planned.readCommitted()) outcomes.markCommitted(error); throw error; }
      }
      if (operation.id === 'setRegexEnabled') {
        const planned = regexController.prepareOperation({ scope, context, operation, targets, regex, savedScope, assertCurrent });
        if (planned.noOp) return { committed: false, applied: false, requiresReopen: false, current: await editorFor(context).read(scope) };
        if (typeof browser.withCommitOwner !== 'function') throw editingError('NATIVE_OPERATION_UNAVAILABLE', '当前原文档没有可信同笔提交接口');
        try {
          const result = await browser.withCommitOwner({ scope, operationId,
            saveAndReadBack: planned.saveAndReadBack, commitWorldbookAndReadBack() { throw editingError('NATIVE_OPERATION_TARGET', 'Regex操作不可提交世界书'); },
            commitCardAndReadBack: planned.commitCardAndReadBack, commitPresetAndReadBack: planned.commitPresetAndReadBack },
          runtime => runtime.setRegexEnabled({ scope, target: planned.target, enabled: operation.enabled }));
          return { committed: result.committed === true, applied: result.applied === true, requiresReopen: result.requiresReopen === true,
            current: result.current ?? await editorFor(context).read(scope) };
        } catch (error) { outcomes.inherit(error, account); outcomes.inherit(error, browser); if (planned.readCommitted()) outcomes.markCommitted(error); throw error; }
      }
      let lastReceipt = null, committing = false, attempted = false;
      const beginCommit = () => {
        if (committing || attempted) throw editingError('NATIVE_OPERATION_COMMIT_REUSE', '同原生操作不能重复提交');
        committing = true; attempted = true;
      };
      const saveAndReadBack = async input => {
        beginCommit();
        current(scope, context, operation.id, 'before-settings-commit');
        const result = await account.commitResource(context.request, { scope: savedScope, capture: settings, native: input.native });
        try { const dto = await editorFor(context).read(scope); lastReceipt = { committed: result.committed, current: dto }; return lastReceipt; }
        catch (error) { if (result.committed) outcomes.markCommitted(error); throw error; }
      };
      const commitWorldbookAndReadBack = async input => {
        beginCommit();
        const key = targets[0]?.key;
        if (!key || key.resource.kind !== 'worldbook' || input.target.name !== key.resource.name || String(input.target.uid) !== key.uid) throw editingError('NATIVE_OPERATION_TARGET', '原世界书写入目标不符');
        current(scope, context, operation.id, 'before-worldbook-commit');
        const result = await account.commitResource(context.request, { scope: savedScope, capture: key.capture, native: input.native });
        try { const dto = await editorFor(context).read(scope); lastReceipt = { committed: result.committed, current: dto }; return lastReceipt; }
        catch (error) { if (result.committed) outcomes.markCommitted(error); throw error; }
      };
      // The trusted bridge must bind these functions to only this same-document operation.
      // JSON cannot register callbacks, leases or grant an execution document.
      if (typeof browser.withCommitOwner !== 'function') throw editingError('NATIVE_OPERATION_UNAVAILABLE', '当前原文档没有可信同笔提交接口');
      try {
        const result = await browser.withCommitOwner({ scope, operationId, saveAndReadBack, commitWorldbookAndReadBack }, async runtime => {
          if (operation.id === 'selectPreset') {
            const key = targets[0]?.key;
            if (targets.length !== 1 || key?.resource.kind !== 'preset') throw editingError('NATIVE_OPERATION_TARGET', '原预设目标无效');
            return runtime.executePreset({ scope, expectedRevision: settings, target: { apiId: key.resource.apiId, name: key.resource.name } });
          }
          if (operation.id === 'setWorldbookEnabled') {
            const key = targets[0]?.key;
            if (targets.length !== 1 || key?.resource.kind !== 'worldbook') throw editingError('NATIVE_OPERATION_TARGET', '原世界书目标无效');
            return runtime.setWorldbookEnabled({ scope, expectedRevision: key.capture,
              target: { kind: 'worldbook-entry', name: key.resource.name, uid: key.uid }, enabled: operation.enabled });
          }
          if (operation.id === 'grantScopedRegex') return runtime.grantScopedRegex({ scope, expectedRevision: settings, enabled: operation.enabled });
          if (operation.id === 'reloadPreview') return runtime.reloadPreview({ scope });
          throw editingError('NATIVE_OPERATION_UNAVAILABLE', '本ST原操作未接');
        });
        return { committed: result.committed === true, applied: result.applied === true, requiresReopen: result.requiresReopen === true,
          current: result.current ?? lastReceipt?.current ?? await editorFor(context).read(scope) };
      } catch (error) { outcomes.inherit(error, account); outcomes.inherit(error, browser); if (lastReceipt?.committed) outcomes.markCommitted(error); throw error; }
    },
    isCommittedFailure: outcomes.isCommittedFailure, isAppliedFailure: outcomes.isAppliedFailure, isUnknownFailure: outcomes.isUnknownFailure,
  });
}
