import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Both host switches are synchronous. Keep them outside the asynchronous settings queue.
export function activationFile(directory) {
  const file = join(directory, 'enabled.json');
  return {
    read(initial) {
      try {
        const value = JSON.parse(readFileSync(file, 'utf8'));
        return value?.enabled === true ? 'on' : 'off';
      } catch (error) {
        if (error.code === 'ENOENT') return initial;
        if (error instanceof SyntaxError || error.code === 'EISDIR') return 'off';
        throw error;
      }
    },
    save(flag) {
      mkdirSync(directory, { recursive: true });
      const temp = `${file}.${randomUUID()}.tmp`;
      try {
        writeFileSync(temp, JSON.stringify({ enabled: flag === 'on' }) + '\n', { flag: 'wx', mode: 0o600, flush: true });
        renameSync(temp, file);
      } catch (error) {
        if (error.code !== 'EEXIST') {
          try { unlinkSync(temp); } catch (cleanup) { if (cleanup.code !== 'ENOENT') throw cleanup; }
        }
        throw error;
      }
    },
  };
}
