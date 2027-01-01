import { isAbsolute } from 'node:path';

const MODULE = '@deepseek-ai/dsh-credentials-local';
const ORIGINAL = Symbol.for('cordis.original');
const original = value => value?.[ORIGINAL] ?? value;
const needed = reason => ({ status: 'needs-source', reason });
const stale = () => Object.assign(new Error('受管凭据配置已更换，请从当前生效 owner 重新准备。'), {
  code: 'DESKTOP_CREDENTIAL_SOURCE_STALE',
});

function sourceOwners(editor, Provider, implementationValue) {
  return editor.entries().flatMap(entry => {
    const fiber = entry.fiber;
    if (entry.moduleNamespace?.LocalCredentialProvider !== Provider || fiber?.state !== 2) return [];
    return [...fiber.provisions].filter(implementation => implementation.name === 'credentials'
      && implementation.value === implementationValue).map(implementation => ({ entry, fiber, implementation }));
  });
}

/** Read only the original provider's active configuration, never its credential values. */
export function resolveDesktopCredentialSource({ ctx, localModule, bootstrapDshHome } = {}) {
  const Provider = localModule?.LocalCredentialProvider;
  if (typeof Provider !== 'function' || typeof localModule.resolveSpec !== 'function') {
    return needed('credential-provider-module');
  }
  const credentials = ctx.get('credentials');
  const editor = ctx.get('configEditor');
  if (!(credentials instanceof Provider) || typeof editor?.entries !== 'function') {
    return needed('credential-provider-owner');
  }
  // Cordis service .ctx is a use-site projection. The providing Fiber records the original implementation.
  const implementationValue = original(credentials);
  const matches = sourceOwners(editor, Provider, implementationValue);
  if (matches.length !== 1) return needed('credential-provider-entry');
  const { entry, fiber, implementation } = matches[0], config = fiber.effectiveConfig;
  const path = config.path, configuredHome = config.dshHome;
  const dshHome = path == null && configuredHome == null ? bootstrapDshHome : configuredHome;
  if (path == null && configuredHome == null
    && (typeof bootstrapDshHome !== 'string' || !isAbsolute(bootstrapDshHome))) {
    return needed('credential-bootstrap-home');
  }
  const { filename } = localModule.resolveSpec({ path, dshHome });
  if (typeof filename !== 'string' || !isAbsolute(filename)) {
    throw new TypeError('原 credentials-local 必须解析出绝对文件位置。');
  }
  const assertCurrent = () => {
    const current = ctx.get('credentials');
    const currentEditor = ctx.get('configEditor');
    if (!(current instanceof Provider) || original(current) !== implementationValue
      || original(currentEditor) !== original(editor)) throw stale();
    const owners = sourceOwners(currentEditor, Provider, implementationValue);
    if (owners.length !== 1 || owners[0].entry !== entry || owners[0].fiber !== fiber
      || owners[0].implementation !== implementation
      || fiber.effectiveConfig !== config || config.path !== path || config.dshHome !== configuredHome) throw stale();
  };
  assertCurrent();
  return { status: 'ready-for-composition', credentialStore: { module: MODULE, path: filename }, assertCurrent };
}
