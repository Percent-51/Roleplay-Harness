import assert from 'node:assert/strict';

export function projectColdMigration({ nativeIndex, agentLoop, parse }) {
  const bindingAnchor = '  const rpcHandlers = Object.assign(Object.create(null),';
  const binding = `  const legacyColdStart = ctx.get('roleplayHarnessLegacyColdStart')
  if (process.env.DSH_TAVERN_COLD_MIGRATION_REQUIRED === '1' && !legacyColdStart) throw new Error('DSHT_COLD_MIGRATION_BOOTSTRAP_MISSING')
  legacyColdStart?.bindNative({
    readChat, updateChat, createStoryTimeline,
    hasLoadedSession: id => Boolean(sessionStore.get(id) || agentRegistry.get(id)),
    activity: chat => backgroundTasks.activity(chat),
    replacementAllowed: () => sessionPatch.replacementAllowed()
  })
` + bindingAnchor;
  const dispatchAnchor = '  async function dispatchMethod(method, args, authority, serverTemplate = false) {\n';
  const dispatch = dispatchAnchor + `    const cold = ctx.get('roleplayHarnessLegacyColdStart')
    if (cold) return cold.dispatch(method, args, authority, serverTemplate, () => dispatchUnmigrated(method, args, authority, serverTemplate))
    return dispatchUnmigrated(method, args, authority, serverTemplate)
  }
  async function dispatchUnmigrated(method, args, authority, serverTemplate = false) {
`;
  const agentGuard = `
\t\tif (process.env.DSH_TAVERN_COLD_MIGRATION_REQUIRED === "1") {
\t\t\tconst cold = this.runtime.ctx.get("roleplayHarnessLegacyColdStart");
\t\t\tif (!cold) throw Object.assign(new Error("Cold migration bootstrap is not installed"), { code: "DSHT_COLD_MIGRATION_PENDING" });
\t\t\tcold.assertAgentAdmission();
\t\t}
`;
  function replace(source, pairs) {
    let value = source;
    for (const [before, after] of pairs) {
      assert.equal(value.split(before).length, 2, 'Fixed original cold migration seam must be unique: ' + before);
      value = value.replace(before, after);
    }
    let restored = value;
    for (const [before, after] of [...pairs].reverse()) restored = restored.replace(after, before);
    assert.equal(restored, source); parse(value, { ecmaVersion: 'latest', sourceType: 'module' });
    return value;
  }
  const nativePairs = [[bindingAnchor, binding], [dispatchAnchor, dispatch]];
  const agentPairs = ['\tasync create(id, options = {}, meta = {}) {', '\tasync createAgent(ownerCtx, options) {',
    '\tresumeWith(ownerCtx, persistence, options) {'].map(before => [before, before + agentGuard]);
  return { nativeIndex: replace(nativeIndex, nativePairs), agentLoop: replace(agentLoop, agentPairs),
    nativeSeams: nativePairs.length, agentSeams: agentPairs.length, reversedExact: true };
}
