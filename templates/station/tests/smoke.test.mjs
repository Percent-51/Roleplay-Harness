/**
 * 冒烟测试（生成后可直接跑）：`node --test tests/smoke.test.mjs`
 *
 * 它证明的是「这个包真的能跑」——用的是**运行时仓库的真实模块**，不是本地副本：
 *
 * 1. 世界包能过 `createWorldState`（引擎入口）；
 * 2. Profile 能过 `validateProfileDefinition`（Profile 接口）；
 * 3. 上下文索引能过 `createContextIndex`（上下文工具面）；
 * 4. 走一步演示链（`rules/rules.json` 的 `demoChain`），版本必须推进；
 * 5. 存档 → 读档（`saveSeedState` → `prepareReferenceSaveImport` →
 *    `applyPreparedSave`），版本/事件/位置一致。
 *
 * 改内容（世界 JSON、索引、规则）之后先跑这个；它红了就说明包不自洽。
 *
 * **不要**用 `node tools/create-game.mjs <dir> --force` 来检查修改：`--force` 会
 * 先**覆盖**生成文件（世界 JSON、规则、索引都在内）再校验，作者的改动会被模板
 * 内容盖掉。检查修改只跑本文件与 `node demo.mjs`。
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  createWorldState, applyMove, applyTake, applyPut, applyOpen, applyClose,
  applyUnlock, applySearch, saveSeedState
} from '{{testsRuntimeRoot}}/reference/engine.mjs';
import {
  prepareReferenceSaveImport, applyPreparedSave
} from '{{testsRuntimeRoot}}/reference/save-import.mjs';
import { validateProfileDefinition } from '{{testsRuntimeRoot}}/src/profile-interface.mjs';
import { createContextIndex } from '{{testsRuntimeRoot}}/src/context-tools.mjs';

import {
  loadManifest, loadWorld, loadOpening, loadIndexEntries, loadRules
} from '../world/load.mjs';

const ACTIONS = {
  move: (state, argument) => applyMove(state, { to: argument }),
  take: (state) => applyTake(state),
  put: (state) => applyPut(state),
  open: (state, argument) => applyOpen(state, { objectId: argument }),
  close: (state, argument) => applyClose(state, { objectId: argument }),
  unlock: (state, argument) => applyUnlock(state, { objectId: argument }),
  search: (state) => applySearch(state)
};

function newState() {
  const opening = loadOpening();
  return createWorldState(loadWorld(), { playerLocation: opening.place });
}

test('manifest：profile / mode / 协议版本都在', () => {
  const manifest = loadManifest();
  assert.equal(typeof manifest.id, 'string');
  assert.equal(manifest.version, '0.1.0');
  assert.equal(manifest.protocolVersion, '0.2.0');
  assert.ok(['exploration', 'intimate', 'hybrid'].includes(manifest.profile));
  assert.ok(['normal', 'sandbox'].includes(manifest.mode));
  assert.ok(['general', 'mature', 'explicit'].includes(manifest.contentRating));
});

test('世界包：createWorldState 能建出 state', () => {
  const world = loadWorld();
  const state = newState();
  assert.equal(state.world.id, world.id);
  assert.equal(state.run.version, 1);
  assert.equal(Object.keys(state.world.places).length, Object.keys(world.places).length);
  assert.equal(state.run.player.location, loadOpening().place);
});

test('Profile：validateProfileDefinition 通过', () => {
  const manifest = loadManifest();
  const profile = JSON.parse(
    // 用 readFileSync 而不是 import assertion：数据就是数据。
    readFileSync(new URL('../profile/profile.json', import.meta.url), 'utf8')
  );
  const normalized = validateProfileDefinition(profile);
  assert.equal(normalized.apiVersion, 1);
  assert.ok(normalized.actions.length > 0);
  assert.equal(normalized.contentPolicy.rating, manifest.contentRating);
});

test('索引：createContextIndex 通过且 id 不重复', () => {
  const entries = createContextIndex(loadIndexEntries());
  assert.ok(entries.length > 0);
  const ids = entries.map((entry) => entry.id);
  assert.equal(new Set(ids).size, ids.length);
});

test('走一步：演示链每一步都提交并推进版本', () => {
  const chain = loadRules().demoChain;
  assert.ok(Array.isArray(chain) && chain.length > 0);

  const state = newState();
  let version = state.run.version;
  for (const step of chain) {
    const [verb, argument] = step.split(':');
    const result = ACTIONS[verb](state, argument);
    assert.equal(result.toolResult.access, 'understood', `${step} 应被理解`);
    assert.equal(result.toolResult.goal, 'completed', `${step} 应完成：${result.toolResult.reason}`);
    assert.ok(state.run.version > version, `${step} 应推进版本`);
    version = state.run.version;
  }
  assert.ok(state.run.events.length >= chain.length);
});

test('存档 → 读档：版本一致、事实一致', () => {
  const state = newState();
  ACTIONS.move(state, loadRules().demoChain[0].split(':')[1]);
  const versionBefore = state.run.version;
  const eventsBefore = state.run.events.length;

  // 真实写盘会经过 JSON：先往返一次，确保存档是纯 JSON。
  const onDisk = JSON.parse(JSON.stringify(saveSeedState(state)));
  const prepared = prepareReferenceSaveImport(state, onDisk);
  assert.equal(prepared.ok, true, `导入应成功：${prepared.ok ? '' : prepared.error?.code}`);

  const restored = applyPreparedSave(state, prepared);
  assert.notEqual(restored, state, '恢复应产出新对象');
  assert.equal(restored.run.version, versionBefore, '版本一致');
  assert.equal(restored.run.events.length, eventsBefore, '事件数一致');
  assert.equal(restored.run.player.location, state.run.player.location, '位置一致');
  assert.equal(restored.world.pack.id, state.world.pack.id, '世界包身份一致');
});
