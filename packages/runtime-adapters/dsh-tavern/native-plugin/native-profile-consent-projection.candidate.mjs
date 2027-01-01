import assert from 'node:assert/strict';

export const NATIVE_CONSENT_SERVICE = 'roleplayHarnessNativeMemoryConsentRecords';
export const NATIVE_CONSENT_FILE = 'roleplay-harness-memory-consent.json';
export const NATIVE_SCOPE_COVERAGE_FILE = 'roleplay-harness-memory-scope-coverage.json';

/** The caller supplies its FULL reviewed five-module native index projection.
 * Forward the existing profileData at one fixed consent path and hold the
 * existing ChatJournal's no-op transaction. No second store is created;
 * publication follows original hooks and successful native readiness. */
export function addNativeProfileConsentRecords(source) {
  const creation = '  const profileData = createProfileDataStore({ dataRoot })';
  const before = '    settleRuntimeReadiness({ ok: true })';
  const after = before + `\n    ctx.provide('${NATIVE_CONSENT_SERVICE}', Object.freeze({\n      dataRoot,\n      readRecords: () => profileData.readJson('${NATIVE_CONSENT_FILE}'),\n      updateRecords: updater => profileData.updateJson('${NATIVE_CONSENT_FILE}', updater),\n      readScopeCoverage: () => profileData.readJson('${NATIVE_SCOPE_COVERAGE_FILE}'),\n      updateScopeCoverage: updater => profileData.updateJson('${NATIVE_SCOPE_COVERAGE_FILE}', updater),\n      withCurrentChat: async (chatId, action) => {\n        let result\n        await chatJournalStore.update(chatId, async chat => {\n          result = await action(chat)\n          return undefined\n        })\n        return result\n      },\n    }))`;
  assert.equal(source.split(creation).length - 1, 1, '原native index须有唯一profileData创建点');
  assert.equal(source.split(before).length - 1, 1, '原native初始化成功接缝须唯一');
  assert.ok(source.indexOf(creation) < source.indexOf(before), '原store须先创建再发布');
  assert.ok(!source.includes(NATIVE_CONSENT_SERVICE), '同一native图不能重复发布授权port');
  const projected = source.replace(before, after);
  assert.equal(projected.replace(after, before), source, '授权port接缝全文逆转须等原native index');
  return { source: projected, changes: [{ before, after }] };
}
