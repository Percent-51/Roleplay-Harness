import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual as equal } from 'node:util';
import { join } from 'node:path';
import { fields, hostError, required } from '../batch1-02-host-support.mjs';
import { checkedPath } from '../rph-0.2-real-host-files.mjs';
import { normalizePack } from '../../agent-tavern-runtime/pack.mjs';
import { alignWorkshopAtWorldbook } from '../workshop-at-worldbook.mjs';
import { validateWork } from './chat.mjs';

const unsupported = message => hostError('MIGRATION_ASSET_POLICY', message);
const stale = () => hostError('MIGRATION_TARGET_STALE', '配置或工作副本有新修订，请重新预览');

export function assetScope(scope) {
  if (scope?.kind === 'global') { fields(scope, ['kind']); return { kind: 'global' }; }
  fields(scope, ['kind', 'runtimeId', 'workId']);
  if (scope.kind !== 'work') throw unsupported('请选择全局或指定作品');
  return { kind: 'work', ...validateWork(scope) };
}

async function readTarget(ports, scope, format) {
  if (scope.kind === 'work') {
    if (!ports.workingCards) throw unsupported('未连接工坊工作副本');
    const row = await ports.workingCards.read(validateWork(scope));
    if (row.sourceChanged || !row.card || scope.runtimeId === 'agent-tavern' && row.card.id !== scope.workId) throw stale();
    return row;
  }
  await checkedPath(join(ports.dataRoot, 'rph-0.2', 'engine-config.json'));
  if (format === 'worldbook') return ports.engineConfig.readWorldbooks();
  if (format === 'regex') return ports.engineConfig.readRegex();
  return ports.engineConfig.listPresets();
}

export async function planAsset(ports, inspected, input) {
  const { format, itemCount, warnings } = inspected.report;
  const { enabled } = input, scope = assetScope(input.scope), name = required(input.name, '名称').trim();
  if (typeof enabled !== 'boolean' || name.length > 128 || /[\x00-\x1f]/.test(name)) throw unsupported('请明确启用策略，名称限 128 字且不含控制字符');
  const current = await readTarget(ports, scope, format);
  if (inspected.asset.preset) {
    if (scope.kind === 'work' && (enabled || current.preset != null)) throw unsupported('单作品预设只支持新建未启用草稿，不替换现有预设');
    if (enabled && warnings.some(row => ['PRESET_REFERENCE', 'PRESET_HISTORY'].includes(row.code)))
      throw unsupported('提示词引用未解析或缺少历史占位，请先不启用');
  }
  if (format === 'regex' && itemCount > 256) throw unsupported('每次最多导入 256 条正则，请拆分文件');
  if (format === 'worldbook' && scope.kind === 'work' && current.card?.data?.extensions?.local_worldbook)
    throw unsupported('打包世界书须先在工坊解包，不直接追加');
  const view = { name, scope, enabled, format, itemCount, expectedRevision: current.revision,
    application: scope.kind === 'global' ? 'global' : 'draft-only' };
  if (scope.kind === 'work' && scope.runtimeId === 'agent-tavern' && format === 'worldbook' && !current.card.stCompatibility)
    view.notice = '原生 AT 世界书使用标题、正文、关键词、常驻和启用状态；其他触发条件不应用。';
  return { view, base: scope.kind === 'work' ? structuredClone({ card: current.card, preset: current.preset, sourceRevision: current.sourceRevision }) : undefined };
}

