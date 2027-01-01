import { closeSync, fsyncSync, lstatSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual as same } from 'node:util';
import { check, equalCheckpoint } from '../../../scripts/creator-project-store.mjs';

const ledgerFormat = 'creator-native-lore-publication@1';
const present = value => typeof value === 'string' && value.trim() !== '';
const fileStem = value => present(value) && value !== '.' && value !== '..' && !/[\\/\x00-\x1f<>:"|?*]/u.test(value);

function writeOnce(file, value) {
  const fd = openSync(file, 'wx', 0o600);
  try { writeFileSync(fd, JSON.stringify(value) + '\n', 'utf8'); fsyncSync(fd); }
  finally { closeSync(fd); }
}

function unknown(cause) {
  return Object.assign(new Error('试作入库结果未确认。请核对原端作品库，不要重新导入。', { cause }), {
    code: 'CREATOR_NATIVE_LORE_PUBLICATION_UNKNOWN', commitStatus: 'unknown', retryable: false,
  });
}

/** Host only. Uses the same project directory and reservation as prepareTrial.
 * There is no player/session writer or public route in this closure. */
export function bindNativeLorePublication({ projectRoot, origin, ports, assertCurrent }) {
  const rph = origin.runtimeId === 'rph';
  const importCard = rph ? ports?.importRphCard : ports?.importStCard;
  const methods = [ports?.listWorks, ports?.verifyImported, importCard];
  if (!methods.every(method => typeof method === 'function')) throw new TypeError('需要对应原端的入库、目录与确认稿回读端口');
  const [listWorks, verifyImported, importNative] = methods.map(fn => fn.bind(ports));
  const intentFile = join(projectRoot, 'native-lore-publication-intent.json');
  const receiptFile = join(projectRoot, 'native-lore-publication-receipt.json');
  const workIds = async () => {
    const rows = await listWorks();
    check(Array.isArray(rows) && rows.every(row => present(row?.workId)), 'CREATOR_NATIVE_LORE_CATALOG', '原端作品库未返回准确身份');
    const ids = new Set(rows.map(row => row.workId));
    check(ids.size === rows.length, 'CREATOR_NATIVE_LORE_CATALOG', '原端作品库返回重复身份');
    return ids;
  };
  const readSaved = async (prepared, assertOriginal, operation) => {
    const { checkpoint, runtimeId, returnTarget } = prepared;
    const belongs = row => row?.contract === ledgerFormat && same(row.returnTarget, returnTarget) && equalCheckpoint(row.checkpoint, checkpoint);
    assertCurrent(operation);
    let saved;
    try { saved = JSON.parse(readFileSync(receiptFile, 'utf8')); }
    catch (error) { if (error.code !== 'ENOENT') throw unknown(error); }
    if (saved !== undefined) {
      const { trialTarget } = saved ?? {};
      let matches;
      try { matches = belongs(saved); } catch (error) { throw unknown(error); }
      check(matches, 'CREATOR_NATIVE_LORE_PUBLICATION_EXISTS', '此项目已入库一个确认版；要另做试作，请新建工坊项目');
      if (trialTarget?.runtimeId !== runtimeId || trialTarget?.intent !== 'new' ||
          !present(trialTarget.workId) || trialTarget.workId === origin.workId) throw unknown();
      check((await workIds()).has(trialTarget.workId) && await verify(trialTarget.workId, prepared) === true,
        'CREATOR_NATIVE_LORE_PUBLISHED_CHANGED', '已入库的试作不再对应确认稿，不会重建或替换');
      await assertOriginal(); assertCurrent(operation);
      return { checkpoint, returnTarget, trialTarget };
    }
  };
  const verify = (workId, { checkpoint, runtimeId, returnTarget, filename, bytes }) => verifyImported({ workId,
    prepared: { ...structuredClone({ checkpoint, runtimeId, returnTarget, filename }), bytes: Buffer.from(bytes) } });
  const publish = async (prepared, assertOriginal) => {
    const { checkpoint, runtimeId, returnTarget } = prepared;
    const saved = await readSaved(prepared, assertOriginal, 'publishTrial');
    if (saved) return saved;
    try { lstatSync(intentFile); throw unknown(); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    const before = await workIds();
    await assertOriginal(); assertCurrent();
    check(before.has(origin.workId), 'CREATOR_ORIGIN_CHANGED', '原作品已不在当前原端作品库');
    try { writeOnce(intentFile, { contract: ledgerFormat, checkpoint, returnTarget, before: [...before] }); }
    catch (error) { throw unknown(error); }
    try {
      const request = rph ? { bytes: Buffer.from(prepared.bytes), activate: false }
        : { bytes: Buffer.from(prepared.bytes), fileName: prepared.filename };
      const reply = await (rph ? importNative(request, origin) : importNative(request));
      assertCurrent();
      const workId = rph ? reply?.uuid : fileStem(reply?.file_name) ? reply.file_name + '.png' : undefined;
      check(present(workId) && !before.has(workId), 'CREATOR_NATIVE_LORE_IMPORT_RECEIPT', '原端未返回独立新作品');
      check((await workIds()).has(workId), 'CREATOR_NATIVE_LORE_IMPORT_RECEIPT', '原端新作品未出现在同一作品库');
      assertCurrent();
      check(await verify(workId, prepared) === true,
        'CREATOR_NATIVE_LORE_IMPORT_CONTENT', '原端新卡回读未能确认当前确认稿');
      await assertOriginal(); assertCurrent();
      const result = { checkpoint, returnTarget, trialTarget: { runtimeId, workId, intent: 'new' } };
      writeOnce(receiptFile, { contract: ledgerFormat, ...result });
      return result;
    } catch (error) { throw unknown(error); }
  };
  return Object.freeze(Object.assign(publish, {
    async readReceipt(prepared, assertOriginal) {
      const saved = await readSaved(prepared, assertOriginal, 'state');
      if (!saved) throw unknown();
      return saved;
    },
  }));
}
