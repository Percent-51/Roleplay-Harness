// Build-time projection for the dedicated ST document's canonical openai.js.
// Stock/default sources and the stream factory's public interface stay intact.
const errorAnchor = `                tryParseStreamingError(response, rawData);
                const parsed = JSON.parse(rawData);

                if (canMultiSwipe`;
const pipeAnchor = `        response.body.pipeThrough(eventStream);`;
const readAnchor = `                const { done, value } = await reader.read();
                if (done) return;`;
const loopAnchor = `            while (true) {
${readAnchor}`;
const loopTail = `                yield { text, swipes: swipes, logprobs: parseChatCompletionLogprobs(parsed), toolCalls: toolCalls, state: state };
            }`;

export function projectStOpenAiSseErrorCandidate(source) {
  if (typeof source !== 'string' || source.includes('worldRuntimeSerializedSseError') ||
      source.split(errorAnchor).length !== 2) {
    throw Object.assign(new Error('Fixed ST native SSE iterator error anchor missing or repeated'), { code: 'ST_UNIFIED_SOURCE_DRIFT' });
  }
  source = source.replace(errorAnchor, `                tryParseStreamingError(response, rawData);
                const parsed = JSON.parse(rawData);
                // worldRuntimeSerializedSseError: the stock reporter displays then swallows its own throw.
                if (parsed?.error) {
                    const error = new Error(getChatCompletionErrorMessage(parsed, response));
                    if (typeof parsed.error?.code === 'string') error.code = parsed.error.code;
                    throw error;
                }

                if (canMultiSwipe`);
  return projectStOpenAiSseIteratorCleanupCandidate(source);
}

/** Build-time delta over the caller's cumulative body; preserves all other edits. */
export function projectStOpenAiSseIteratorCleanupCandidate(source) {
  if (typeof source !== 'string' || source.includes('worldRuntimeSseIteratorCleanup') ||
      [pipeAnchor, readAnchor, loopAnchor, loopTail].some(anchor => source.split(anchor).length !== 2)) {
    throw Object.assign(new Error('Fixed ST native SSE iterator cleanup anchor missing or repeated'), { code: 'ST_UNIFIED_SOURCE_DRIFT' });
  }
  source = source.replace(pipeAnchor, `        // worldRuntimeSseIteratorCleanup: retain the real provider pipe outcome.
        const worldRuntimeSsePipe = response.body.pipeTo(eventStream.writable).then(
            () => ({ failed: false }),
            error => ({ failed: true, error }),
        );`);
  const begin = source.indexOf(loopAnchor);
  const end = source.indexOf(loopTail, begin) + loopTail.length;
  const originalLoop = source.slice(begin, end);
  const ownedLoop = originalLoop.replace(readAnchor, `                let result;
                try {
                    result = await reader.read();
                } catch (error) {
                    readerEnded = true;
                    throw error;
                }
                const { done, value } = result;
                if (done) { readerEnded = true; return; }`)
    .split('\n').map(line => '    ' + line).join('\n');
  return projectStOpenAiSseInitializationDrainCandidate(source.replace(originalLoop, `            let readerEnded = false;
            let hasPrimaryError = false;
            let primaryError;
            try {
${ownedLoop}
            } catch (error) {
                hasPrimaryError = true;
                primaryError = error;
                throw error;
            } finally {
                const cleanupErrors = [];
                let cancelled = false;
                try {
                    if (!readerEnded) {
                        cancelled = true;
                        await reader.cancel(primaryError);
                    }
                } catch (error) {
                    cleanupErrors.push(error);
                }
                reader.releaseLock();
                const piping = await worldRuntimeSsePipe;
                // Successful cancellation rejects pipeTo with its exact reason.
                if (piping.failed && !(cancelled && piping.error === primaryError) &&
                    !(hasPrimaryError && piping.error === primaryError) && !cleanupErrors.includes(piping.error)) {
                    cleanupErrors.push(piping.error);
                }
                if (cleanupErrors.length) {
                    if (!hasPrimaryError) {
                        const [error, ...secondary] = cleanupErrors;
                        for (const extra of secondary) console.error('Original ST SSE stream cleanup failed:', extra);
                        throw error;
                    }
                    for (const error of cleanupErrors) console.error('Original ST SSE stream cleanup failed:', error);
                }
            }`));
}
const factoryAnchor = `        const reader = eventStream.readable.getReader();
        return async function* streamData() {`;
