import assert from 'node:assert/strict';

/** Full original LLM only. Preserve its adapter registration, preparation,
 * projections, failure chunks and iteration; add one final authorization seam. */
export function addNativeMemoryDispatchBoundary(source) {
  const marker = 'export const NATIVE_MEMORY_DISPATCH_VERSION = 2;\n';
  const helper = `import { nativeProviderDispatchFailure } from ${JSON.stringify(new URL('./native-memory-fetch-boundary.candidate.mjs', import.meta.url).href)};\n`;
  assert.ok(!source.includes('NATIVE_MEMORY_DISPATCH_VERSION'), '不能重复装原LLM派发投影');
  const changes = [
    { before: '\t\tasync *adapterStream(options, prepared) {\n\t\t\tlet iterator;',
      after: '\t\tasync *adapterStream(options, prepared) {\n\t\t\tlet iterator;\n\t\t\tlet first;\n\t\t\tlet authorizing = false;' },
    { before: '\t\t\t\titerator = dispatch(this.forAdapter(projectedOptions, adapter))[Symbol.asyncIterator]();',
      after: '\t\t\t\tconst finalOptions = this.forAdapter(projectedOptions, adapter);\n\t\t\t\tconst memoryHost = this.ctx.get("roleplayHarnessNativeMemoryHost");\n\t\t\t\tif (memoryHost?.beginNativeDispatch) {\n\t\t\t\t\tauthorizing = true;\n\t\t\t\t\tconst started = await memoryHost.beginNativeDispatch(finalOptions, () => {\n\t\t\t\t\t\tauthorizing = false;\n\t\t\t\t\t\tconst iterator = dispatch(finalOptions)[Symbol.asyncIterator]();\n\t\t\t\t\t\tconst first = Promise.resolve(iterator.next());\n\t\t\t\t\t\tfirst.catch(() => {});\n\t\t\t\t\t\treturn { iterator, first };\n\t\t\t\t\t}, adapter);\n\t\t\t\t\tauthorizing = false;\n\t\t\t\t\titerator = started.iterator;\n\t\t\t\t\tfirst = started.first;\n\t\t\t\t} else iterator = dispatch(finalOptions)[Symbol.asyncIterator]();' },
    { before: '\t\t\t} catch (error) {\n\t\t\t\tyield adapterFailureChunk(error, options.signal);\n\t\t\t\treturn;\n\t\t\t}\n\t\t\tlet completed = false;',
      after: '\t\t\t} catch (error) {\n\t\t\t\tif (authorizing && !options.signal?.aborted) throw error;\n\t\t\t\tyield adapterFailureChunk(error, options.signal);\n\t\t\t\treturn;\n\t\t\t}\n\t\t\tlet completed = false;' },
    { before: '\t\t\t\t\t\tconst next = await iterator.next();',
      after: '\t\t\t\t\t\tconst next = await (first ?? iterator.next());\n\t\t\t\t\t\tfirst = undefined;\n\t\t\t\t\t\tconst controlFailure = nativeProviderDispatchFailure(options);\n\t\t\t\t\t\tif (controlFailure && !options.signal?.aborted) throw controlFailure;' },
    { before: '\t\t\t\t\t} catch (error) {\n\t\t\t\t\t\tcompleted = true;\n\t\t\t\t\t\tyield adapterFailureChunk(error, options.signal);',
      after: '\t\t\t\t\t} catch (error) {\n\t\t\t\t\t\tcompleted = true;\n\t\t\t\t\t\tconst controlFailure = nativeProviderDispatchFailure(options);\n\t\t\t\t\t\tif (controlFailure && !options.signal?.aborted) {\n\t\t\t\t\t\t\ttry { await iterator.return?.(); }\n\t\t\t\t\t\t\tcatch (cleanupError) { controlFailure.nativeDispatchCleanupError = cleanupError; }\n\t\t\t\t\t\t\tthrow controlFailure;\n\t\t\t\t\t\t}\n\t\t\t\t\t\tyield adapterFailureChunk(error, options.signal);' },
  ];
  let output = source;
  for (const change of changes) {
    assert.equal(output.split(change.before).length - 1, 1, '原LLM准确接缝须唯一，不猜补漂移');
    output = output.replace(change.before, change.after);
  }
  let reversed = output;
  for (const change of [...changes].reverse()) reversed = reversed.replace(change.after, change.before);
  assert.equal(reversed, source, '派发投影全文逆转须等原LLM');
  return { source: marker + helper + output, marker, helper, changes };
}
