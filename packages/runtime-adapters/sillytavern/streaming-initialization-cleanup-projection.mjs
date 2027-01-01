const START = '    async generate() {\n';
const END = '\n}\n\n/**\n * Constructs a prompt';
const drift = message => Object.assign(new Error(message), { code: 'ST_UNIFIED_SOURCE_DRIFT' });

/** Add only the owned factory drain seam; preserve the complete original body/catch. */
export function projectStStreamingInitializationCleanup(source) {
  if (typeof source !== 'string' || source.includes('worldRuntimeStreamingInitializationDrain') || source.split(START).length !== 2) {
    throw drift('ST streaming initialization owner anchor missing or repeated');
  }
  const start = source.indexOf(START) + START.length;
  const stop = source.indexOf(END, start);
  if (stop < 0 || source.slice(start, stop).indexOf('\n    }') !== source.slice(start, stop).lastIndexOf('\n    }')) {
    throw drift('ST streaming initialization method boundary changed');
  }
  const closing = source.lastIndexOf('\n    }', stop);
  const originalBody = source.slice(start, closing);
  if (!originalBody.startsWith('        if (this.messageId == -1) {') ||
      !originalBody.endsWith('        return this.result;') ||
      !originalBody.includes('            this.messageId = await this.onStartStreaming(this.firstMessageText);\n            await delay(1);') ||
      !originalBody.includes('for await (const { text, swipes, logprobs, toolCalls, state } of this.generator())')) {
    throw drift('ST streaming initialization original body changed');
  }
  const replacement = `        // worldRuntimeStreamingInitializationDrain: accepted initialization IO is never raced or cancelled.
        const worldRuntimeSseDrain = this.generator.worldRuntimeSseDrain;
        let worldRuntimeSseHasPrimaryError = false;
        let worldRuntimeSsePrimaryError;
        try {
${originalBody}
        } catch (error) {
            worldRuntimeSseHasPrimaryError = true;
            worldRuntimeSsePrimaryError = error;
            throw error;
        } finally {
            if (typeof worldRuntimeSseDrain === 'function') {
                await worldRuntimeSseDrain({ hasPrimaryError: worldRuntimeSseHasPrimaryError, primaryError: worldRuntimeSsePrimaryError });
            }
        }`;
  return source.slice(0, start) + replacement + source.slice(closing);
}