import { bindAuthorDispatch } from './author-dispatch-kernel.mjs';

const models = new Set(['deepseek-v4.1-flash', '[ASP]gemini-4-hydrogen']);
const route = Object.freeze({ alias: 'sta1n-authorized-author-test', errorPrefix: 'DSHT_AUTHOR_STA1N',
  attemptFile: 'STA1N-AUTHOR-RESPONSES-ATTEMPT.json',
  matchesMetadata: metadata => metadata?.provider === 'sta1n' && models.has(metadata?.model) &&
    metadata?.api === 'openai-responses' && metadata.baseURL === 'https://sta1n.ai/v1' &&
    metadata.configured === true && metadata.credentialSource === 'file' &&
    metadata.secretExported === false && metadata.modelResolved === true });

/** Opt-in author route. The original USER reservation and raw completion witness still own every call. */
export function bindSta1nAuthorDispatch(input, options) {
  return bindAuthorDispatch(input, options, route);
}
