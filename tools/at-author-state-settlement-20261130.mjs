import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createOfficialSta1nConnection } from '../tests/multi-runtime/main/sta1n-official-connection.mjs';
import { nativeMessages } from '../tests/multi-runtime/main/sta1n-native-transport.mjs';
import { evidenceRoot, historicalRoot, packFor, replay, writeJson } from '../tests/agent-tavern-runtime/author-state-fixtures.mjs';

assert.equal(process.argv[2], 'authorized-one-settlement', 'Only the explicit one-ticket authorization may invoke this entry.');
const directory = path.join(evidenceRoot, 'live');
fs.mkdirSync(directory); // Exclusive marker: never issue a second upstream call under this authorization.
let connection, calls = 0;
try {
  const pack = packFor('W041');
  writeJson(path.join(directory, 'pack.json'), pack);
  connection = await createOfficialSta1nConnection({ model: 'deepseek-v4.1-flash', enableReasoningTiers: true,
    retryPolicy: { mode: 'normal', maxRetries: 0 } });
  writeJson(path.join(directory, 'connection.json'), connection.metadata);
  const result = await replay({ pack, directory: path.join(directory, 'saves'), complete: async request => {
    assert.equal(calls, 0, 'TICKET_LIMIT_NO_UPSTREAM_CALL');
    calls++;
    writeJson(path.join(directory, 'request.json'), { ...request, signal: undefined });
    const response = { text: '', chunks: [], observations: [], finish: null };
    const observer = { bind(effective) {
      response.effective = { provider: effective.provider, model: effective.model };
      const record = row => response.observations.push(row); record.onStreamEvent = () => {}; return record;
    }, reportError() { response.observationError = true; } };
    fs.appendFileSync(path.join(directory, 'tickets.jsonl'), JSON.stringify({ event: 'admitted', calls, role: 'settlement',
      writerSource: `${historicalRoot}/live/W041-writer.txt`, writerGenerated: false, startedAt: new Date().toISOString() }) + '\n');
    try {
      for await (const event of connection.stream({ messages: nativeMessages(request.messages),
        maxTokens: request.generation.maxOutputTokens, reasoningEffort: 'off', temperature: 0, signal: request.signal }, observer)) {
        response.chunks.push(event);
        if (event.type === 'text-delta') response.text += event.text;
        if (event.type === 'usage') response.usage = event.usage;
        if (event.type === 'finish') response.finish = event.reason;
      }
      if (response.finish?.failure) throw Object.assign(new Error(response.finish.failure.message), { code: response.finish.failure.code });
      assert.equal(response.finish?.kind, 'stop');
      return { text: response.text, finishReason: 'stop', usage: response.usage };
    } catch (error) { response.error = { code: error.code ?? error.name, message: error.message }; throw error; }
    finally {
      writeJson(path.join(directory, 'response.json'), response);
      fs.appendFileSync(path.join(directory, 'tickets.jsonl'), JSON.stringify({ event: 'terminal', calls,
        endedAt: new Date().toISOString(), finish: response.finish, usage: response.usage ?? null, error: response.error ?? null }) + '\n');
    }
  } });
  const state = result.after.state;
  const passed = result.settlement.status === 'settled' && state.player.name === '周砚' && state.inventory.length === 8 &&
    state.inventory.every(row => typeof row.count === 'number' && typeof row.tier === 'string' && typeof row.cat === 'string');
  writeJson(path.join(directory, 'SUMMARY.json'), { calls, passed, settlement: result.settlement,
    inventory: state.inventory, evidenceKind: 'historical-real-writer-new-real-settlement-independent-cold-read',
    writerSource: `${historicalRoot}/live/W041-writer.txt`, writerGeneratedThisRun: false });
  console.log(JSON.stringify({ calls, passed, settlement: result.settlement.status, code: result.settlement.code,
    name: state.player.name, items: state.inventory.length, resultFile: path.join(directory, 'SUMMARY.json') }));
  if (!passed) process.exitCode = 1;
} catch (error) {
  writeJson(path.join(directory, 'ERROR.json'), { calls, code: error.code ?? error.name, message: error.message });
  process.exitCode = 1;
  console.error(error);
} finally { await connection?.close(); }
