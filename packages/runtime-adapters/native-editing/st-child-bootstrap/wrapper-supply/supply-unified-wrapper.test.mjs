import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { Script, createContext } from 'node:vm';
import { NativeApi } from '../../../sillytavern/native-api.mjs';
import { createStNativeEditingAccessor } from '../../st-provider/native-client.mjs';
import { supplyStNativeEditingProviderSource } from '../../st-provider/build-source.mjs';
import { supplyStUnifiedNativeEditingWrapper } from '../supply-unified-wrapper.mjs';

const here = import.meta.dirname;
const scope = { instanceId: 'trusted-wrapper-instance', runtimeId: 'sillytavern', kind: 'settings', workId: null, sessionId: null };
const dto = { contract: 'native-editing@1', scope, revision: 'native-original-r1', fields: [], capabilities: { fields: {}, operations: {} } };

test('complete actual outer wrapper forwards actual factory accessor identity/read/save/error/stop; old omission adds no field', async () => {
  const original = await readFile(path.join(here, '../../../sillytavern/unified-host-candidate.mjs'), 'utf8');
  const after = supplyStUnifiedNativeEditingWrapper({ source: original });
  assert.equal(after.replace('    ...(native?.nativeEditing !== undefined && { nativeEditing: native.nativeEditing }),\n', ''), original);
  assert.throws(() => supplyStUnifiedNativeEditingWrapper({ source: after }), { code: 'ST_EDIT_UNIFIED_SOURCE' });
  assert.throws(() => supplyStUnifiedNativeEditingWrapper({ source: '' }), { code: 'ST_EDIT_UNIFIED_SOURCE' });
  const entry = await readFile(path.join(here, '../../../sillytavern/unified-native-content-entry.candidate.mjs'), 'utf8');
  assert.equal(entry.split('nativeOptions:groupResume?{...options,groupResume}:options').length - 1, 2);
  const stock = await readFile(path.join(here, '../../../sillytavern/index.mjs'), 'utf8');
  const supplied = supplyStNativeEditingProviderSource({ source: stock, providerImport: '../native-editing/st-provider/native-client.mjs' });
  const start = supplied.indexOf('export function createSillyTavernAdapter(options) {');
  const nativeFactory = new Script(`function fail(code,message,retryable=false){return Object.assign(new Error(message),{code,retryable});}\n` +
    supplied.slice(start).replace('export function ', 'function ') + '\ncreateSillyTavernAdapter;').runInContext(createContext({
      path, randomUUID, NativeApi, createStNativeEditingAccessor, Object, TypeError, AbortSignal, setTimeout, clearTimeout,
      fetch: () => assert.fail('no global fetch'), ManagedService: class { constructor() { assert.fail('only Mock service'); } } }));
  const outerFactory = source => new Script(source.replace(/^import .*;\r?\n/gm, '').replace('export function ', 'function ') + '\ncreateStUnifiedHostCandidate;')
    .runInContext(createContext({ Object, JSON, Buffer, URL, URLSearchParams, crypto: { randomUUID },
      createSillyTavernAdapter: nativeFactory, createStUnifiedRpcHost() { assert.fail('no play open'); },
      createStUnifiedRpcBridgeHandler() { assert.fail('no bridge invocation'); }, ST_PLAY_RPC_PREFIX: '/__managed/play-rpc/' }));
  const makeOuter = outerFactory(after), oldOuter = outerFactory(original);
  const calls = []; let starts = 0, stops = 0, failRead = null;
  const options = { distributionRoot: path.resolve('fixture-source'), dataRoot: path.resolve('fixture-data'), controlRoot: path.resolve('fixture-control'),
    fetchImpl: async (url, input) => {
      if (url.endsWith('/csrf-token')) return { ok: true, headers: { getSetCookie: () => ['session=fixture'] }, json: async () => ({ token: 'fixture' }) };
      if (failRead) throw failRead;
      calls.push(JSON.parse(input.body)); return { ok: true, json: async () => ({ ok: true, value: dto }) };
    } };
  const executionServiceFactory = () => ({ state: 'stopped', baseUrl: 'http://fixture.invalid', nativeUrl: 'http://fixture.invalid',
    async start() { starts++; this.state = 'ready'; }, async stop() { stops++; this.state = 'stopped'; } });
  let currentNative = null;
  const createNativeAdapter = nativeOptions => { currentNative = nativeFactory(nativeOptions); return currentNative; };
  const create = nativeOptions => makeOuter({ nativeOptions, executionServiceFactory, createNativeAdapter });
  const old = create(options);
  assert.equal(Object.hasOwn(old, 'nativeEditing'), false); assert.equal(starts, 0);
  const accessorConfig = { instanceId: scope.instanceId, assertAuthorized: () => true };
  const outer = create({ ...options, nativeEditing: accessorConfig });
  assert.equal(outer.nativeEditing, currentNative.nativeEditing); assert.equal(starts, 0); assert.equal(calls.length, 0);
  assert.throws(() => outer.nativeEditing.read(scope), { code: 'ST_NOT_RUNNING' });
  await outer.start(); assert.deepEqual(await outer.nativeEditing.read(scope), dto);
  const save = { scope, revision: dto.revision, changes: [{ id: 'temperature', value: 0.8 }] };
  assert.deepEqual(await outer.nativeEditing.save(save), dto); assert.deepEqual(calls, [{ scope }, save]);
  const originalError = Object.assign(new Error('ORIGINAL_NATIVE_READ'), { code: 'ORIGINAL_NATIVE_IO' });
  failRead = originalError; await assert.rejects(outer.nativeEditing.read(scope), error => error === originalError);
  await outer.stop(); assert.equal(stops, 1); assert.throws(() => outer.nativeEditing.read(scope), { code: 'ST_NOT_RUNNING' });
  failRead = null;
  // Non-enumerable stable Node accessor would be lost by original spread. It
  // must be forwarded without invoking any of its methods or copying it.
  const nonEnumerable = {}; Object.defineProperty(nonEnumerable, 'nativeEditing', { value: outer.nativeEditing });
  const forwarded = makeOuter({ nativeOptions: {}, executionServiceFactory, createNativeAdapter: () => nonEnumerable });
  assert.equal(forwarded.nativeEditing, outer.nativeEditing);
  const previouslyLost = oldOuter({ nativeOptions: {}, executionServiceFactory, createNativeAdapter: () => nonEnumerable });
  assert.equal(Object.hasOwn(previouslyLost, 'nativeEditing'), false);
  const absent = makeOuter({ nativeOptions: {}, executionServiceFactory, createNativeAdapter: () => ({}) });
  assert.equal(Object.hasOwn(absent, 'nativeEditing'), false);
});
