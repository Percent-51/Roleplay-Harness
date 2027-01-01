/**
 * 世界包加载器（作者只改数据，不改这里）。
 *
 * 把 `world/` 下的四个分片拼成运行时认识的世界包形状，再交给
 * `createWorldState`。拼装规则固定，所以改地点/连接/物件/道具只需要改 JSON。
 *
 * 分片约定：
 * - `world/places.json`      `{ <placeId>: { id, name, skylight?, dark? } }`
 * - `world/connections.json` 数组，每项 `{ from, to, doorId?, bidirectional?, minutes? }`
 * - `world/objects.json`     `{ <objectId>: { id, name, place, ... } }`
 * - `world/items.json`       `{ <itemId>: { itemId, name, weight, ... } }`
 *
 * 这里**不做**任何校验：结构校验交给 `tools/create-game.mjs` 的
 * `validateWorldPackage`，引擎语义校验交给 `createWorldState`。
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const packageRoot = join(here, '..');

function readJson(name) {
  return JSON.parse(readFileSync(join(here, name), 'utf8'));
}

/** 读取 `manifest.json`（生成包的包清单）。 */
export function loadManifest() {
  return JSON.parse(readFileSync(join(packageRoot, 'manifest.json'), 'utf8'));
}

/**
 * 读取并拼装世界包。
 *
 * 返回的对象可以直接喂给 `createWorldState(world, { playerLocation })`；
 * `rules` 原样并入（`rules/rules.json` 的 `intentAliases` → `pack.intentAliases`）。
 */
export function loadWorld() {
  const manifest = loadManifest();
  const rules = readJson('../rules/rules.json');
  const npcsFile = readJson('../npcs/npcs.json');
  return {
    id: manifest.id,
    pack: {
      id: manifest.id,
      version: manifest.version,
      ...(npcsFile.defaultNpcLocation ? { defaultNpcLocation: npcsFile.defaultNpcLocation } : {}),
      intentAliases: rules.intentAliases ?? {}
    },
    places: readJson('places.json'),
    connections: readJson('connections.json'),
    objects: readJson('objects.json'),
    items: readJson('items.json'),
    // 除运行时认识的三个字段外，**只**额外保留 `profile`（作者档案），不整份透传
    // npc 对象：`summary` / `knowledge` 等仍不进 `world.npcs`。档案是 persona 投影的
    // 唯一来源（`src/persona-projection.mjs`，白名单只有 `profile.voice`）。
    npcs: Object.fromEntries(
      Object.entries(npcsFile.npcs ?? {}).map(([id, npc]) => [
        id,
        {
          id,
          name: npc.name,
          role: npc.role,
          ...(npc.profile === undefined ? {} : { profile: npc.profile })
        }
      ])
    ),
    rules: {
      ...(rules.time ? { time: rules.time } : {}),
      ...(rules.weather ? { weather: rules.weather } : {})
    }
  };
}

/** 开场位置（来自 `prompts/style.json` 的 `opening.place`）。 */
export function loadOpening() {
  return readJson('../prompts/style.json').opening;
}

/** 上下文索引条目（未规范化；喂给 `createContextIndex` 之前请先校验）。 */
export function loadIndexEntries() {
  const index = readJson('../index/index.json');
  return index.entries;
}

/** 规则参数（含动作别名、边界、演示链）。 */
export function loadRules() {
  return readJson('../rules/rules.json');
}
