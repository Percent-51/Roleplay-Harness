import { registerHooks } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const fail = () => Object.assign(new Error('原 FileUploads 冷加载源码不匹配'), {
  code: 'DSHT_NATIVE_FILE_UPLOAD_RESOLVER_SOURCE',
});

/** Bind the one state-only registration at original Service construction time. */
export function transformNativeFileUploadResolverSource(source) {
  const text = String(source);
  const matches = [...text.matchAll(/^(\s*)super\(ctx, (["'])fileUploads\2\);$/gm)];
  if (matches.length !== 1 || !text.includes('registerAgentResolver(resolve) {') ||
      text.includes('installNativeFileUploadResolverBinding')) throw fail();
  const match = matches[0];
  const call = '\n' + match[1] + 'installNativeFileUploadResolverBinding({ ctx, fileUploads: this, ' +
    'originalSymbol: nativeFileUploadSymbols.original, ' +
    'expectedRegisterAgentResolver: FileUploads.prototype.registerAgentResolver });';
  const imports = `import { symbols as nativeFileUploadSymbols } from '@deepseek-ai/cordis';\n` +
    `import { installNativeFileUploadResolverBinding } from ${JSON.stringify(new URL('./native-file-upload-resolver.candidate.mjs', import.meta.url).href)};\n`;
  return imports + text.slice(0, match.index) + match[0] + call + text.slice(match.index + match[0].length);
}

/** Explicit process-local cold opt-in. Register before the SDK module is loaded.
 * Does not modify the original SDK files or enable a second upload service. */
export function installNativeFileUploadResolverSource({ runtimeRoot, observed = () => {} }) {
  if (typeof runtimeRoot !== 'string' || !runtimeRoot || typeof observed !== 'function') throw fail();
  const root = resolve(runtimeRoot, 'node_modules/@deepseek-ai/dsh-client-file-upload/lib');
  const targets = new Set(['index.js', 'types/index.js'].map(file => pathToFileURL(resolve(root, file)).href));
  return registerHooks({ load(url, context, nextLoad) {
    const result = nextLoad(url, context);
    if (!targets.has(url)) return result;
    if (result.format !== 'module' || result.source == null) throw fail();
    const source = transformNativeFileUploadResolverSource(Buffer.isBuffer(result.source)
      ? result.source.toString('utf8') : result.source);
    observed(url);
    return { ...result, source };
  } });
}
