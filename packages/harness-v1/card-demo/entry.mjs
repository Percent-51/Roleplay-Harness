/**
 * card-demo / entry.mjs
 *
 * 入口只做一件事：**调 agent**。
 *
 * 这个文件里没有：
 *   - 世界书（content/worldbook.json）的路径
 *   - 任何关键词
 *   - 任何检索逻辑
 *   - 任何「如果输入里出现 X 就查 Y」的判断
 *
 * 它不知道 settings.search 存在。查不查、查什么，是 agent 的事；
 * 真查、真读世界书，是宿主的事。
 */

export async function run(api) {
  // 包里只声明了一个 agent（narrator）。这里取清单第一个——
  // 入口不写死名字，所以换一个包、换一批 agent，这段代码不用改。
  const [agentId] = api.agents;

  const result = await api.call(agentId, [{ role: 'user', content: api.turn.input }]);

  api.emitText(result.text);
}
