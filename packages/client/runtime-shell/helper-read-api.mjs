/** AT 自有只读投影，每份作者文档安装一次；不载入或复制上游实现。
 * 行为参考：TavernHelper 4.12.2 的 variables.ts / chat_message.ts。
 * StageDog、N0VI028 与 JS-Slash-Runner contributors；原许可及参考范围见
 * docs/third-party-licenses.md「AT 独立 Helper 脚本与读 API」。 */
export function installHelperReadApi(initial, identity) {
  let projection = initial;
  const copy = value => JSON.parse(JSON.stringify(value));
  const fail = (code, message) => { throw Object.assign(new Error(message), { code }); };
  const index = input => {
    const list = projection.messages;
    const latest = input === undefined || input === 'latest';
    const value = latest ? list.findLastIndex(row => !row.is_hidden) : Number(input);
    if (latest && list.length && value === -1) return -1;
    const resolved = value < 0 ? list.length + value : value;
    if (!Number.isInteger(resolved) || resolved < 0 || resolved >= list.length)
      fail('ORIGINAL_UI_MESSAGE_SCOPE', '所请求的变量楼层不存在');
    return resolved;
  };
  const getVariables = (options = { type: 'chat' }) => {
    switch (options.type) {
      case 'message': return copy(projection.messages[index(options.message_id)]?.data ?? {});
      case 'chat': return copy(projection.chat);
      case 'character': return copy(projection.character);
      case 'script': {
        const scriptId = identity.scriptId ?? options.script_id;
        if (!scriptId) fail('ORIGINAL_UI_SCRIPT_SCOPE', '获取脚本变量需要 script_id');
        return copy(projection.scripts[scriptId] ?? {});
      }
      default: fail('ORIGINAL_UI_API_UNSUPPORTED', `AT 尚未接入 ${options.type} 变量 owner`);
    }
  };
  // 常驻开场面板挂在开场层，但它的楼层窗口按「当前最新楼层」解析；消息面板仍绑定自己的楼层。
  const ownFloorIndex = () => {
    if (identity.messageId === 'opening') return index(0);
    const found = projection.messages.findIndex(row => row.messageId === identity.messageId);
    return index(found < 0 ? NaN : found);
  };
  const getCurrentMessageId = () => {
    if (identity.messageId === undefined) fail('ORIGINAL_UI_MESSAGE_SCOPE', '独立脚本没有当前消息楼层');
    // -1 是上游的「最新楼层」整数哨兵：getVariables/getChatMessages 都会把它解析到末楼。
    // 常驻面板在模块顶层只捕获一次 id，返回固定楼号会在第 2 轮起冻结，因此这里给动态哨兵。
    if (identity.messageId === 'opening') return -1;
    return ownFloorIndex();
  };
  const getLastMessageId = () => projection.messages.length - 1;
  const getAllVariables = () => {
    const scopes = [projection.character];
    if (identity.scriptId !== undefined) scopes.push(projection.scripts[identity.scriptId] ?? {});
    scopes.push(projection.chat);
    if (identity.messageId !== undefined) scopes.push(...projection.messages.slice(0, ownFloorIndex() + 1).map(row => row.data));
    return copy(Object.assign({}, ...scopes));
  };
  const getChatMessages = (range, { role = 'all', hide_state = 'all', include_swipes = false } = {}) => {
    const list = projection.messages, last = list.length - 1;
    let source = range.toString().replaceAll('{{lastMessageId}}', String(last));
    if (source.includes('{{messageId}}')) source = source.replaceAll('{{messageId}}', String(ownFloorIndex()));
    const single = /^-?\d+$/.exec(source), pair = /^(-?\d+)-(-?\d+)$/.exec(source);
    if (!single && !pair || !list.length) return [];
    const clamp = n => Math.max(0, Math.min(last, n < 0 ? list.length + n : n));
    const ends = (single ? [Number(source), Number(source)] : [Number(pair[1]), Number(pair[2])]).map(clamp).sort((a, b) => a - b);
    return list.flatMap((row, message_id) => {
      const messageRole = row.extra.type === 'narrator' ? row.role === 'user' ? 'unknown' : 'system' : row.role;
      if (message_id < ends[0] || message_id > ends[1] || role !== 'all' && messageRole !== role ||
        hide_state !== 'all' && row.is_hidden !== (hide_state === 'hidden')) return [];
      const common = { message_id, name: row.name, role: messageRole, is_hidden: row.is_hidden };
      return [copy(include_swipes ? { ...common, swipe_id: 0, swipes: [row.text], swipes_data: [row.data], swipes_info: [row.extra] }
        : { ...common, message: row.text, data: row.data, extra: row.extra,
          swipe_id: 0, swipes: [row.text], swipes_data: [row.data] })];
    });
  };
  const getScriptId = () => {
    if (!identity.scriptId) fail('ORIGINAL_UI_SCRIPT_SCOPE', '消息面板没有独立脚本身份');
    return identity.scriptId;
  };
  const api = Object.freeze({ getVariables, getAllVariables, getChatMessages, getCurrentMessageId, getLastMessageId, getScriptId });
  Object.assign(window, api);
  window.TavernHelper = api;
  return next => { projection = next; };
}
