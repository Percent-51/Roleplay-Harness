import { isDeepStrictEqual, types } from 'node:util';
import { copy, fail } from '../../../../cooperative-rp-runtime/protocol.mjs';

export function authorProgramsError(code, message) {
  return Object.assign(new Error(message), { code, publicMessage: message, statusCode: 409 });
}

/** 同步可信登记；固定实例不使用此入口。 */
export function resolveCooperativeAuthorPrograms(work, resolveAuthorPrograms) {
  if (resolveAuthorPrograms === undefined) return undefined;
  if (typeof resolveAuthorPrograms !== 'function') throw new TypeError('resolveAuthorPrograms must be a synchronous function');
  const programs = resolveAuthorPrograms(copy(work));
  if (types.isPromise(programs)) {
    Promise.prototype.then.call(programs, undefined, () => {});
    throw authorProgramsError('COOPERATIVE_AUTHOR_PROGRAM_INVALID', '作者程序登记必须同步完成。');
  }
  if (programs === undefined) return undefined;
  if (!programs || typeof programs !== 'object' || !programs.binding ||
      ['validateWork', 'validateOperation', 'begin', 'initial', 'surface', 'read'].some(key => typeof programs[key] !== 'function'))
    throw authorProgramsError('COOPERATIVE_AUTHOR_PROGRAM_INVALID', '作者程序登记没有返回完整受信组合。');
  programs.validateWork(work);
  // 原 factory 的 initial() 提供已经完整校验的 canonical binding；公开登记不能
  // 用另一份 JSON 声明覆盖原动作、读面、角色权限或初值，再等 publish 才发现。
  const binding = copy(programs.binding), initial = programs.initial();
  if (!initial || !isDeepStrictEqual(initial.binding, binding))
    fail('WORK_PROGRAM_BINDING_MISMATCH', '保存面不是当前同版程序能力');
  return programs;
}

export function assertCooperativeAuthorProgramBinding(expected, programs) {
  const actual = programs === undefined ? undefined : copy(programs.binding);
  if (!isDeepStrictEqual(expected, actual))
    throw authorProgramsError('COOPERATIVE_AUTHOR_PROGRAM_BINDING_CHANGED', '作品程序绑定已改变，请恢复准确登记或重新预览。');
  return actual;
}
