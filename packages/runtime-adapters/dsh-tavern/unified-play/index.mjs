import { createDshTavernAdapter } from '../index.mjs';
import { createManagedDshTavernService } from '../managed-service.mjs';
import { createPlayTransport } from './transport.mjs';
import { createPlayAdapter } from './adapter.mjs';
import { createPlayJournal } from './journal.mjs';
import { createOfficialFrameRenderer } from './renderer.mjs';
import { join } from 'node:path';
import { runtimeError } from '../adapter.mjs';

/** Cold-only candidate factory. The stable old entry and callers are untouched. */
export function createUnifiedDshTavernAdapter(options = {}) {
  const service = options.service ?? createManagedDshTavernService(options);
  const legacy = options.legacy ?? createDshTavernAdapter({ ...options, service });
  const journal = options.journal ?? createPlayJournal({ controlRoot: join(options.instanceRoot, 'control', 'unified-play') });
  const runtime = options.runtime ?? createPlayTransport({ service, sourceRoot: options.sourceRoot, request: options.request });
  const renderer = options.renderer ?? (options.unifiedNativeReady === true ? createOfficialFrameRenderer({ transport: runtime, service, nativeStory: options.nativeStory === true }) : null);
  let legacyActive = false, legacyOperating = false;
  const play = createPlayAdapter({ runtime, renderer, journal, onDiagnostic: options.onDiagnostic, async assertLegacyIdle() {
    if (legacyActive || legacyOperating) throw runtimeError('DSHT_VIEW_ACTIVE', '旧原生界面尚未保存关闭');
  } });
  const facade = { ...legacy, ...Object.fromEntries(Object.entries(play).filter(([key]) => key.startsWith('play'))) };
  facade.listSessions = async input => {
    const rows = await legacy.listSessions(input);
    const binding = await journal.readBinding();
    if (binding?.pendingOpening !== true || binding.closed === true || binding.workId !== input.workId
      || typeof binding.sessionId !== 'string' || !binding.sessionId
      || rows.some(row => row.sessionId === binding.sessionId)) return rows;
    return [...rows, { workId: binding.workId, sessionId: binding.sessionId,
      title: '未完成开场（可继续或放弃）', pendingOpening: true }];
  };
  facade.getStatus = async () => ({ ...await legacy.getStatus(), unifiedPlay: (await play.playStatus()).unifiedPlay });
  for (const method of ['open', 'openManager']) {
    facade[method] = async (...args) => {
      await play.assertIdle();
      legacyOperating = true;
      // Reserve even when a reply is lost; only the original explicit close
      // can release it. Do not treat HTTP failure as no native activity.
      const previous = legacyActive;
      legacyActive = true;
      try { return await legacy[method](...args); }
      catch (error) {
        if (!previous && ['DSHT_INPUT', 'DSHT_WORK_NOT_FOUND', 'DSHT_SESSION_NOT_FOUND', 'DSHT_UNAVAILABLE',
          'DSHT_MANAGER_UNAVAILABLE', 'DSHT_VIEW_ACTIVE', 'DSHT_MANAGER_ACTIVE'].includes(error.code)) legacyActive = false;
        throw error;
      }
      finally { legacyOperating = false; }
    };
  }
  for (const method of ['close', 'closeManager']) {
    facade[method] = async (...args) => {
      const result = await legacy[method](...args);
      if (result?.status === 'closed') legacyActive = false;
      return result;
    };
  }
  facade.stop = async () => { await play.assertIdle(); return legacy.stop(); };
  let mutating = false;
  for (const method of ['open', 'openManager', 'close', 'closeManager', 'stop',
    'playOpen', 'playSubmit', 'playAction', 'playCancel', 'playClose']) {
    const operation = facade[method];
    facade[method] = async (...args) => {
      if (mutating) throw runtimeError('DSHT_BUSY', '第三系统正在处理前一界面操作');
      mutating = true;
      try { return await operation(...args); } finally { mutating = false; }
    };
  }
  return facade;
}
