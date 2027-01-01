/**
 * 演示脚本：`node demo.mjs`
 *
 * 用**运行时仓库的真实引擎**把 `rules/rules.json` 的 `demoChain` 跑一遍，然后
 * 存档 → 读档，比较版本/位置/事件。它不写任何文件，只打印。
 *
 * **退出码是有意义的**（可以直接当 CI 门用）：
 *
 * | 情况 | 退出码 |
 * |---|---|
 * | 演示链每一步都 `goal:'completed'`，且存读档三项一致 | `0` |
 * | 任一步 `goal !== 'completed'`（blocked/failed） | `1` |
 * | 未知动词 / 缺参数 / 动作抛错 / 规则读不出来 | `1` |
 * | 存读档的版本、位置、事件任一不一致，或导入失败 | `1` |
 *
 * 最小骨架的演示链只有 `search` 一步；加内容之后改 `rules/rules.json` 的
 * `demoChain` 即可，不用改这里。
 */

import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

import {
  createWorldState, applyMove, applyTake, applyPut, applyOpen, applyClose,
  applyUnlock, applySearch, saveSeedState
} from '{{runtimeRoot}}/reference/engine.mjs';
import {
  prepareReferenceSaveImport, applyPreparedSave
} from '{{runtimeRoot}}/reference/save-import.mjs';

import { loadManifest, loadWorld, loadOpening, loadRules } from './world/load.mjs';

/** `needsArgument` 为 true 的动词必须写成 `verb:argument`。 */
export const ACTIONS = {
  move: { needsArgument: true, run: (state, argument) => applyMove(state, { to: argument }) },
  take: { needsArgument: false, run: (state) => applyTake(state) },
  put: { needsArgument: false, run: (state) => applyPut(state) },
  open: { needsArgument: true, run: (state, argument) => applyOpen(state, { objectId: argument }) },
  close: { needsArgument: true, run: (state, argument) => applyClose(state, { objectId: argument }) },
  unlock: { needsArgument: true, run: (state, argument) => applyUnlock(state, { objectId: argument }) },
  search: { needsArgument: false, run: (state) => applySearch(state) }
};

const LABELS = {
  move: '移动',
  take: '拿取',
  put: '放下',
  open: '开门',
  close: '关门',
  unlock: '开锁',
  search: '搜索'
};

/** 拆 `verb:argument`；没有冒号时 argument 为 undefined。 */
export function parseStep(step) {
  const separator = String(step).indexOf(':');
  if (separator === -1) return { verb: String(step), argument: undefined };
  return {
    verb: String(step).slice(0, separator),
    argument: String(step).slice(separator + 1)
  };
}

/**
 * 存读档一致性检查：**只比较三项**（版本、玩家位置、事件数），
 * 返回失败描述数组；空数组表示一致。纯函数，方便单测直接喂构造数据。
 */
export function compareRestored(original, restored) {
  const failures = [];
  if (!restored || !restored.run) {
    failures.push('读档结果没有 run');
    return failures;
  }
  if (restored.run.version !== original.run.version) {
    failures.push(`读档版本不一致：${restored.run.version} != ${original.run.version}`);
  }
  if (restored.run.player?.location !== original.run.player?.location) {
    failures.push(
      `读档位置不一致：${restored.run.player?.location} != ${original.run.player?.location}`
    );
  }
  const restoredEvents = Array.isArray(restored.run.events) ? restored.run.events.length : 0;
  if (restoredEvents !== original.run.events.length) {
    failures.push(`读档事件数不一致：${restoredEvents} != ${original.run.events.length}`);
  }
  return failures;
}

/**
 * 收尾：有失败就逐条打印并返回 1，否则返回 0。
 *
 * **只返回退出码，不自己写 `process.exitCode`**——这样单元测试可以直接断言
 * 「失败 → 1、通过 → 0」这条映射，而不会污染测试进程的退出码。
 * 直接运行时由下面的 `process.exitCode = runDemo()` 决定真实退出码。
 */
