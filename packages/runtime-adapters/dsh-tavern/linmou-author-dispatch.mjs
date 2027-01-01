import { bindAuthorDispatch } from './author-dispatch-kernel.mjs';

const route = Object.freeze({ alias: 'linmou-authorized-native-test', errorPrefix: 'DSHT_AUTHOR_LINMOU',
  attemptFile: 'LINMOU-AUTHOR-RESPONSES-ATTEMPT.json',
  matchesMetadata: metadata => metadata?.provider === 'linmou' && metadata?.model === 'deepseek-v4.1-flash' &&
    metadata?.api === 'openai-responses' && metadata.modelResolved === true &&
    metadata.credentialReference === 'harness-live-test/linmou' && metadata.upstreamHost === 'vr.linmouapi.us.ci' });

/** Original entry point, metadata gate, error namespace and attempt receipt. */
export function bindLinmouAuthorDispatch(input, options) {
  return bindAuthorDispatch(input, options, route);
}
