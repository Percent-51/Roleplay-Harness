/** Preserve callback identity when the native upload service is Cordis-traced.
 * Only this state-only registration method is bound to its original owner;
 * upload, authentication, Session routing and all other methods stay traced.
 */
export function installNativeFileUploadResolverBinding({ ctx, fileUploads, originalSymbol,
  expectedRegisterAgentResolver }) {
  const owner = fileUploads?.[originalSymbol] ?? fileUploads;
  if (typeof ctx?.effect !== 'function' || typeof originalSymbol !== 'symbol' ||
      owner?.name !== 'fileUploads' || owner.typertRemote?.service !== owner ||
      typeof expectedRegisterAgentResolver !== 'function' ||
      owner.registerAgentResolver !== expectedRegisterAgentResolver ||
      Object.hasOwn(owner, 'registerAgentResolver')) {
    throw Object.assign(new Error('文件上传解析器绑定不匹配当前原生 Service'), {
      code: 'DSHT_NATIVE_FILE_UPLOAD_RESOLVER_BINDING',
    });
  }
  const bound = function registerAgentResolver(resolve) {
    return expectedRegisterAgentResolver.call(owner, resolve);
  };
  return ctx.effect(() => {
    Object.defineProperty(owner, 'registerAgentResolver', {
      configurable: true, writable: true, value: bound,
    });
    return () => {
      if (owner.registerAgentResolver === bound) delete owner.registerAgentResolver;
    };
  }, 'native-file-upload: resolver callback identity');
}
