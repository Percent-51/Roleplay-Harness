import { join } from 'node:path';
import { isNormalUserAuthorDispatch } from './native-plugin/normal-user-author-plugin.mjs';
import { pathToFileURL } from 'node:url';
import { connectOriginalCreatorOwner } from './creator-owner-registry.candidate.mjs';
import { connectCreatorOwnerIPCReceiver } from './creator-owner-ipc.candidate.mjs';

export const inject = ['tavern', 'agents', 'sessions', 'tools', 'systemPrompt', 'workspaceController', 'sessionController', 'llm'];
export async function apply(ctx, config) {
  const { resolveCardOpening } = await import(pathToFileURL(join(config.sourceRoot, 'tavern-plugin/lib/domain/card-openings.js')).href);
  let authorDispatch = ctx.get('dshCreatorAuthorDispatch');
  if (authorDispatch === undefined && ctx.fiber?.parent?.fiber?.state === 1) {
    const pending = ctx.get('dshCreatorAuthorDispatch', false);
    if (isNormalUserAuthorDispatch(pending)) authorDispatch = pending;
  }
  const normalAuthor = isNormalUserAuthorDispatch(authorDispatch);
  const modelEnabled = Boolean(config.agentOptions || normalAuthor);
  if (authorDispatch && (typeof authorDispatch.reserveAuthor !== 'function' ||
    (authorDispatch.reserveOpeningToolAuthor !== undefined && typeof authorDispatch.reserveOpeningToolAuthor !== 'function') ||
    (authorDispatch.observeNativeOutcome !== undefined && typeof authorDispatch.observeNativeOutcome !== 'function') ||
    (authorDispatch.dispatchNative !== undefined && typeof authorDispatch.dispatchNative !== 'function')))
    throw new TypeError('DSHT_CREATOR_OWNER_AUTHOR_BINDING');
  const domain = connectOriginalCreatorOwner(ctx, { ...config, resolveOpening: resolveCardOpening },
    authorDispatch ? { ...(normalAuthor && { normalAuthorDispatch: authorDispatch }), reserveAuthor: authorDispatch.reserveAuthor.bind(authorDispatch),
      reserveOpeningToolAuthor: authorDispatch.reserveOpeningToolAuthor?.bind(authorDispatch),
      observeNativeOutcome: authorDispatch.observeNativeOutcome?.bind(authorDispatch),
      allowDialogue: authorDispatch.openingDialogue === true,
      allowAuthorCancel: authorDispatch.openingDialogue === true && authorDispatch.authorCancel === true } : {});
  const disconnect = connectCreatorOwnerIPCReceiver({ endpoint: process,
    dispatch: domain.dispatch, logger: ctx.logger,
    ...(authorDispatch?.dispatchNative ? { dispatchNative: authorDispatch.dispatchNative.bind(authorDispatch) } : {}) });
  ctx.effect(() => () => { domain.invalidate(); disconnect(); });
  if (process.connected) process.send({ channel: 'dsh-creator-owner-ready@1', capabilities: { source: true, apply: true,
    download: true, preview: true, author: modelEnabled, recoverPending: true,
    ...(normalAuthor && typeof authorDispatch.beginCurrentAuthor === 'function' && { currentAuthorStop: true }),
    ...(config.creatorProjectRoot && { confirmedProjectOpen: true, appliedCopyRead: true }),
    ...(modelEnabled && authorDispatch?.openingDialogue === true && { openingDialogue: true,
      ...(normalAuthor && authorDispatch.authorDraftResume === true && { authorDraftResume: true }),
      ...(authorDispatch.authorCancel === true && { authorCancel: true }) }),
    ...(modelEnabled && authorDispatch?.openingDialogue === true && config.draftResume === true &&
      config.creatorProjectRoot && { unconfirmedDialogueResume: true }),
    ...(modelEnabled && authorDispatch && { openingGuide: true, openingDiagnosis: true }) } });
}
