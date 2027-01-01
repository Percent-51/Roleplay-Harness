import { exportOriginalCardJson, exportOriginalPresetJson, exportOriginalCardPng,
  importOriginalCardJson, importOriginalCardPng } from './rph-0.2-card-codec.mjs';
import { isDeepStrictEqual } from 'node:util';
import { authorize, dependency, fields, hostError, object, privateCall, required } from './batch1-02-host-support.mjs';

function cardScope(input) {
  fields(input, ['runtimeId', 'workId']);
  if (input.runtimeId !== 'sillytavern') throw hostError('ORIGINAL_HOST_RUNTIME', '传统角色卡统一使用 SillyTavern');
  return Object.freeze({ runtimeId: input.runtimeId, workId: required(input.workId, 'workId') });
}
// Round-trip through the codec both validates the JSON-only payload and rejects explicit credential keys.
const copyCard = value => importOriginalCardJson(exportOriginalCardJson(value));

export function createOriginalCardWorkshopHost({ assertAccess, readOriginal, saveWorkingCopy, cardBrowser, cardInspection, deliverDownload, onDiagnostic } = {}) {
  dependency(assertAccess, '原卡授权'); dependency(readOriginal, '完整原卡只读读取器'); dependency(deliverDownload, '受控下载交付');
  const originals = new Map();
  const key = scope => JSON.stringify([scope.runtimeId, scope.workId]);
  let retired = false;
  const check = () => { if (retired) throw hostError('HOST_02_RETIRED', '原卡宿主绑定已撤销'); };
  const service = Object.freeze({
    ...(cardInspection ? Object.fromEntries(['inspectCard', 'readBlock', 'previewCard', 'writeBlocks', 'undoBlocks'].map(method => [method, async input => {
      check(); const scope = input.scope ? cardScope(input.scope) : { runtimeId: 'sillytavern', workId: null };
      await authorize(assertAccess, scope, onDiagnostic); check();
      const result = await cardInspection[method](input.scope ? { ...input, scope } : input);
      check(); return result;
    }])) : {}),
    ...(cardBrowser ? Object.fromEntries([['readContents', 'read'], ['saveContents', 'save'], ['undoContents', 'undo']].map(([method, operation]) => [method, async input => {
      fields(input, method === 'readContents' ? ['scope'] : method === 'saveContents' ? ['scope', 'expectedRevision', 'changes', 'appendWorldbook'] : ['scope', 'expectedRevision']);
      check(); const scope = cardScope(input.scope); await authorize(assertAccess, scope, onDiagnostic); check();
      const result = await cardBrowser[operation](operation === 'read' ? scope : { ...input, scope });
      check(); return result;
    }])) : {}),
    async read(input) {
      check(); const scope = cardScope(input); await authorize(assertAccess, scope, onDiagnostic); check();
      const original = await privateCall(() => readOriginal(scope), 'ORIGINAL_HOST_READ', '完整原卡读取失败，请在宿主检查来源', onDiagnostic);
      check(); await authorize(assertAccess, scope, onDiagnostic); check();
      if (!object(original)) throw hostError('ORIGINAL_HOST_PAYLOAD', '读取器未提供完整原卡');
      const card = copyCard(original.card);
      if (original.preset !== undefined && scope.runtimeId !== 'sillytavern')
        throw hostError('ORIGINAL_HOST_PRESET', '独立预设只用于 SillyTavern');
      const preset = original.preset === undefined ? undefined : copyCard(original.preset);
      if (original.pngBytes !== undefined && !(original.pngBytes instanceof Uint8Array))
        throw hostError('ORIGINAL_HOST_PNG', '原卡 PNG 必须由 Node 提供字节');
      const pngBytes = original.pngBytes === undefined ? undefined : Buffer.from(original.pngBytes);
      if (pngBytes && !isDeepStrictEqual(importOriginalCardPng(pngBytes), card))
        throw hostError('ORIGINAL_HOST_PNG', 'PNG 载荷与完整原卡不是同一来源');
      originals.set(key(scope), { pngBytes, presetAvailable: preset !== undefined,
        source: { card: copyCard(card), ...(preset === undefined ? {} : { preset: copyCard(preset) }),
          ...(original.stOrigin && { stOrigin: original.stOrigin }) } });
      return { card, ...(preset === undefined ? {} : { preset }), pngAvailable: pngBytes !== undefined,
        ...(saveWorkingCopy ? { revision: original.revision ?? 0 } : {}) };
    },
    ...(saveWorkingCopy ? { async save(input) {
      fields(input, ['scope', 'snapshot', 'expectedRevision']); check();
      const scope = cardScope(input.scope);
      await authorize(assertAccess, scope, onDiagnostic); check();
      const original = originals.get(key(scope));
      if (!original) throw hostError('ORIGINAL_HOST_READ_REQUIRED', '请先读取当前完整原卡');
      fields(input.snapshot, ['runtimeId', 'revision', 'card', 'preset']);
      if (input.snapshot.runtimeId !== scope.runtimeId || !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0)
        throw hostError('WORKSHOP_COPY_INPUT', '保存须提供同一作品快照与已读取版本');
      if (input.snapshot.preset !== undefined && !original.presetAvailable)
        throw hostError('ORIGINAL_HOST_PRESET', '尚未读取独立预设');
      const snapshot = { card: copyCard(input.snapshot.card),
        ...(input.snapshot.preset === undefined ? {} : { preset: copyCard(input.snapshot.preset) }) };
      check();
      // The first receipt compares with the source already read by this host, not client
      // metadata or a second library read. Later receipts use the stored working copy.
      const receipt = await saveWorkingCopy({ scope, snapshot, expectedRevision: input.expectedRevision,
        ...(input.expectedRevision === 0 ? { initialSource: original.source } : {}) });
      if (receipt?.saved !== true || !Number.isSafeInteger(receipt.revision))
        throw hostError('WORKSHOP_COPY_SAVE', '宿主未确认工作副本保存');
      return { saved: true, revision: receipt.revision, ...(receipt.changes ? { changes: receipt.changes } : {}) };
    } } : {}),
    async export(input) {
      fields(input, ['scope', 'snapshot', 'format', 'target']); check();
      const scope = cardScope(input.scope);
      await authorize(assertAccess, scope, onDiagnostic); check();
      const original = originals.get(key(scope));
      if (!original) throw hostError('ORIGINAL_HOST_READ_REQUIRED', '请先读取当前完整原卡');
      fields(input.snapshot, ['runtimeId', 'revision', 'card', 'preset']);
      if (input.snapshot.runtimeId !== undefined && input.snapshot.runtimeId !== scope.runtimeId)
        throw hostError('ORIGINAL_HOST_SCOPE', '草稿底座与当前原卡不一致');
      const { snapshot, target, format } = input;
      if (!['card', 'preset'].includes(target) || !['json', 'png'].includes(format))
        throw hostError('ORIGINAL_HOST_EXPORT', '请选择原卡或独立预设及 JSON／PNG 格式');
      let bytes;
      if (target === 'preset') {
        if (scope.runtimeId !== 'sillytavern' || format !== 'json' || !original.presetAvailable)
          throw hostError('ORIGINAL_HOST_PRESET', '仅已读取的 ST 独立预设可单独导出 JSON');
        bytes = exportOriginalPresetJson(snapshot.preset);
      } else if (format === 'json') bytes = exportOriginalCardJson(snapshot.card);
      else {
        if (!original.pngBytes) throw hostError('ORIGINAL_HOST_PNG', '当前原卡未供应 PNG');
        bytes = exportOriginalCardPng(original.pngBytes, snapshot.card);
      }
      check(); await authorize(assertAccess, scope, onDiagnostic); check();
      const receipt = await privateCall(() => deliverDownload({ scope, bytes, format, target,
        filename: `original-${target}.${format}`, contentType: format === 'png' ? 'image/png' : 'application/json' }),
      'ORIGINAL_HOST_DOWNLOAD', '原卡下载交付失败，草稿仍可继续使用', onDiagnostic);
      if (receipt?.delivered !== true) throw hostError('ORIGINAL_HOST_DOWNLOAD', '宿主尚未确认下载交付');
      // Never pass through a callback's file path, credential or arbitrary metadata.
      return { delivered: true, ...(typeof receipt.downloadId === 'string' && /^[\w-]{1,128}$/.test(receipt.downloadId)
        ? { downloadId: receipt.downloadId } : {}) };
    },
  });
  return Object.freeze({ service, retire() { retired = true; originals.clear(); } });
}
