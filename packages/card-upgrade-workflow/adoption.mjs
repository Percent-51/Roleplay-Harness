import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { normalizePack, validateRuleAdoption } from '../agent-tavern-runtime/pack.mjs';
import { scaffoldWorkshopProject } from '../cooperative-rp-runtime/work-package/workshop-project.mjs';
import { describeStage } from '../cooperative-rp-runtime/work-package/stage-session.mjs';
import { compileLwWork, lintLwWork } from '../cooperative-rp-runtime/work-package/index.mjs';
import { previewAtRules } from './upgrade-to-at.mjs';
import { upgradeStCardToLw } from './upgrade-to-lw.mjs';

const proposals = new WeakMap();
const failure = (code, message) => Object.assign(new Error(message), { code });

/** The host keeps this object. Client-supplied packs and file paths are not approval tokens. */
export async function previewCardUpgrade(rawCard, { target, workId, groups, sdkVersion } = {}) {
  if (typeof workId !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/.test(workId) ||
      /^(?:con|prn|aux|nul|com\d|lpt\d)$/i.test(workId)) throw failure('CARD_UPGRADE_ID', '请选择独立新作品 ID');
  const source = structuredClone(rawCard);
  let preview;
  if (target === 'agent-tavern' && sdkVersion === undefined) {
    preview = previewAtRules(source, { workId, groups });
  } else if (target === 'living-world' && groups === undefined) {
    const { workPackage, report, lint } = await upgradeStCardToLw(source, { workId, sdkVersion, strict: true });
    preview = { workPackage, report, lint };
  } else throw failure('CARD_UPGRADE_TARGET', '目标引擎或选项不匹配');
  proposals.set(preview, { source, snapshot: structuredClone(preview) });
  return preview;
}

export async function confirmCardUpgrade(preview, { confirmed, currentCard, root } = {}) {
  const proposal = proposals.get(preview);
  if (confirmed !== true || !proposal || !isDeepStrictEqual(currentCard, proposal.source) ||
      !isDeepStrictEqual(preview, proposal.snapshot)) throw failure('CARD_UPGRADE_STALE', '需要作者确认未变动的原卡和预览');
  const { pack, workPackage, report, lint } = proposal.snapshot;
  const { workId, target } = report;
  const sourceDir = join(root, workId);
  const entry = join(sourceDir, pack ? 'pack.json' : 'work.json');
  if (lint && !lint.ok) throw failure('CARD_UPGRADE_LINT', '请先修复作品体检错误');
  // Consume before the first await. Never use the client object again, even for a title.
  proposals.delete(preview);
  if (report.sdkVersion === 2) {
    const work = { ...workPackage, ui: { ...workPackage.ui, templates: [] } };
    const config = work.openings.length === 1 ? { intro: work.openings[0].playerOpening } : {};
    await scaffoldWorkshopProject({ sourceDir, work, config });
    describeStage(entry, compileLwWork(sourceDir).ui);
  } else {
    const content = JSON.stringify(pack ?? workPackage, null, 2) + '\n';
    if (pack) validateRuleAdoption(normalizePack(JSON.parse(content)));
    else if (!lintLwWork(compileLwWork(JSON.parse(content))).ok) throw failure('CARD_UPGRADE_LINT', '导出作品未通过体检');
    await mkdir(sourceDir);
    await writeFile(entry, content, { flag: 'wx' });
  }
  return { created: true, workId, target, sourceDir, entry };
}
