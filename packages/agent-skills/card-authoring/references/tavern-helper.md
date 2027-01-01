# 酒馆助手（TavernHelper / JS-Slash-Runner）写卡 API 实战手册

纯酒馆高阶卡用助手脚本和楼层前端 iframe 实现状态同步、按钮交互、世界书动态绑定与自定义面板。**只写下列真实存在的 API，绝不编造接口名。**

> 本文是独立制卡协议参考。接口名称和参数可查 `n0vi028` 维护的助手公开文档。历史参考包括助手的类型声明和 `StageDog` 的制卡模板；模板实现不随卡分发。实际可调用范围以目标宿主提供的能力为准。

## 一、选型底线：先问“真需要脚本吗？”

- **普通静态开场按钮（只填草稿不直接发）**：直接用 HTML `<button type="button" data-display-action="fill-draft" data-display-fill-text="...">`，零脚本、零沙箱权限风险。
- **状态面板（只需读写变量并随回复刷新）**：优先声明式 `uiTemplates` 或轻量前端 iframe 读取 `getVariables` / `Mvu.getMvuData`。
- **只有当需要监听酒馆事件、跨楼层联动、动态修改世界书/正则、或按钮触发斜杠发送时**，才编写助手脚本（`data.extensions.tavern_helper.scripts`）或楼层 iframe 脚本。

## 二、七大变量作用域与真实接口

作用域 `VariableOption`（以 `@types/function/variables.d.ts` 为准）：
- `{ type: 'message', message_id?: number | 'latest' }`：消息楼层变量（负数表示倒数深度，如 `-1` 最新楼层；楼层内 iframe 用 `getCurrentMessageId()` 读本楼，绝不拿 `'latest'` 覆盖历史楼层！）
- `{ type: 'chat' }`：当前聊天变量（随存档走，最常用）
- `{ type: 'character' }`：当前角色卡变量（未打开角色卡抛错）
- `{ type: 'script', script_id?: string }`：当前脚本私有变量
- `{ type: 'preset' }` / `{ type: 'global' }` / `{ type: 'extension', extension_id }`（注意：通用跨卡宿主通常禁止普通卡片写 `global`，卡内业务状态优先放 `message` 或 `chat`）

**高频函数**：
- `getVariables(option)`：读取变量表（未写过返回 `{}`，配合全局内置 Lodash `_` 用 `_.get` / `_.has` 取值）。
- `replaceVariables(variables, option)`：整体替换该作用域变量表。
- `updateVariablesWith(updater, option)`：推荐！传入 `(vars) => { ...; return vars; }` 原子更新。
- `insertOrAssignVariables(variables, option)`：按字段合并新增或修改（不抹掉其他键）。
- `deleteVariable(path, option)`：按路径删除字段。

**在提示词里读变量宏**：
- `{{format_message_variable::stat_data}}`（推荐，输出整洁 YAML；带 `$` 前缀的键会被取值宏自动跳过，适合放不给模型看的内部 UI 数据）
- `{{get_message_variable::路径}}` / `{{get_chat_variable::路径}}`

## 三、消息楼层与开场白操作（`chat_message.d.ts`）

- `getChatMessages(range, { role, hide_state, include_swipes })`：
  - `range` 支持单楼 `0`、倒数 `-1` 或区间 `'0-{{lastMessageId}}'`。
  - `include_swipes: true` 时返回 `swipes`、`swipe_id`、`swipes_data`。
- `setChatMessages([{ message_id, message, data, swipes, swipe_id }], { refresh: 'affected' | 'none' | 'all' })`：修改指定楼层正文、数据或切换开局页。
- `createChatMessages([{ role: 'user', message: '...' }])` / `deleteChatMessages([id])`。
- `getCurrentMessageId()`（仅楼层 iframe 内可用）、`getLastMessageId()`。

## 四、斜杠命令与原生发送桥（`slash.d.ts`）

- `await triggerSlash(command)`：把玩家操作交回宿主原生发送链。
  - 典型按钮发话：`await triggerSlash('/send 你推开木门走了进去|/trigger')`（注意正文含竖线 `|` 时宿主管道需正确转义或改用 `createChatMessages` + `triggerSlash('/trigger')`）。
  - 轻量提示优先 `toastr.success('...')` / `toastr.warning('...')` 或卡内非阻塞 Toast，**禁止在沙箱里用 `alert()` / `confirm()` 阻塞流式输出**。

## 五、事件监听与防泄漏（`event.d.ts`）

- `eventOn(event_type, listener)` / `eventOnce` / `eventMakeFirst` / `eventMakeLast`：返回 `{ stop }`；前端面板或脚本关闭时会自动卸载监听，但自定义定时器/观察器仍须在卸载前显式清理。
- `await eventEmit(event_type, ...data)`：发送自定义事件。
- **高频内置事件**：
  - `tavern_events.MESSAGE_RECEIVED` / `MESSAGE_UPDATED` / `CHARACTER_MESSAGE_RENDERED` / `USER_MESSAGE_RENDERED`
  - `tavern_events.CHAT_CHANGED`（切聊天/新开局重挂注入或刷新面板）
  - `tavern_events.GENERATION_AFTER_COMMANDS`（生成前动态注入）
  - MVU 事件见 `mvu` 分册（消费前务必 `await waitGlobalInitialized('Mvu')`）。

## 六、世界书与提示词动态注入（`worldbook.d.ts` & `inject.d.ts`）

- `getWorldbookNames()`、`getCharWorldbookNames('current')`、`getWorldbook(name)`、`replaceWorldbook(name, entries)`、`updateWorldbookWith(name, updater)`。
- 注意 `WorldbookEntry` 在助手 API 里用结构化 `strategy: { type: 'constant' | 'selective', keys, keys_secondary: { logic, keys }, scan_depth }` 与 `position: { type, role, depth, order }`，和原卡 JSON 扁平字段（`keys/secondary_keys/constant/extensions.position`）不同，切勿把两套字段名混写进原卡 JSON！
- `injectPrompts([{ id, position: 'in_chat' | 'none', depth, role, content, should_scan }], { once })` 与 `uninjectPrompts([id])`：
  - `position: 'none', should_scan: true` 可把变量状态送进绿灯关键词扫描而不直接展示给模型。
  - 注入只对当前聊天生效；换聊天需在 `CHAT_CHANGED` 重新判断。

## 七、前端界面与沙箱工程铁则

1. **零外链强依赖优先**：卡内 HTML/CSS/JS 尽量自包含；若确需引用 jsDelivr 等外部脚本（如 MVU 框架），锁定固定 commit 并在备注说明来源与离线退路。
2. **避免正则与宏破坏内嵌 HTML**：通过正则注入大段前端时，注意保护标签与 `$1` 冲突；多楼层面板只保持最新楼层活跃或按需展开，不让几十个历史 iframe 同时跑轮询。
3. **宿主能力如实对齐**：本平台桌面宿主已开放安全沙箱下的变量读取、消息读取、`/send`、`/setvar`/`/getvar`、安全 DOM 代理（`#chat/.mes/.mes_text/mesid`）与只读世界书读取；若某张纯酒馆卡依赖跨卡 `global` 写入、外部联网或直接改写宿主窗口 DOM，须在作者备注标明兼容边界，不假装无依赖。
