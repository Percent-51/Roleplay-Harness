import assert from 'node:assert/strict';

/** Two reversible tokens on the FULL original/final-writer projection.
 * The caller supplies its reviewed complete input; existing cold resolve and
 * ModuleLoader ownership gates still choose/install the resulting full file. */
export function addControlledNativeRequestWitness(source) {
  const changes = [
    { before: '\t\treturn markAgentLoopRequest(Object.freeze({\n\t\t\t...header.config,',
      after: '\t\tconst withMemoryWitness = this.loopCtx.get("roleplayHarnessNativeMemoryHost")?.stampNativeRequest ?? (request => request);\n\t\treturn markAgentLoopRequest(Object.freeze(withMemoryWitness({\n\t\t\t...header.config,' },
    { before: '\t\t\tsessionId: this.session.id,\n\t\t\tsignal\n\t\t}));\n\t}\n};',
      after: '\t\t\tsessionId: this.session.id,\n\t\t\tsignal\n\t\t})));\n\t}\n};' },
  ];
  let output = source;
  for (const change of changes) {
    assert.equal(output.split(change.before).length - 1, 1, '准确原请求接缝须唯一；源变化不能猜补');
    output = output.replace(change.before, change.after);
  }
  let reversed = output;
  for (const change of [...changes].reverse()) reversed = reversed.replace(change.after, change.before);
  assert.equal(reversed, source, '请求见证接缝完整逆转须等原输入');
  return { source: output, changes };
}
