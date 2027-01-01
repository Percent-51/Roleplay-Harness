import { isDeepStrictEqual } from 'node:util';

export const coldMigrationBootstrapUrl = new URL('./index-cold-migration-bootstrap-r2.candidate.mjs', import.meta.url).href;
const gate = 'roleplayHarnessLegacyColdStart';
const fail = message => Object.assign(Error(message), { code: 'DSHT_COLD_MIGRATION_CONFIG' });

/** Input is the already composed original profile plus the managed bridge row.
 * Return an overlay only; never mutate a profile or erase configured agents. */
export function createColdMigrationStartupPatch({ entries, config }) {
  const all = [];
  function visit(rows) {
    if (!Array.isArray(rows)) throw fail('需要原有效配置entry列表');
    for (const row of rows) {
      all.push(row);
      if (row.group && Array.isArray(row.config)) visit(row.config);
    }
  }
  visit(entries);
  const exact = (id, name) => {
    const found = all.filter(row => row.id === id);
    if (found.length !== 1 || found[0].name !== name || found[0].disabled === true)
      throw fail('缺少唯一启用的准确原启动行：' + id);
    return found[0];
  };
  const native = exact('dsh-tavern', 'dsh-tavern-plugin');
  const agent = exact('agent-loop', '@deepseek-ai/dsh-agent-loop');
  exact('roleplay-harness-native-bridge', coldMigrationBootstrapUrl);
  if (!config?.memoryTimelineMigration || config.memory?.enabled !== true)
    throw fail('冷恢复配置须明确原增强意图及唯一迁移请求');
  const identity = config.memoryTimelineMigration.identity, row = config.memory.bindings?.[0];
  if (config.memory.bindings?.length !== 1 || !identity || !row ||
      row.chatId !== identity.chatId || row.scope?.runtimeId !== 'dsh-tavern' ||
      row.scope.workId !== identity.workId || row.scope.sessionId !== identity.sessionId ||
      row.scope.branchId !== identity.branchId || row.playerName !== identity.playerName || row.narratorName !== identity.narratorName)
    throw fail('冷启动请求与原唯一binding不一致');
  if (agent.config?.agents !== undefined && (!Array.isArray(agent.config.agents) || agent.config.agents.length !== 0))
    throw fail('原声明Agent非空，不能在恢复装配中删掉或抢先运行');
  const inject = entry => {
    if (entry.inject !== undefined && !Array.isArray(entry.inject)) throw fail('原inject必须为数组，不能丢失现有条件');
    return [...new Set([...(entry.inject || []), gate])];
  };
  const patches = [
    { id: native.id, inject: inject(native) },
    { id: agent.id, inject: inject(agent) },
    { id: 'roleplay-harness-native-bridge', config: structuredClone(config) },
  ];
  // Keep the complete configuration rather than normalizing defaults or agent IDs.
  if (!isDeepStrictEqual(patches[2].config, config)) throw fail('原配置无法完整保存');
  return { patches, environment: { DSH_TAVERN_COLD_MIGRATION_REQUIRED: '1' },
    bootstrapModule: coldMigrationBootstrapUrl,
    runnerModule: new URL('../native-cli-migration-cold.candidate.mjs', import.meta.url).href };
}
