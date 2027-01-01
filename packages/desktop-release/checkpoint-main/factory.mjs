import { isDeepStrictEqual } from 'node:util';
import { createOriginalNativeLifecycleBootstrapProvider } from './original-native-lifecycle-bootstrap-provider.mjs';

const factories = new WeakMap();
const fail = (code, message) => Object.assign(new Error(message), { code });

/** Main-only: reuse the original early port; the caller later supplies its actual realm and NativeStore. */
export async function createOriginalCheckpointMain({ app, session, intent, original }) {
  if (!original || typeof original !== 'object')
    throw fail('DESKTOP_02_CHECKPOINT_REQUIRED', '需要同代原 private capabilities。');
  const previous = factories.get(original);
  if (previous) {
    if (previous.app !== app || previous.session !== session || previous.intent !== intent)
      throw fail('NORMAL_EARLY_CHANNEL', '同 private capabilities 不可更换 app/Session/intent。');
    return previous.pending;
  }
  const pending = initialize({ app, session, intent, original });
  factories.set(original, { app, session, intent, pending });
  return pending;
}

async function initialize({ app, session, intent, original }) {
  if (intent?.contract !== 'rph-normal-launch-intent/v1'
    || typeof app?.getPath !== 'function' || typeof session?.fromPartition !== 'function'
    || typeof original.channelReady?.then !== 'function'
    || ['assertTrustedOwner', 'assertTrustedPrimaryOwner', 'connectPrimary', 'readOriginalJobIdentity'].some(name => typeof original[name] !== 'function'))
    throw fail('DESKTOP_02_CHECKPOINT_REQUIRED', '需要原 Electron 对象、intent 与已认证原 channel。');
  await original.channelReady;
  const owner = original.lifecycleOwner;
  if (original.assertTrustedOwner(owner) !== true
    || !isDeepStrictEqual(owner.ticket, intent.ticket)
    || !isDeepStrictEqual(owner.readPrivateState().generation, intent.generation))
    throw fail('NORMAL_OWNER_REJECTED', 'checkpoint 必须属于原 intent/ticket/generation。');

  const bootstrap = createOriginalNativeLifecycleBootstrapProvider({
    channel: original.channel,
    readOriginalJobIdentity: pid => original.readOriginalJobIdentity(pid),
    assertTrustedOwner: original.assertTrustedOwner,
    assertTrustedPrimaryOwner: original.assertTrustedPrimaryOwner,
    browserStorageRoot: original.browserStorageRoot,
    registryRoot: original.registryRoot,
  });
  const usage = bootstrap.provider({ app, session, intent });
  const checkpoint = usage.connectEarlyCheckpoint({
    app, session, intent, owner, externalLifecycle: original.externalLifecycle,
  });
  return Object.freeze({
    ...checkpoint,
    // A failed late native attach is not permission to sign an unscoped successful exit.
    async beforeProductStop() {
      const prior = checkpoint.readPrivateBindingState().lastFailure;
      if (prior) throw prior;
      const facts = await checkpoint.beforeProductStop();
      const failure = checkpoint.readPrivateBindingState().lastFailure;
      if (failure) throw failure;
      return facts;
    },
    originalPrimaryAvailable(primary) {
      // Check the original realm's primary first; a rejected replacement must not become trusted.
      checkpoint.originalPrimaryAvailable(primary);
      original.connectPrimary(primary);
    },
    createNativeFactory(binding) {
      if (binding?.lifecycleOwner !== undefined && binding.lifecycleOwner !== owner)
        throw fail('NORMAL_OWNER_REJECTED', '原 native factory 不可换 lifecycle owner。');
      return bootstrap.createNativeFactory({ ...binding, lifecycleOwner: owner });
    },
    bindNative(binding) {
      if (binding?.lifecycleOwner !== undefined && binding.lifecycleOwner !== owner)
        throw fail('NORMAL_OWNER_REJECTED', '原 native instance 不可换 lifecycle owner。');
      return bootstrap.bindNative({ ...binding, lifecycleOwner: owner });
    },
    readNormalCleanupErrors: bootstrap.readNormalCleanupErrors,
  });
}
