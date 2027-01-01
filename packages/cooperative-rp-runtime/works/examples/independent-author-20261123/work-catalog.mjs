import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { validateWork } from '../../../work.mjs';

export const rainroomId = 'raintrace-screening-room';
const works = new Map([
  ['1.0.0', validateWork(JSON.parse(readFileSync(new URL('./work-v1.json', import.meta.url), 'utf8')))],
  ['1.1.0', validateWork(JSON.parse(readFileSync(new URL('./work-v2.json', import.meta.url), 'utf8')))],
]);
const error = (code, message) => Object.assign(new Error(message), { code });

export function getRainroomWork(version) {
  const work = works.get(version);
  if (!work) throw error('INDEPENDENT_AUTHOR_VERSION_UNREGISTERED', `《雨痕放映室》未登记版本：${version}`);
  return structuredClone(work);
}

export function assertRainroomWork(work) {
  if (work?.id !== rainroomId) throw error('INDEPENDENT_AUTHOR_WORK_UNREGISTERED', '此factory只接收《雨痕放映室》的完整Work。');
  const expected = getRainroomWork(work.version);
  if (!isDeepStrictEqual(work, expected))
    throw error('INDEPENDENT_AUTHOR_WORK_DRIFT', `《雨痕放映室》${work.version}完整Work与登记来源不一致。`);
  return expected;
}