const functionEnd = `        };
    } else {`;
const oldCleanup = `            } finally {
                const cleanupErrors = [];
                let cancelled = false;
                try {
                    if (!readerEnded) {
                        cancelled = true;
                        await reader.cancel(primaryError);
                    }
                } catch (error) {
                    cleanupErrors.push(error);
                }
                reader.releaseLock();
                const piping = await worldRuntimeSsePipe;
                // Successful cancellation rejects pipeTo with its exact reason.
                if (piping.failed && !(cancelled && piping.error === primaryError) &&
                    !(hasPrimaryError && piping.error === primaryError) && !cleanupErrors.includes(piping.error)) {
                    cleanupErrors.push(piping.error);
                }
                if (cleanupErrors.length) {
                    if (!hasPrimaryError) {
                        const [error, ...secondary] = cleanupErrors;
                        for (const extra of secondary) console.error('Original ST SSE stream cleanup failed:', extra);
                        throw error;
                    }
                    for (const error of cleanupErrors) console.error('Original ST SSE stream cleanup failed:', error);
                }
            }`;

/** Delta over the previously approved iterator-cleanup body, including cumulative edits. */
export function projectStOpenAiSseInitializationDrainCandidate(source) {
  if (typeof source !== 'string' || !source.includes('worldRuntimeSseIteratorCleanup') || source.includes('worldRuntimeSseFactoryDrain') ||
      [factoryAnchor, functionEnd, '            let readerEnded = false;', oldCleanup].some(anchor => source.split(anchor).length !== 2)) {
    throw Object.assign(new Error('ST streaming factory drain anchor missing or repeated'), { code: 'ST_UNIFIED_SOURCE_DRIFT' });
  }
  source = source.replace(factoryAnchor, `        const reader = eventStream.readable.getReader();
        // worldRuntimeSseFactoryDrain: ownership starts before generator initialization.
        let readerEnded = false;
        reader.closed.then(() => { readerEnded = true; }, () => { readerEnded = true; });
        let worldRuntimeSseDrainPromise;
        const worldRuntimeSseDrain = ({ hasPrimaryError = false, primaryError } = {}) => {
            if (!worldRuntimeSseDrainPromise) {
                worldRuntimeSseDrainPromise = Promise.resolve().then(async () => {
                    const cleanupErrors = [];
                    let cancelled = false;
                    try {
                        if (!readerEnded) {
                            cancelled = true;
                            await reader.cancel(primaryError);
                        }
                    } catch (error) {
                        if (!(signal.aborted && error === signal.reason)) cleanupErrors.push(error);
                    }
                    reader.releaseLock();
                    const piping = await worldRuntimeSsePipe;
                    if (piping.failed && !(cancelled && piping.error === primaryError) &&
                        !(hasPrimaryError && piping.error === primaryError) &&
                        !(signal.aborted && piping.error === signal.reason) && !cleanupErrors.includes(piping.error)) {
                        cleanupErrors.push(piping.error);
                    }
                    if (cleanupErrors.length) {
                        if (!hasPrimaryError) {
                            const [error, ...secondary] = cleanupErrors;
                            for (const extra of secondary) console.error('Original ST SSE stream cleanup failed:', extra);
                            throw error;
                        }
                        for (const error of cleanupErrors) console.error('Original ST SSE stream cleanup failed:', error);
                    }
                });
            }
            return worldRuntimeSseDrainPromise;
        };
        const streamData = async function* streamData() {`);
  source = source.replace('            let readerEnded = false;\n', '');
  source = source.replace(oldCleanup, `            } finally {
                await worldRuntimeSseDrain({ hasPrimaryError, primaryError });
            }`);
  return source.replace(functionEnd, `        };
        Object.defineProperty(streamData, 'worldRuntimeSseDrain', { value: worldRuntimeSseDrain });
        return streamData;
    } else {`);
}