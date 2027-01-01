import { editableWorkOperations, requireLwPublication } from './editable-work-operations.mjs';
import { revisionOf } from './author-operation-journal.mjs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  buildStoryBookFromMessages,
  exportStoryBook,
  polishStoryBook,
  auditContinuityAndBuildSequelWorldbook,
} from '../story-book-workshop/index.mjs';
import {
  analyzeStCard,
  upgradeStCardToAt,
  upgradeStCardToLw,
} from '../card-upgrade-workflow/index.mjs';
import { fields, hostError } from './batch1-02-host-support.mjs';
import { recommendImportedCard } from './rph-0.2-card-import.mjs';
import { checkedPath, leaf } from './rph-0.2-real-host-files.mjs';

export const STORY_BOOK_RPC_METHODS = Object.freeze(['preview', 'export']);
export const CARD_UPGRADE_RPC_METHODS = Object.freeze(['recommendDirectPlay', 'analyze', 'preview', 'saveLwWork', 'readLwWork', 'previewUpgrade', 'adoptUpgrade', 'readOperation', 'createLwWork', 'saveEditableLwWork']);

function safeFilename(title, ext) {
  const base = String(title || 'story-book')
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')
    .trim()
    .slice(0, 64) || 'story-book';
  return `${base}.${ext}`;
}

function createModelRunner({ model, readMain, modelSelection } = {}) {
  if (!model?.transport?.run) return null;
  return async ({ system, prompt, signal }) => {
    const selection = modelSelection ?? (typeof readMain === 'function' ? await readMain() : null);
    if (!selection || (typeof model.assertModelSelection === 'function' && (await model.assertModelSelection(selection)) !== true)) {
      throw hostError('STORY_MODEL_NOT_CONFIGURED', '当前未配置可用主模型，请先在设置中配置模型或切换为一档零消耗模式');
    }
    const result = await model.transport.run({
      modelSelection: selection,
      messages: [
        ...(system ? [{ role: 'system', content: system }] : []),
        { role: 'user', content: prompt },
      ],
      signal,
    });
    return { text: String(result?.text ?? '') };
  };
}

