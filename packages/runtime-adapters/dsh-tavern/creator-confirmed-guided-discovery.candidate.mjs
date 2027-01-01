import fs from 'node:fs';
import { join, resolve } from 'node:path';
import { createBoundedProjectIO } from '../../client/creator-panel/src/host/bounded-project-io.mjs';
import { inspectCreatorDocumentProject } from '../../../scripts/creator-project-session.mjs';
import { check, equalCheckpoint, ID } from '../../../scripts/creator-project-store.mjs';
import { dshBlankCreatorSource } from './creator-new-work.candidate.mjs';

/** Host-only fixed root. No client path and no title-based identity. */
export function discoverConfirmedGuidedProjects(projectsRoot, { projectId, expected, excludeProjectIds } = {}) {
  check(typeof projectsRoot === 'string' && resolve(projectsRoot) === projectsRoot,
    'CREATOR_PROJECT_SCOPE', '须提供宿主固定的绝对项目父目录');
  check(projectId === undefined || ID.test(projectId), 'CREATOR_INPUT_INVALID', 'projectId 必须是 UUID');
  if (!fs.existsSync(projectsRoot)) return [];
  const canonical = fs.realpathSync(projectsRoot);
  check(!fs.lstatSync(projectsRoot).isSymbolicLink() && canonical.toLowerCase() === projectsRoot.toLowerCase(),
    'CREATOR_PROJECT_SCOPE', '项目父目录不得使用别名或链接');
  const profile = dshBlankCreatorSource().profile, result = [], seen = new Set();
  for (const name of fs.readdirSync(projectsRoot)) {
    if (!ID.test(name) || excludeProjectIds?.has(name)) continue;
    const projectRoot = join(projectsRoot, name), stat = fs.lstatSync(projectRoot);
    check(!stat.isSymbolicLink() && stat.isDirectory(), 'CREATOR_PROJECT_SCOPE', '项目只能位于固定父目录的真实子目录');
    const io = createBoundedProjectIO({ dataRoot: projectRoot });
    const header = JSON.parse(io.readFileSync(join(projectRoot, 'project.json'), 'utf8'));
    if (projectId !== undefined && header.projectId !== projectId) continue;
    if (header.sourceId !== 'dsh-native-blank-v1') {
      check(projectId === undefined, 'CREATOR_PROJECT_SCOPE', '此 ID 不是 DSH 已确认新作');
      continue;
    }
    check(ID.test(header.projectId) && !seen.has(header.projectId), 'CREATOR_PROJECT_SCOPE', '项目 ID 无效或存在重复目录');
    seen.add(header.projectId);
    const state = inspectCreatorDocumentProject({ dataRoot: projectRoot, projectId: header.projectId, profile, io });
    const confirmed = state.authorRecords.confirmed.at(-1);
    const eligible = state.version > 0 && confirmed?.version === state.version &&
      state.authorRecords.confirmed.some(version => state.authorRecords.suggestions.some(row => row.origin === 'model' &&
        row.binding.requestId === version.binding.requestId));
    if (!eligible) { check(projectId === undefined, 'CREATOR_PROJECT_SCOPE', '只支持已确认的原生引导新作'); continue; }
    if (expected !== undefined) check(equalCheckpoint(expected, state.checkpoint), 'CHECKPOINT_STALE', '项目头已变更');
    const document = Object.assign({}, ...state.authorRecords.confirmed.map(row =>
      Object.fromEntries(row.changes.map(change => [change.fieldId, change.value]))));
    result.push({ projectId: state.projectId, title: document.name, checkpoint: state.checkpoint,
      isBlank: true, readOnly: true, cold: true, projectRoot, state, io });
  }
  return result;
}

export function findConfirmedGuidedProject(projectsRoot, projectId, expected) {
  const result = discoverConfirmedGuidedProjects(projectsRoot, { projectId, expected });
  check(result.length === 1, 'PROJECT_NOT_FOUND', '本实例没有该已确认项目');
  return result[0];
}