function appendDraft(snapshot, scope, asset, name, enabled, ids, before) {
  const { card } = snapshot, at = scope.runtimeId === 'agent-tavern';
  const data = at ? card : card.data ?? card.character ?? card;
  if (asset.preset) { snapshot.preset = structuredClone(asset.preset); return; }
  if (asset.regexScripts) {
    const rules = asset.regexScripts.map((row, i) => ({ ...row, id: ids[i], disabled: !enabled || row.disabled === true }));
    if (at) {
      (card.displayRules ??= []).push(...rules);
      card.stCompatibility?.regexScripts?.push(...rules);
    } else {
      data.extensions ??= {};
      (data.extensions.regex_scripts ??= []).push(...rules);
    }
  } else {
    const entries = asset.worldbook.entries.map((row, i) => ({ ...row, id: ids[i], sourceId: row.id,
      enabled: enabled && row.enabled !== false && !row.disable && !row.disabled }));
    if (at) {
      card.worldbook ??= [];
      if (card.stCompatibility) {
        card.stCompatibility.worldbook.entries.push(...entries);
        alignWorkshopAtWorldbook(before, card);
      } else {
        for (const [i, row] of entries.entries()) card.worldbook.push({ id: row.id, title: row.comment || `${name} ${i + 1}`,
          text: row.content, keywords: row.keys, constant: row.constant === true, enabled: row.enabled });
      }
    } else {
      if (data.extensions?.local_worldbook) throw unsupported('打包世界书须先在工坊解包，不直接追加');
      const book = data.character_book ??= { entries: [] };
      if (Array.isArray(book.entries)) book.entries.push(...entries);
      else for (const entry of entries) book.entries[entry.id] = entry;
    }
  }
  if (at) normalizePack(card);
}

async function saveGlobal(config, asset, view, ids) {
  const { name, enabled, expectedRevision } = view;
  const id = ids[0];
  if (asset.worldbook) return config.saveWorldbookBinding({ entry: { id, name, enabled }, book: asset.worldbook, expectedRevision });
  let revision = expectedRevision;
  const inserted = [];
  try {
    if (asset.preset) {
      ({ revision } = await config.importPreset({ id, name, preset: asset.preset, expectedRevision }));
      inserted.push(id);
      if (enabled) ({ revision } = await config.activatePreset({ id, expectedRevision: revision }));
    } else {
      for (const [i, rule] of asset.regexScripts.entries()) {
        const entry = { ...rule, id: ids[i], disabled: !enabled || rule.disabled === true };
        ({ revision } = await config.saveRegex({ entry, expectedRevision: revision }));
        inserted.push(entry.id);
      }
    }
    return { revision };
  } catch (error) {
    // 不越过其他配置写入者的 CAS 回收；不能为回滚而覆盖并发编辑。
    try {
      for (const added of inserted.reverse()) {
        const remove = asset.preset ? 'deletePreset' : 'deleteRegex';
        ({ revision } = await config[remove]({ id: added, expectedRevision: revision }));
      }
    } catch { throw hostError('MIGRATION_ASSET_PARTIAL', '配置在导入期间已变更，请先核对已入库条目，勿重复导入'); }
    throw error;
  }
}

export async function commitAsset(ports, inspected, { view, base }) {
  const { scope, format, application, name, enabled, expectedRevision } = view;
  const current = await readTarget(ports, scope, format);
  if (current.revision !== expectedRevision) throw stale();
  const count = format === 'regex' || scope.kind === 'work' && format === 'worldbook' ? view.itemCount : 1;
  const ids = Array.from({ length: count }, () => randomUUID());
  let receipt;
  if (scope.kind === 'global') {
    receipt = await saveGlobal(ports.engineConfig, inspected.asset, view, ids);
  } else {
    const { card, preset, sourceRevision } = current;
    if (!equal({ card, preset, sourceRevision }, base)) throw stale();
    const snapshot = structuredClone({ card, preset });
    appendDraft(snapshot, scope, inspected.asset, name, enabled, ids, card);
    receipt = await ports.workingCards.save({ scope: validateWork(scope), snapshot, expectedRevision, initialSource: base });
    if (inspected.asset.preset) ids.length = 0; // 工作副本只有一个 preset 字段，无独立库 ID。
  }
  return { scope, format, application, revision: receipt.revision, ids };
}
