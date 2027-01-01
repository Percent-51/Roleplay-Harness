/**
 * card-demo / mock.mjs
 *
 * 这是**模型替身**，不是 harness 的一部分。
 *
 * 它代替的是「模型在读到身份 + skill + 卡面之后，决定这句要不要查、查什么，
 * 以及查到结果之后怎么写」这一步。它**不代替**工具：它不会去读世界书，
 * 也不会调用搜索函数——它只会发出 toolRequests，剩下的由宿主做。
 *
 * 它认识的词写在 `QUERY_CANDIDATES` 里。这是「模型的词汇量」，
 * 不是「世界书的索引」：世界书里有什么，这个文件一概不知道。
 * （`井` 就是故意留在词汇量里、但世界书里没有的词——用来跑空命中。）
 */

/** 这个替身「认得」的具体名词。真实模型靠语义判断，这里靠一张小词表。 */
const QUERY_CANDIDATES = ['门', '玄关', '客厅', '大厅', '沙发', '井'];

/** 这个替身唯一会请求的工具 */
const LOOKUP_TOOL = 'settings.search';

/**
 * @param {Object} packet
 * @returns {{text?: string, toolRequests?: {toolId: string, args: Object}[]}}
 */
export function behavior(packet) {
  const input = firstUserMessage(packet);
  const character = packet.card?.character ?? {};
  // 已经提交的历史回合。这是「这一回合能看见之前几回合」的唯一来源，
  // 由宿主放进 packet（不是工具，也不是 entry 自己攒的）。
  const history = Array.isArray(packet.history) ? packet.history : [];

  const alreadyLooked = (packet.messages ?? []).some((message) => message.role === 'tool');

  if (!alreadyLooked) {
    // ① 判断：这句话里有没有我需要查的实体？
    const query = pickQuery(input);
    if (query !== null) {
      // ② 决定查什么 —— 只发请求，不执行
      return { toolRequests: [{ toolId: LOOKUP_TOOL, args: { query } }] };
    }
    // 不需要查：直接演
    return { text: narrateWithoutLookup({ character, history }) };
  }

  // ③ 宿主已经把结果送回来了。读它，然后写。
  return { text: narrateWithHits({ character, history, hits: readToolResult(packet) }) };
}

/**
 * @param {Object} packet
 */
function firstUserMessage(packet) {
  const user = (packet.messages ?? []).find((message) => message.role === 'user');
  return user ? String(user.content ?? '') : '';
}

/**
 * @param {string} input
 * @returns {string|null}
 */
function pickQuery(input) {
  for (const candidate of QUERY_CANDIDATES) {
    if (input.includes(candidate)) return candidate;
  }
  return null;
}

/**
 * 工具结果必须是数组。工具报错不会走到这里（宿主会整回合失败），
 * 所以「拿到非数组」属于协议违约，直接抛。
 *
 * @param {Object} packet
 * @returns {{keywords: string[], text: string}[]}
 */
function readToolResult(packet) {
  const toolMessage = [...(packet.messages ?? [])].reverse().find((message) => message.role === 'tool');
  if (toolMessage === undefined) {
    throw new Error('mock: expected a tool result message, found none');
  }
  let parsed;
  try {
    parsed = JSON.parse(toolMessage.content);
  } catch {
    throw new Error('mock: tool result is not JSON');
  }
  if (!Array.isArray(parsed)) {
    throw new Error('mock: tool result is not an array');
  }
  return parsed;
}

/**
 * 查到了：**不照抄条目**，只把条目里最具体的那一句落地成动作。
 * 条目文本换了，这句话就跟着换。
 *
 * @param {{character: Object, history: any[], hits: {keywords: string[], text: string}[]}} context
 */
function narrateWithHits({ character, history, hits }) {
  const lead = identityOf(character);
  const echo = recallOf(history);

  if (hits.length === 0) {
    // 空命中：世界书里确实没有。不编、不假装。
    return `${echo}${lead}。你说的那处，她想了想，想不起有什么可讲的——不是瞒着，是那儿本来就没有。`;
  }

  const hit = hits[0];
  const keyword = hit.keywords?.[0] ?? '那里';
  const concrete = lastClause(hit.text);
  return `${echo}${lead}。你说到${keyword}，她往那边偏了下头——${concrete}，这处她比谁都熟。`;
}

/**
 * 不查：照样能演。
 * @param {{character: Object, history: any[]}} context
 */
function narrateWithoutLookup({ character, history }) {
  return `${recallOf(history)}${identityOf(character)}。她没去翻什么，只是把手边的东西挪了挪，等你把话说完。`;
}

/**
 * 「上一回合玩家说过什么」。history 是**已提交**的会话记录，由宿主放进 packet。
 * 没有历史时返回空串——这句话一个字都不多。
 *
 * 这是「第二轮能看见第一轮」在输出层的落地：改掉第一轮的输入，第二轮的正文就会跟着变。
 *
 * @param {any[]} history
 */
function recallOf(history) {
  if (!Array.isArray(history) || history.length === 0) return '';
  const last = history[history.length - 1];
  const said = typeof last?.input === 'string' ? last.input.trim() : '';
  if (said === '') return '';
  return `她还记得你上一句说的是「${said}」。`;
}

/**
 * @param {Object} character
 */
function identityOf(character) {
  const name = character.name ?? '她';
  const identity = firstClause(character.description ?? '');
  return identity === '' ? name : `${name}是${identity}`;
}

/**
 * 取角色描述的第一小句，用来给她一个身份。
 * @param {string} description
 */
function firstClause(description) {
  const parts = String(description)
    .split(/[，,。；;]/)
    .map((part) => part.trim())
    .filter(Boolean);
  return parts[0] ?? '';
}

/**
 * 取条目里最后一小句（通常是最具体的那个细节），去掉句末标点。
 * 「玄关的门是一扇老式木门，推的时候门轴会响。」→「推的时候门轴会响」
 *
 * @param {string} text
 */
function lastClause(text) {
  const parts = String(text)
    .trim()
    .replace(/[。！？!?]\s*$/, '')
    .split(/[，,，]/)
    .map((part) => part.trim())
    .filter(Boolean);
  return parts.length === 0 ? String(text).trim() : parts[parts.length - 1];
}
