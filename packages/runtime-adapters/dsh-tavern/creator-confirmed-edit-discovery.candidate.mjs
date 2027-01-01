import fs from 'node:fs';
import { join, resolve } from 'node:path';
import { createBoundedProjectIO } from '../../client/creator-panel/src/host/bounded-project-io.mjs';
import { inspectCreatorDocumentProject } from '../../../scripts/creator-project-session.mjs';
import { check, ID } from '../../../scripts/creator-project-store.mjs';

/** List confirmed edit heads only. No receipt fabrication, author lock, native
 * profile lookup or navigation identity is performed by project discovery. */
export function discoverConfirmedDshEditProjects(projectsRoot, { excludeProjectIds } = {}) {
  check(typeof projectsRoot === 'string' && resolve(projectsRoot) === projectsRoot,
    'CREATOR_PROJECT_SCOPE', '须提供宿主固定的绝对项目父目录');
  if (!fs.existsSync(projectsRoot)) return [];
  check(!fs.lstatSync(projectsRoot).isSymbolicLink() && fs.realpathSync(projectsRoot).toLowerCase() === projectsRoot.toLowerCase(),
    'CREATOR_PROJECT_SCOPE', '项目父目录不得使用别名或链接');
  const result = [], seen = new Set();
  for (const name of fs.readdirSync(projectsRoot)) {
    if (!ID.test(name) || excludeProjectIds?.has(name)) continue;
    const projectRoot = join(projectsRoot, name), stat = fs.lstatSync(projectRoot);
    check(!stat.isSymbolicLink() && stat.isDirectory(), 'CREATOR_PROJECT_SCOPE', '项目只能位于固定父目录的真实子目录');
    const io = createBoundedProjectIO({ dataRoot: projectRoot });
    const header = JSON.parse(io.readFileSync(join(projectRoot, 'project.json'), 'utf8'));
    if (typeof header.sourceId !== 'string' || !header.sourceId.startsWith('dsh-native-') || header.sourceId === 'dsh-native-blank-v1') continue;
    check(ID.test(header.projectId) && !seen.has(header.projectId), 'CREATOR_PROJECT_SCOPE', '项目 ID 无效或存在重复目录');
    seen.add(header.projectId);
    const profile = JSON.parse(io.readFileSync(join(projectRoot, 'source', 'profile.json'), 'utf8'));
    check(profile.profileId === 'dsh-native-opening-v1' && profile.hostProfile === 'dsh-tavern',
      'CREATOR_PROJECT_SCOPE', '项目不是原 DSH 当前卡编辑档');
    const state = inspectCreatorDocumentProject({ dataRoot: projectRoot, projectId: header.projectId, profile, io });
    const confirmed = state.authorRecords.confirmed.at(-1);
    if (!confirmed || state.version <= 0 || confirmed.version !== state.version) continue;
    const head = JSON.parse(io.readFileSync(join(projectRoot, 'records', String(state.checkpoint.sequence).padStart(8, '0') + '.json'), 'utf8'));
    // A prior confirmed candidate followed by a new unconfirmed action is not
    // the checkpoint eligible for read-applied-copy. Do not resurrect its head.
    if (head.event.kind !== 'confirmed') continue;
    const source = JSON.parse(io.readFileSync(join(projectRoot, 'source', 'document.json'), 'utf8'));
    result.push({ projectId: state.projectId, title: source.data.name, checkpoint: state.checkpoint,
      isBlank: false, readOnly: true, cold: true, confirmedEdit: true });
  }
  return result;
}