function normalizeCoverForEpub(cover) {
  if (!cover) return undefined;
  if (typeof cover === 'string' && cover.startsWith('data:')) {
    const comma = cover.indexOf(',');
    if (comma > 5) {
      const m = /^data:(image\/(?:png|jpeg|jpg|webp));base64$/i.exec(cover.slice(0, comma));
      if (m) {
        const mimeType = m[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : m[1].toLowerCase();
        return { mimeType, data: Buffer.from(cover.slice(comma + 1), 'base64') };
      }
    }
  }
  if (cover && typeof cover === 'object' && typeof cover.base64 === 'string' && cover.base64) {
    return { mimeType: cover.mimeType || 'image/png', data: Buffer.from(cover.base64, 'base64') };
  }
  return undefined;
}

export function createCreativeToolsRpc({ dataRoot, model, readMain, readLwWorkPackage, ...owners } = {}) {
  const storyBook = Object.freeze({
    preview(input = {}) {
      fields(input, ['messages', 'skipHidden', 'metadata', 'splitOptions']);
      if (!Array.isArray(input.messages)) throw hostError('STORY_BOOK_INPUT', 'messages 须为消息数组');
      const book = buildStoryBookFromMessages({
        messages: input.messages, skipHidden: input.skipHidden,
        metadata: input.metadata || {},
        splitOptions: input.splitOptions || {},
      });
      const totalChars = book.chapters.reduce((sum, ch) => sum + String(ch.content || '').length, 0);
      return {
        metadata: { ...book.metadata, cover: undefined },
        chapterCount: book.chapters.length,
        totalChars,
        chapters: book.chapters.map(ch => ({
          id: ch.id,
          title: ch.title,
          chars: String(ch.content || '').length,
          sourceFloors: ch.sourceFloors || [],
          excerpt: String(ch.content || '').slice(0, 120),
        })),
        warnings: book.warnings || [],
      };
    },

    async export(input = {}) {
      fields(input, ['messages', 'skipHidden', 'metadata', 'splitOptions', 'tier', 'format', 'worldbookEntries', 'memoryEntries', 'modelSelection']);
      if (!Array.isArray(input.messages)) throw hostError('STORY_BOOK_INPUT', 'messages 须为消息数组');
      const tier = [1, 2, 3].includes(Number(input.tier)) ? Number(input.tier) : 1;
      const format = ['epub', 'md', 'txt'].includes(input.format) ? input.format : 'epub';
      const metaIn = { ...(input.metadata || {}) };
      const cover = normalizeCoverForEpub(metaIn.cover);
      if (cover) metaIn.cover = cover;
      else delete metaIn.cover;

      let book = buildStoryBookFromMessages({
        messages: input.messages, skipHidden: input.skipHidden,
        metadata: metaIn,
        splitOptions: input.splitOptions || {},
      });
      let audit = null;

      if (tier >= 2) {
        const runModel = createModelRunner({ model, readMain, modelSelection: input.modelSelection });
        if (!runModel) throw hostError('STORY_MODEL_NOT_CONFIGURED', '宿主未挂载模型通道，无法执行二/三档 AI 润色');
        book = await polishStoryBook(book, {
          runModel,
          worldbookEntries: Array.isArray(input.worldbookEntries) ? input.worldbookEntries : [],
          memoryEntries: Array.isArray(input.memoryEntries) ? input.memoryEntries : [],
        });
        if (tier >= 3) {
          audit = await auditContinuityAndBuildSequelWorldbook(book, { runModel });
        }
      }

      const exported = exportStoryBook(book, { format });
      const bytes = exported.buffer
        ? Buffer.from(exported.buffer)
        : Buffer.from(String(exported.content || ''), 'utf8');
      const totalChars = book.chapters.reduce((sum, ch) => sum + String(ch.content || '').length, 0);

      return {
        tier,
        format: exported.format,
        mimeType: exported.mimeType,
        filename: safeFilename(book.metadata?.title, exported.format),
        base64: bytes.toString('base64'),
        byteLength: bytes.length,
        chapterCount: book.chapters.length,
        totalChars,
        warnings: book.warnings || [],
        ...(audit ? { audit } : {}),
      };
    },
  });

  const cardUpgrade = Object.freeze({
    recommendDirectPlay(input = {}) {
      fields(input, ['card']);
      if (!input.card || typeof input.card !== 'object' || Array.isArray(input.card)) throw hostError('CARD_UPGRADE_INVALID_INPUT', '请传入角色卡对象');
      return recommendImportedCard(input.card);
    },
    analyze(input = {}) {
      fields(input, ['card']);
      if (!input.card || typeof input.card !== 'object') throw hostError('CARD_UPGRADE_INVALID_INPUT', '请传入待分析的角色卡对象');
      return analyzeStCard(input.card);
    },

    async preview(input = {}) {
      fields(input, ['card', 'target', 'useModel', 'modelSelection', 'workId']);
      if (!input.card || typeof input.card !== 'object') throw hostError('CARD_UPGRADE_INVALID_INPUT', '请传入待升维的角色卡对象');
      const target = input.target === 'living-world' ? 'living-world' : 'agent-tavern';
      if (target === 'living-world') requireLwPublication(owners.legacyLwUnavailable);
      const runModel = input.useModel ? createModelRunner({ model, readMain, modelSelection: input.modelSelection }) : undefined;

      if (target === 'living-world') {
        const res = await upgradeStCardToLw(input.card, {
          ...(runModel ? { runModel } : {}),
          ...(input.workId ? { workId: input.workId } : {}),
        });
        return {
          target: 'living-world',
          report: res.report,
          lint: res.lint,
          workPackage: res.workPackage,
        };
      }

      const res = await upgradeStCardToAt(input.card, { ...(runModel ? { runModel } : {}) });
      return {
        target: 'agent-tavern',
        report: res.report,
        card: res.card,
      };
    },

    ...editableWorkOperations({ dataRoot, ...owners }),

    async readLwWork(input = {}) {
      fields(input, ['workId']);
      const workId = typeof input.workId === 'string' ? input.workId.trim() : '';
      if (!workId) throw hostError('CARD_UPGRADE_LW_INVALID', '请提供 Living-World 作品 ID');
      if (typeof readLwWorkPackage === 'function') {
        try {
          const record = await readLwWorkPackage(workId);
          return { ...record, editable: !owners.legacyLwUnavailable && owners.lwHost?.isEditable(workId, record.workJsonPath) === true, revision: revisionOf(record.workPackage) };
        } catch (error) {
          if (owners.lwHost?.hasWork(workId)) throw error;
          // Legacy documents have no live catalog entry.
        }
      }
      if (dataRoot) {
        const safeId = leaf(workId);
        const fallbackFile = await checkedPath(join(dataRoot, 'workshop', 'editable', safeId, 'work.json'));
        try {
          const raw = await readFile(fallbackFile, 'utf8');
          const parsed = JSON.parse(raw);
          return {
            workId: safeId, editable: !owners.legacyLwUnavailable && !owners.lwHost && parsed.format === 'lw-work/v1', revision: revisionOf(parsed),
            legacyWork: parsed?.format !== 'lw-work/v1',
            workJsonPath: fallbackFile,
            workPackage: parsed,
            lint: { ok: true, errors: [], warnings: [] },
          };
        } catch { /* fall through */ }
      }
      throw hostError('CARD_UPGRADE_LW_UNAVAILABLE', `未找到 Living-World 作品包：${workId}`);
    },
  });

  return Object.freeze({ storyBook, cardUpgrade });
}