export function finish(failures, { stderr = console.error } = {}) {
  if (failures.length > 0) {
    stderr(`演示失败（${failures.length} 处）：`);
    for (const failure of failures) stderr(`  - ${failure}`);
    return 1;
  }
  console.log('演示通过：演示链每一步都提交，存读档一致。');
  return 0;
}

function runDemo() {
  const failures = [];
  const manifest = loadManifest();
  const opening = loadOpening();
  const rules = loadRules();
  const state = createWorldState(loadWorld(), { playerLocation: opening.place });

  console.log(`游戏　　：${manifest.name}（${manifest.id}）`);
  console.log(`Profile ：${manifest.profile}　模式：${manifest.mode}`);
  console.log(`开场　　：${opening.text}`);
  console.log(`位置　　：${state.run.player.location}　版本：${state.run.version}`);

  if (!Array.isArray(rules.demoChain) || rules.demoChain.length === 0) {
    failures.push('rules.demoChain 缺失或为空');
  } else {
    for (const step of rules.demoChain) {
      const { verb, argument } = parseStep(step);
      const label = LABELS[verb] ?? verb;
      const title = `${label}${argument ? `（${argument}）` : ''}`;
      const action = ACTIONS[verb];

      if (!action) {
        console.log(`  - ${title}：unsupported_verb　版本 ${state.run.version}`);
        failures.push(`${step}：未知动词（支持 ${Object.keys(ACTIONS).join('/')}）`);
        continue;
      }
      if (action.needsArgument && !argument) {
        console.log(`  - ${title}：missing_argument　版本 ${state.run.version}`);
        failures.push(`${step}：缺参数（应写成 ${verb}:<id>）`);
        continue;
      }

      let result;
      try {
        result = action.run(state, argument);
      } catch (error) {
        const code = error.code ?? error.message;
        console.log(`  - ${title}：error ${code}　版本 ${state.run.version}`);
        failures.push(`${step}：动作抛错 ${code}`);
        continue;
      }

      const completed = result.toolResult.goal === 'completed';
      const detail = completed
        ? `${result.toolResult.commit}`
        : `${result.toolResult.goal}/${result.toolResult.reason}`;
      console.log(`  - ${title}：${detail}　版本 ${state.run.version}`);
      if (!completed) {
        failures.push(`${step}：goal=${result.toolResult.goal} reason=${result.toolResult.reason}`);
      }
    }
  }

  console.log(
    `走动后　：${state.run.player.location}　事件 ${state.run.events.length} 条　版本 ${state.run.version}`
  );

  // 真实写盘会经过 JSON：先往返一次，确保存档是纯 JSON。
  let save;
  try {
    save = JSON.parse(JSON.stringify(saveSeedState(state)));
  } catch (error) {
    failures.push(`存档失败：${error.code ?? error.message}`);
    return finish(failures);
  }

  const prepared = prepareReferenceSaveImport(state, save);
  if (!prepared.ok) {
    failures.push(`读档失败：${prepared.error?.code ?? 'unknown'}`);
    console.log(`读档　　：failed（${prepared.error?.code ?? 'unknown'}）`);
    return finish(failures);
  }

  const restored = applyPreparedSave(state, prepared);
  const differences = compareRestored(state, restored);
  failures.push(...differences);

  console.log(`存档　　：${save.format} v${save.saveVersion}（协议 ${save.protocolVersion}）`);
  console.log(`读档　　：ok　版本一致：${restored.run.version === state.run.version}`);
  console.log(
    `位置一致：${restored.run.player.location === state.run.player.location}`
    + `　事件一致：${restored.run.events.length === state.run.events.length}`
  );

  return finish(failures);
}

const invokedDirectly = process.argv[1]
  ? pathToFileURL(resolve(process.argv[1])).href === import.meta.url
  : false;

if (invokedDirectly) {
  try {
    process.exitCode = runDemo();
  } catch (error) {
    // 世界包/规则读不出来也是失败：打印一行，非零退出，不给假绿。
    console.error(`演示无法运行：${error.code ?? error.message}`);
    process.exitCode = 1;
  }
}
