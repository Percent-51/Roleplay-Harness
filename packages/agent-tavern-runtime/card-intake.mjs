import { CARD_SOURCE_FAMILY, importCardToPack, normalizePack, PACK_FORMAT } from './pack.mjs';
import { importAgentTavernCard } from './card-carrier.mjs';
import { failure, object, clone } from './protocol.mjs';
import { extractWorldbookNumericTargets } from './worldbook-numeric-targets.mjs';
import { isWorkshopSource } from '../compatibility/clean-room-runtime-family.mjs';
import { projectDependencyHealth } from './dependency-health.mjs';
import { copyOpeningSource } from './opening-display-source.mjs';

const nativeHeader = value => object(value) && ['rphRuntime', 'packFormat', 'schemaVersion'].some(key => Object.hasOwn(value, key));
export { CARD_SOURCE_FAMILY };
export function classifyLegacyCardFamily(card) {
  // UI templates and field aliases are shared formats, not a source identity.
  return isWorkshopSource(card) ? CARD_SOURCE_FAMILY.workshop : CARD_SOURCE_FAMILY.st;
}
const differences = (family, pack) => family === CARD_SOURCE_FAMILY.native ? [] : [
  { kind: 'execution', behavior: pack.originalHelper?.scripts.length
    ? '启用 Helper 脚本沿桌面独立执行文档加载，变量/消息读 API 绑定当前作品会话；外网按逐卡授权，写 API 尚未接入。'
    : pack.ui.author_templates?.length
      ? '作者UI模板沿隔离iframe执行；外部依赖与父窗API缺口由面板报告，独立Helper脚本仍需授权。'
      : '原脚本/宿主API不执行；不可映射项保留在adaptation。' },
  { kind: 'variables', behavior: pack.authorState?.enabled
    ? pack.authorState.protocol === 'mainModel'
      ? '已启用原作主笔单表。主笔收到原条和当前值后，按正文末尾的更新块改表；没写的字段保留，后台不补写。'
      : '本卡原嵌套初值/schema已接当前会话；原MVU或模板merge提交沿逐卡授权消费。'
    : '原标量、数组、对象及嵌套初值完整进入stateSchema；原MVU更新协议与宿主变量作用域需逐卡授权。' },
  ...(family === CARD_SOURCE_FAMILY.workshop ? [
    { kind: 'worldbook-group', behavior: '带工作台命名空间的顶层group作分类；extensions.group仍作实际竞争。' },
    { kind: 'worldbook-position', behavior: 'system_top/global_note/user_top/assistant_top沿兼容器映射并保留trace。' },
  ] : [{ kind: 'worldbook-group', behavior: 'ST实际竞争组/概率需要显式种子；常驻、主副关键词与深度保持。' }]),
];

/** The library's one entry: native content is never run through the legacy mapper. */
export function normalizeAgentTavernIntake({ input, id, version = '1', settingInjection, worldbookNumericTargets, workshopSemantics, authorState, declaredFormulas, declaredOwners, naturalOwners, sourceMetadata, files, readWorldbook } = {}) {
  const bytes = input instanceof Uint8Array ? Buffer.from(input) : null;
  const png = bytes?.subarray(0, 4).equals(Buffer.from([137, 80, 78, 71]));
  const zip = bytes?.subarray(0, 2).equals(Buffer.from('PK'));
  let parsed;
  if (!png && !zip) {
    try { parsed = typeof input === 'string' ? JSON.parse(input.replace(/^\uFEFF/, '')) : bytes ? JSON.parse(bytes.toString('utf8')) : input; }
    catch { /* Legacy parser owns non-JSON/base64 legacy payloads and their errors. */ }
  }
  let converted, family, sourceWorkId, importedPack;
  if (parsed?.format === PACK_FORMAT) {
    const pack = normalizePack(parsed); family = CARD_SOURCE_FAMILY.native; sourceWorkId = pack.id;
    converted = { pack, cover: null, assets: [] };
  } else {
    const native = png || nativeHeader(parsed) ? importAgentTavernCard(input) : null;
    if (native?.ok) {
      family = CARD_SOURCE_FAMILY.native; sourceWorkId = native.pack.id;
      converted = { pack: native.pack, cover: native.coverPng ? { mimeType: 'image/png', bytes: native.coverPng } : null, assets: [] };
    } else {
      if (native && (!png || native.error.code !== 'CARD_PNG_METADATA_MISSING'))
        throw failure(native.error.code, native.error.message, native.error);
      // Source identity is obtained through the same existing format reader, not filename guessing.
      converted = importCardToPack({ input, id, version, preserveStCompatibility: true, worldbookNumericTargets, workshopSemantics, authorState, declaredFormulas,
        sourceMetadata, files, readWorldbook });
      importedPack = converted.pack;
      family = classifyLegacyCardFamily(converted.originalCard);
      if (worldbookNumericTargets === undefined) {
        const { selected } = extractWorldbookNumericTargets(converted.pack);
        if (selected.targetLength || selected.paragraphs || selected.paragraphLength)
          converted = { ...converted, pack: { ...converted.pack, worldbookNumericTargets: true } };
      }
    }
  }
  const origin = converted.pack.cardOrigin ? { differences: [], ...converted.pack.cardOrigin }
    : { family, ...(sourceWorkId ? { sourceWorkId } : {}), differences: differences(family, converted.pack) };
  const pack = normalizePack({ ...clone(converted.pack), id, settingInjection: settingInjection ?? converted.pack.settingInjection ?? {},
    ...(declaredFormulas === undefined ? {} : { declaredFormulas }),
    ...(declaredOwners === undefined ? {} : { declaredOwners }),
    ...(naturalOwners === undefined ? {} : { naturalOwners }),
    cardOrigin: origin });
  if (importedPack) copyOpeningSource(importedPack, pack);
  return { ...converted, pack, adaptation: pack.adaptation, sourceFamily: origin.family, differences: clone(origin.differences),
    dependencyHealth: projectDependencyHealth(pack) };
}
