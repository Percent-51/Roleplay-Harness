import { AsyncLocalStorage } from 'node:async_hooks';
import { isDeepStrictEqual } from 'node:util';
import { editingError } from '../fields.mjs';

const authorization = new AsyncLocalStorage();

/** Internal Node-only execution context, never transported or exposed in bootstrap. */
export const runNativeEditingAuthorization = (context, operation) => authorization.run(context, operation);

/** Original owner calls this synchronously inside its actual CAS/transaction. */
export function assertNativeEditingAuthorization(scope) {
  const context = authorization.getStore();
  if (!context || !isDeepStrictEqual(context.scope, scope)) throw editingError('NATIVE_EDIT_PERMISSION', '原保存事务没有本笔编辑授权');
  context.assertCurrent('native-cas');
  return true;
}
