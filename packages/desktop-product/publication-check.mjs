import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { auditPublication } from '../publication-guard/authoring.mjs';
import { compileLwWork } from '../cooperative-rp-runtime/work-package/schema.mjs';
import { lintLwWork } from '../cooperative-rp-runtime/work-package/linter.mjs';
import { inspectRphDirectory } from '../cooperative-rp-runtime/work-package/rph-package-container.mjs';
import { hostError } from './batch1-02-host-support.mjs';
import { visitCardWorldbookEntries } from '../compatibility/clean-room-card-mapper.mjs';

// Export includes every original entry, even when play would skip it.
export function inspectStNovelSources(card) {
  let count = 0, targetPath;
  visitCardWorldbookEntries(card, (entry, path) => {
    const source = entry?.extensions?.rphNovel;
    if (!source?.excerpt && !source?.projectId) return;
    count++;
    targetPath ??= path + '.extensions.rphNovel';
  });
  if (!count) return { publishable: true };
  return { publishable: false, issues: [{
    issueId: 'CARD_NOVEL_SOURCE:' + targetPath, severity: 'error', code: 'CARD_NOVEL_SOURCE', targetPath,
    message: '有 ' + count + ' 条设定带有小说原文摘录或项目号，停用后仍会随卡导出。请在分享副本中移除来源信息，或仅作私人备份。',
  }] };
}

export function inspectAtPublication(pack) {
  const report = auditPublication({ engine: 'at', pack });
  // Check both serialized books, not the active entries selected for play.
  let count = 0, targetPath;
  function check(source, path) {
    if (!source?.excerpt && !source?.projectId) return;
    count++;
    targetPath ??= path;
  }
  if (Array.isArray(pack.worldbook)) pack.worldbook.forEach((entry, i) =>
    check(entry?.rphNovel, `pack.worldbook[${i}].rphNovel`));
  const entries = pack.stCompatibility?.worldbook?.entries;
  if (Array.isArray(entries)) entries.forEach((entry, i) =>
    check(entry?.extensions?.rphNovel, `pack.stCompatibility.worldbook.entries[${i}].extensions.rphNovel`));
  if (count) {
    report.publishable = false;
    report.issues.push({
      issueId: 'CARD_NOVEL_SOURCE:' + targetPath, severity: 'error', code: 'CARD_NOVEL_SOURCE', targetPath,
      message: '有 ' + count + ' 条设定带有小说原文摘录或项目号，停用后仍会随卡导出。请从分享副本中移除这些条目并核对编号，或仅作私人备份。',
    });
  }
  return report;
}

export async function inspectPublication(sourceDir, pack) {
  const files = (await inspectRphDirectory(sourceDir)).map(row => row.name);
  const json = async name => files.includes(name) ? JSON.parse(await readFile(join(sourceDir, name), 'utf8')) : undefined;
  const source = pack ?? await json('work.json');
  const report = auditPublication({ engine: 'lw', pack: source, files,
    config: await json('ui/ui-config.json'), catalog: await json('media/catalog.json') });
  if (source?.format === 'lw-work/v1' && source.ui?.projection) {
    const { errors } = lintLwWork(compileLwWork(source));
    for (const { code, alias, message, sourcePath } of errors) {
      if (!['UI_LEAKS_WORLD_ONLY_CLOCK', 'UI_LEAKS_WORLD_ONLY_FIELD', 'UI_EVENT_NOT_PUBLIC'].includes(code)) continue;
      const targetPath = 'ui.projection.' + alias;
      report.issues.push({ issueId: code + ':' + targetPath, severity: 'error', code, targetPath, sourcePath, message });
      report.publishable = false;
    }
  }
  return report;
}
export async function requirePublication(purpose = 'public', inspect) {
  if (purpose === 'private') return;
  if (purpose !== 'public') throw hostError('PUBLICATION_PURPOSE', '请选择私人备份或公开分享');
  const report = await inspect();
  if (!report.publishable) throw Object.assign(hostError('PUBLICATION_BLOCKED', '作品未通过公开分享检查'), { issues: report.issues });
}
