import { rainroomId, getRainroomWork } from './work-catalog.mjs';
import { createRainroomPrograms } from './programs.mjs';

export { getRainroomWork, createRainroomPrograms };

// 供原options.resolveAuthorPrograms消费；同id漂移不降成Work-only。
export function resolveAuthorPrograms(work) {
  if (work?.id !== rainroomId) return undefined;
  return createRainroomPrograms(work);
}
