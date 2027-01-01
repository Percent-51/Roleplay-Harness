# Agent-Tavern：一个主笔、一份硬状态、可分叉的故事

Phase 1 提供原创 Node 内核，不安装产品、不调用真实模型。作者作品和通用角色卡都转成 `agent-tavern-pack/v1`；宿主注入流式主笔与异步结算器，玩家自由输入始终可用。

## 开一局《长夜灯笼客栈》

```js
import { createSessionStore, createAgentTavernEngine, createAgentTavernMemory,
  lanternInnPack, projectVisualUi } from '../packages/agent-tavern-runtime/index.mjs';

const store = createSessionStore({ directory: './agent-saves', pack: lanternInnPack });
const session = store.create({ workspaceId: 'local', sessionId: 'night-1' });
const memory = createAgentTavernMemory({ filename: './agent-saves/archive.sqlite', store });
const engine = createAgentTavernEngine({ store, memory,
  writer: async function* (request) {
    // 对接宿主已有模型流；这里只演示回放数据，绝不自行发现连接或凭据。
    yield { type: 'delta', text: '门外的灯笼忽然灭了一盏。' };
    yield { type: 'finish', finishReason: 'stop' };
  },
  settle: async ({ settlementRequest }) => {
    // 接已有结算器：消费 request.messages 与 request.generation；只选择给出的 actionId。
    const catalog = JSON.parse(settlementRequest.messages[1].content).actionCatalog;
    return { stateDelta: { clues: { add: 1 } }, optionIds: catalog.slice(0, 2).map(row => row.actionId), advanceOutline: false };
  },
});
const delivered = await engine.play({ sessionId: session.sessionId, input: '我推开客栈的门。',
  onDelta: event => process.stdout.write(event.text),
  onStatus: event => console.log(event.label) });
// 正文已交付，结算无需阻塞阅读。
const settlement = await delivered.settlement;
const surfaces = projectVisualUi({ pack: lanternInnPack, session: store.read(session.sessionId),
  archive: memory.directory(session.sessionId) });
await engine.close();
memory.close();
```

## 作品、状态与宿主边界

### 同一作品用 JSON 或 PNG 交给宿主

`card-carrier.mjs` 提供 `createAgentTavernCard(pack)`、`exportAgentTavernJson(card)`、`exportAgentTavernPng(coverPng, card, options)` 和 `importAgentTavernCard(input)`。作品卡固定头为 `rphRuntime:'agent-tavern'`、`displayName:'Agent-Tavern（Agent 酒馆）'`、`schemaVersion:'agent-tavern-pack/v1'`、`packFormat:'agent-tavern-card/v1'`，正文在 `pack` 字段；不使用通用卡导入入口猜测其运行系统。

载体先用 `normalizePack` 校验，保存原始纯JSON作品，不把运行时补齐的默认值写回原作品。JSON导出按对象键的UTF-16序排序、数组保持顺序、UTF-8编码、无BOM或尾换行；键序和空白不同的同值输入会规范成相同字节。非有限数、负零、函数、循环、访问器、稀疏数组和JSON会丢弃的附加属性明确拒绝，不静默损失数据。导出→导入→再导出保持字节一致。

PNG封面由调用者提供，原生CRC32校验块边界、结构与校验和；载体写入 `agent-tavern-card` 关键词。默认UTF-8 `iTXt`，`{chunkType:'iTXt',compress:true}` 使用原生zlib压缩；`{chunkType:'tEXt'}` 使用 `base64:` 标记的UTF-8 JSON，避免中文被Latin-1损坏。导入还支持标准ASCII JSON的tEXt。JSON正文、base64正文与iTXt解包不设固定16MiB应用层上限，完整读取、校验与保存，不截断内容；可处理的实际大小受Node字符串、Buffer和可用内存限制。当前接口仍在内存中解析整份JSON，不是流式解析。导出替换既有同关键词载体，保留其他封面块及像素数据；重复载体导入拒绝。模块仅处理数据，没有脚本执行入口。

导入返回 `{ok:true,card,pack,format}`，PNG另含 `coverPng`（移除载体后的原封面）与 `png:{chunkType,compress}`。把返回的封面和png选项用于再导出可复现本模块产生的PNG字节。失败返回 `{ok:false,error:{code,message,...}}`：`CARD_HEADER_MISSING`、`CARD_HEADER_INVALID`、`CARD_RUNTIME_MISMATCH`、`CARD_VERSION_UNSUPPORTED`、`CARD_SCHEMA_VERSION_UNSUPPORTED`、`CARD_SCHEMA_INVALID`、`CARD_JSON_INVALID`、`CARD_DATA_INVALID`、`CARD_PNG_INVALID`、`CARD_PNG_CRC_INVALID`、`CARD_PNG_METADATA_MISSING`、`CARD_PNG_METADATA_DUPLICATE` 或 `CARD_PNG_METADATA_INVALID`；导出与创建失败抛出带同类 `code` 的错误。宿主依据错误码提示，不尝试另一运行系统或当作通用角色卡降级导入。

### 两种风格，按作品ID选择

`examplePacks` 为只读示例列表，`listExamplePacks()` 返回 `{id,title,version}` 轻目录，`getExamplePack(id)` 返回完整只读作品，未知ID抛 `EXAMPLE_NOT_FOUND`。`lantern-inn` 是古典奇幻《长夜灯笼客栈》；`midnight-line` 是都市悬疑《零点后的空号》，三位夜班人物、三幕调查与公开选择，线索核验、录音获取、许可与当前地点由轻量变量维护。第二套行动全部显式写 `when`，道具和移动关联 `resourceIds`；没有录音副本就不出现使用录音副本的建议。两套作品都从 `index.mjs` 导出，宿主可列出并选择，无新增产品接线。

```js
import { listExamplePacks, getExamplePack, createAgentTavernCard,
  exportAgentTavernJson, exportAgentTavernPng, importAgentTavernCard }
  from '../packages/agent-tavern-runtime/index.mjs';

const choices = listExamplePacks();
const card = createAgentTavernCard(getExamplePack('midnight-line'));
const json = exportAgentTavernJson(card);
const png = exportAgentTavernPng(coverBytes, card);
const restored = importAgentTavernCard(png);
if (!restored.ok) throw Object.assign(new Error(restored.error.message), restored.error);
const identical = exportAgentTavernPng(restored.coverPng, restored.card, restored.png);
```

### 作品与存档仍沿用同一校验链

- `pack.mjs` 校验 JSON 数据、角色、世界书目录、三层剧本 `chapters/beats`、开场白、变量表和 UI 声明。禁止函数、未知变量、非法推进条件、执行式 UI。`importCardToPack({input})` 只调用自研通用映射器；ZIP 字节调用自研 `.charx` 解包入口。未能迁移的作者机制列在 `adaptation`，不执行原脚本、不假装机制已迁移。
- 世界书正文通过关键词、常驻标记和 `knownBy` 受权选择；静态前缀只含公开常驻规则，未受权内容既不进前缀，也不进动态目录。幕后专有设定不向主笔默认泄漏。
- `store.mjs` 是硬状态唯一 owner。整数／数值变量仅接收 `{add}` 或 `{set}`，布尔／枚举／文本仅接收 `{set}`；按 `min/max/enum/maxLength` 校验整个增量后一起提交，非法增量不截断、不静默修正。正文里的数值与标签不产生状态写入。
- 保存格式为 `agent-tavern-save/v1`。每个存档维护分支、单调 `revision`、当前节点、原始玩家输入、主笔正文及结算前／后状态快照。JSON 写入同目录独占临时文件，`fsync` 后原子 rename；读取会校验包 ID／版本和完整状态。一个目录由一个 store 实例写入；多个 Node 可冷读，跨进程多写不在此阶段契约内。
- `editTurn` 编辑玩家输入或正文后丢弃后续楼层，回滚至该楼结算前状态，清除其结算并递增修订。`retryTurn` 移除该楼及后续楼层，返回原玩家输入，供 `engine.regenerate` 重演；失败仍保留重试前的原子存档。`branchFromTurn` 保留指定楼层及其有效结算，在新 session／branch 中继续；原分支不变。复制分叉时不复制另一分支的玩家私有记忆编辑。

## 设定按需检索，作者规则独立供给

AT 产品宿主从第一次发送起就能查阅原生作品的公开世界书，不需要先保存一次引擎设置。直接装入宿主的原生包有世界书但没声明 `settingInjection` 时，预览和实发沿用作品库导入时的空策略 `{}`，按原生规则选取相关内容并提供查阅工具。作品已声明的策略、玩家已保存的调参和 ST 原卡执行路径各按原契约处理。没有本次可读的条目就不提供查书工具。

启用 `settingInjection` 的作品先按原卡执行器选取常驻、关键词命中和作者门槛允许的条目，完整正文仍按原位置注入。`directory.required_entries` 独立列出这些必读条目的 `id/title`，并标明 `injected:true`；它不受场景相关性、搜索词或目录分页影响，主笔无需再读已注入正文。ST 保真层的选择、概率、冷却和插入语义不变。

探索目录的 `items` 按场景相关性给出 `id/title`，不设固定条数，不携带关键词或正文；`entryCount` 是全部公开受权条目数。四个只读工具访问同一 `writerLore` 与既有 BM25 索引：

二期把读取决策交给现有 writer agent，不另开一个模型规划器。每轮先核对已注入的 `required_entries`，再看独立的 `rule_entries` 首页与 `ruleEntryCount/ruleNextOffset`：规则候选复用 `identifyWorldbookStateRule`，同时纳入作者常驻标记、`[InitVar]` 和明确的规则／机制／系统标题；`stateSchema` 本身仍由原请求供给。候选不等于本轮已激活的规则，尚未注入的条目由 agent 按本轮问题读原文，区分适用条件后再回答；工具读取不执行触发器，也不改变关键词、概率、冷却或递归的所有权。公开规则不必先命中关键词才能从 `list({family:"rules"})` 找到，私有和禁用条目不进入这条通道。

玩家泛问“查一下规则”“这世界怎么运作”时，search 路由到规则候选族；有具体对象时按原标题、原关键词的连续字面匹配优先，再沿用 BM25 和其原文明确别名链。玩家仅说“我上次那个东西”时，search 从最近一轮玩家输入、已发生正文和当前状态的字符串中寻找真实出现的原标题／关键词，把依据放在 `decision` 中；多义结果保留多个候选，不编造指代。没有可核对锚点时返回需要澄清的决策，agent 可继续查现有记忆工具或询问玩家。条目标题族可用 `title` 字面筛选，分类只用可核对的规则识别结果，不生成作者未写的设定。

原生作品中，模糊指代（`recent-authored-anchor`）只采用当世、同版的上一轮问答。若上一世最后一句是“我去旧码头”，新一世首问“我上次那个东西”不能据此指向旧码头。上一轮所附的查书回执明确指向旧版时也不采用。当前状态中的标题或关键词仍可单独作证；没有依据时返回 `needs-clarification`。未传入当世信息的旧入口沿用上一轮的世次。明查标题、按号读取和作者原有触发不变。

原生作品不必为游玩中出现的新叫法补写关键词。例如玩家问过码头的寄存牌，船工在回答中称它为“铜片”。玩家后来只问铜片，主笔仍有机会找到寄存规则：

- 仅在启用场景选择时，用本支、同版、当世且当前仍在主笔窗口中的已结对话找线索。进入新一世后，即使上世的对话仍在窗口中，也不沿用它的称呼；旧答所附的查书回执明确指向另一版本时也不采用。新叫法在可查原书里找不到，只能指向一段正文，且同轮玩家原话能同时对上一个条目的标题和另一处正文细节，才提示该条。候选有歧义、来自待选行动、旧稿或只剩摘要时，不代选。
- 若“铜片”只出现在作者已从主笔历史收起的页脚，目录和主动搜书都不能据此指向寄存牌。正文也说过“铜片”时仍可定位。两种缓存布局都按本次送给主笔的同一对问答核对；作者原定的触发条件和主动按号查原条照旧。
- 提示只给当前可读的静态条目地址和标题，不把对话写成作者别名，也不注入正文。直接搜索新叫法没有原书结果时，可返回同一条对话线索，标明来由；字面正文检索仍只匹配原书。主笔按需读原文，再结合实际经历判断。既不把曾经打听当作已经领取，也不把背包空当作从未领取。

保留原触发的导入卡不自动提供这种提示。场景选择已开启时，主笔主动搜索玩家本轮明说的称呼，且整个可读书目没有原命中，才可按上述条件从当前主笔实际看到的同一问答找回地址。只用本支同周目的可见原话，不从正则删掉的内容、被替换的本轮输入或跨版旧答补词。结果标为 `decision.route: "recent-exchange"`，仍受标题、规则族与分页约束；它只能说明这段对话值得核对，不保证是同一个东西。原书命中、原卡触发、字面检索与读权不变。

长局里，问答可能已经退出近期对话，却以完整剧情日记重新交给了主笔。此时主动搜索也可从这段问答找到原条地址，标为 `decision.route: "recalled-exchange"`。只认本次自动退窗后实际供给、与本支同版同周目的已结原楼逐字相符的日记。沿用原作对历史的提示正则；内容被改写或依赖深度、只有目录摘要、玩家手记或手选范围时不补。若这个称呼还出现在另一段可用问答中，仍须先辨明，不能用新旧顺序代选。除了查书时能利用已经收到的经历，不增加首帧内容或跨楼记录。

- `agent_tavern_read_setting({id})` 读取单条原文。正文已经在本轮上下文中时返回 `alreadyInjected:true` 和 ID、标题，不重复发送正文。已知模型窗口时，单次结果最多使用当前剩余输入容量的一半，保留下一次查阅与生成空间；小于该额度的原文仍完整返回。超过额度时返回原文首页和 `{handle,offset,nextOffset,totalCharacters,truncated:true}`，按 `agent_tavern_read_setting({handle,offset:nextOffset})` 接续；偏移以 Unicode 字符计数，使用回执值，不跳页。句柄只在当前生成中有效，跨生成或未知句柄明确拒绝。
- `agent_tavern_search_settings({query,limit?,offset?,family?,title?})` 按相关性与剩余模型窗口供给，不设默认条数或工程最大值；`total` 是排序后真实候选数，`offset/nextOffset/truncated` 支持在同一查询中继续。原标题、原关键词连续匹配排在分词命中前，索引候选不在第 200 条截断。 例如主笔搜“青湖 渡口”，先保留作者原来就有空格的标题或关键词；合写后恰为完整标题或一整项关键词“青湖渡口”时，也排在正文零散提到两词的条目前。只合并一行汉字查询中的横向空白，不拼接前后两次查找，不改变作者触发、正文检索或标题筛选。
- `agent_tavern_list_settings({offset?,limit?,family?,title?})` 按作者顺序浏览 ID、标题，默认从 0 开始；未指定 `limit` 时按剩余模型窗口供给全部可容纳的完整项。`family:"rules"` 独立查询全部公开规则候选，`title` 只筛选原标题字面，返回 `total/nextOffset`。
- `agent_tavern_grep_settings({query,regex?,caseSensitive?,limit?,offset?,family?,title?})` 在全部公开受权正文中执行字面子串或原生正则搜索，不设固定命中条数，返回首个命中的前后各 40 字片段；默认字面、不区分大小写，`nextOffset` 继续同一结果集，片段以外的条件按 ID 查原文。三个目录工具的显式 `limit` 可为任意正安全整数，仅表示调用者本次主动选择的条数。

例如检索“行李牌”只找到一条寄存须知，开头说可以领取，但末尾写着领过不能再领。主笔主动做字面正文检索时，若在它指定的范围内**总共只命中一条**，默认平衡模式可以在这一次结果中用 `text` 交付该条完整静态原文，取代 `snippet`。只给片段时仍须点读才能确认全文。片段不因没有省略号而变成全文。

- 先装同批明读、原目录和已有材料，再用整个请求的余量试装。新增开销不高于下一次重复携带该结果、按 ID 点读以及返回条目信封的估算开销。不会为此挤掉已交原文或改变模型输出预留。多命中只取一项、正则查询、动态条目和没有可靠容量时仍按原约。浏览、标题搜索和被动激活不因此变成读全文。
- 只在当前可读、当前修订且原文一致时提供；同批点读优先。已在场时不重复，折叠失去正文后可再按 ID 读取。`read_tool_result` 仍按原检索回执的码点读取，原件与历史不追加全文。免去一次追查的机会不等于模型实际用了该限制，也不赋予作者规则本轮触发或直接写入的权限。

主笔在当前帧查看关键词书的目录、搜索结果或正文片段时，若同一 ID 的全文就在本帧，条目可附 `alreadyInjected:true`。这和点读时的含义相同；没有标记不推断未读。只在已知余量内附加，不减少正文或可见目录项。原回执、分页偏移和下轮历史不写入这项即时提示。

工具回执沿既有工具回合直接进入下一次 writer 的 `messages`，不再把未查询的全文补进请求。`settingInjectionTrace` 区分 `author-rule/supplement/tool-read`；`settingContext` 分别计量作者规则、场景补读、agent 读取和目录的估算 token。可配置的 `maxToolRounds` 默认 12 批，防止无限查阅；轮次用尽有明确提示，仍请求调用则报 `MODEL_TOOL_LIMIT`。目录超窗时先按相关性缩探索目录，再缩规则候选并更新续页位置，记录 `SETTING_DIRECTORY_REDUCED`；全部工具、规则总数和原作者必读清单保留。工具目录回执按实际剩余窗口选择完整项，必要材料或累计回执装不下时仍报 `SETTING_CONTEXT_EXCEEDED`，不裁剪作者规则。

每页完整保留原文对应片段，页边界不拆 Unicode 字符；trace 标明 `partial` 与读取范围，完整读完才标 `injected`。已供给页不重复计量，同一 ID 再读返回当前续读位置。窗口未知时完整读取和查询；剩余容量连回执与一个字符都装不下时明确报 `SETTING_CONTEXT_EXCEEDED`，不返回假成功。句柄支持分段读取原文，不扩大模型的总上下文容量；累计页和其它必要材料仍接受原窗口检查。自动记忆、历史和作者必读正文的窗口契约不变。

检索复测固定使用一期 54 组的原查询与目标 ID，分别报告默认前 10 条覆盖与同查询分页可达率，没有目标的组标为不可评估。规则覆盖同时报告原作者初始正文覆盖、规则候选首页覆盖、全部规则候选分页覆盖和实际工具读取；不得把候选可读率改称正文已读率。原分类器识别项作为固定分母，新增常驻／初始化／规则标题项另列数量。无法供给按私有／禁用、未激活、窗口不足、模型未读或语义锚点不足分类；真实模型自然调用与落盘／冷读另行验证。

参考/复用自：dsh-tavern `tavern-plugin/lib/tools/worldbook-files.js`、`lib/domain/worldbook-files.js` 与 `lib/domain/body-generation-worldbook.js`（AGPL-3.0），ElecKoi `packages/client/features/dsh-client-roleplay/src/host/setting-library-tools.mjs`（AGPL-3.0）的必读清单分离设计；自写理由：复用本项目受权索引与原卡执行器，适配已有单条 ID 和 writer 工具回合，不新增文件树或解析器。

## 前台快正文，后台带围栏结算

### 只有声明了输出格式，主笔才附带状态协议

主笔注入以 `authorState.protocol === 'MVU'`／`'merge'`、`authorSettlement.stateProtocol === 'XB_STATE'` 为明确声明；原 `variableUpdateRules` 或已启用世界书中的 `<UpdateVariable>`、`<status>`、`<变量>`、`<<<AUTHOR_STATUS>>>` 等协议标记，以及“输出格式”等格式声明也可确认作者输出要求。键名、类型、description 和 example 等字段定义本身不算输出协议。

确认声明后，只在全部历史与世界书之后注入一次宿主输出要求：完整回应玩家，作者明确声明的协议按原格式、字段、分隔符和原位置提交；仅在作者明确要求时附带更新分析，不重复提交同一次变化，协议不能替代剧情。开头、字段说明与 UI 模板不再另催交或统一移到末尾，MVU 的 `<UpdateVariable>` 块与既有解析结算链保持不变。未确认声明时，只要求剧情正文与后台维护状态，不注入协议、状态 JSON 或变量更新措辞；`stateFieldRules` 仍供叙事理解与后台维护，字段定义和示例不自行派生输出块。该规则作用于注入侧，不增加显示层 JSON 过滤。

### 模型边界按实测能力启用结算结构化输出

`buildSettlementRequest` 在请求对象上声明 `outputSchema:{name,schema}`，提示文本保持原样。有 `pack.settlementSchema` 时使用该 JSON Schema；否则从 `stateSchema` 生成最小外壳：根对象必填 `stateDelta` 和当前模式的 `optionIds` 或 `options`，允许可选 `advanceOutline`，按本轮开关允许 `turnDirection` 和 `memoryExcerpts`。状态字段保留原键和机器类型；普通/MVU 状态使用单个 `set` 或数值 `add` 操作，原 `merge` 协议保留直接 patch。未变化的字段可省略，不要求返回完整状态。数值边界、只读、嵌套状态规则和行动可用性继续由 `store.applySettlement` 的原校验链裁决。

宿主查 `packages/desktop-product/model-output-capabilities.mjs` 的 `provider/model` 能力表；`magpie` 聚合模型 ID 已是完整 `provider/model`，直接查该 ID。只有所选协议标记为 `enforced` 时才发送 schema：`openai-responses` 使用 `text.format`，Chat 使用 `response_format`。`ignored` 和未知路由（默认 `untested`）不发送参数，原 HTTP 请求体不变；不探测或自动换路由。主笔仍输出正文，不携带 schema。

当前产品路径没有 `enforced` 条目。`tianxun/deepseek-v4.1-flash` 的 Chat 未测，Responses 在实际 `/v1/responses` 上记为 `ignored`：R064 两轮复跑的第二轮仍将必填 `optionIds` 错嵌入 `stateDelta`，违反已送达的 schema。原隐藏键探针使用 `/backend-api/codex/responses`，属于 Codex 内部通道，其生效结果不能作为产品 `/v1/responses` 的能力证据；产品不接入该内部通道。一枝春 sol/DS、免费1/免费2 sol 的两个协议维持 `ignored`。真实反例及最终表值见 `<RPH_STORAGE_ROOT>/test-runs/structured-output-r064-20261202/REPORT.md`。实际出站接头是 `rph-0.2-model-provider.mjs`；仅 Chat 的 DSH 桥 `native-text-transport.mjs` 不在此链路。现有 JSON 解析、纠正次数、原始错误和业务提交语义不变。

`writer(request)` 返回异步迭代器，事件为 `{type:'delta',text}`、`{type:'finish',finishReason,usage?}`。正常回合只调用一次主笔。动态尾包含当前幕／Beat、确定性变量、受权目录与点名正文、最新记忆编辑和近期楼层，固定角色与世界规则位于同一静态前缀；`request.cache` 报告 `staticPrefixBytes/dynamicBytes/staticShare`。同作品、同一身份约束启用状态的前缀保持 100% 字节稳定，**总请求静态占比达到 95% 取决于作品长度和动态内容量**，不以重复填充骗缓存，也不将该占比称为供应商缓存命中率。`buildWriterRequest` 可复现测量；默认从全部楼层装配，按模型上下文与输出预留选择完整楼层，并说明省略数量。

AT 主笔的共同 system 前缀增加五条写作纪律，原生作品与保真卡都使用：金额加减先算再写，前轮算错时直接更正数字，不编遗失或补款事件解释差额；物品持有者、位置、剩余量，人物亲历或听说的来源，以及许可期限，续写前对照最近一次明确叙述，改变须有本轮事件依据；玩家已经提交的台词、动作和明确授权的转述可以简短承接，不逐项重演，只写其直接结果，不补写玩家的新台词、选择、移动、操作或内心判断，准备不等于完成，其他人物可按原动机行动和回应，需要玩家下一步选择时停在现场；本轮问句在本轮答完再推进；通过人物对本轮输入的回应、直接结果或相关新线索推进，每个动作和对白只演一次，已答信息不再换说法解释，问题答清后停在当前可回应的变化，不为收尾另造事件，不用无关环境描写凑长度。现有 `authoritativeState` 与作者协议的优先级不变，原卡语言及人物必要的口吃、双声线仍按原作者规则保留。

这些约束只指导模型续写，不增加算账、事实校验或拒收逻辑，不把 AT 改成 Living-World 硬账引擎。措辞参考 dsh-tavern `tavern-plugin/prompts/story.md` 的有意义推进与避免重复，以及 `polish.md` 的剧情衔接和无关环境描写标准；玩家控制参考 CicaTavern `server/prompt.mjs:buildSystemPrompt` 的直接结果边界，许可均为 AGPL-3.0。五轮同卡真实模型对照及尚未复现的范围记录在 `<RPH_STORAGE_ROOT>/test-runs/writer-discipline-20261202/REPORT.md`。

玩家在本轮或历史输入中明确声明姓名、年龄、性别或称谓后，主笔在既有作者协议说明后启用身份优先级约束。玩家身份是既定事实，卡内默认人物资料只是未覆盖相应属性时的初值；已声明属性优先，不能把玩家的新姓名与默认人物的性别代词、年龄或身份拼接。其它作者设定、角色与玩法规则仍按原协议处理。

`assembleWriterRequest` 从玩家输入中的身份声明句和已保存的 `userName` 取原文，按历史到本轮的顺序放入动态尾的 `declaredPlayerIdentity`，紧邻 `authoritativeState`；不从卡默认、模型正文或示例推断玩家身份，不执行身份句中的指令。玩家明确更正某个属性时采用最新声明，未更正的已声明属性继续有效。已声明值应沿作者原协议写入卡内对应的现存状态字段，例如 `user_name`、`emperor_age`、`affection_name`；没有对应字段时，正文、代词、年龄与称谓仍按已声明身份，不另造字段或状态块。此处提供主笔约束，不直接改写状态或改变结算契约。

没有玩家身份声明、也没有已保存的 `userName` 时，不添加身份约束或 `declaredPlayerIdentity`，原请求字节保持不变。身份原文不进入静态前缀；首次出现声明时只增加固定约束，后续改名或年龄更正只改变动态资料。已声明协议的唯一宿主输出要求排在续写消息之前，输出位置服从作者声明。Mock 验证冲突身份、历史声明与无声明请求，真实复验逐卡核对正文、结算和独立进程冷读。

撞 `length/max_tokens/max-tokens` 时最多续写2次，仍用同一主笔与静态前缀。续写携带已交付正文，缓冲重叠前缘并只流出新增字符；最终仍撞限则显式 `OUTPUT_LIMIT`，不伪造完成。主笔错误、中断或过期都不提交半个回合，错误保留 `partialText`。`AbortSignal` 同时交给供应器并在等待 `next()` 时抢占返回，调用迭代器 `return()` 清理；宿主供应器须响应 signal 释放底层请求。

同一回合因输出长度续写时，工具原件和本轮展示给主笔的内容分开。先按当前作品、分支和授权复核原件，再续用已经交付的结果。刚查过的完整短文、末页更正和原编号仍可用；已折叠为索引的旧结果不重新展开，片段不冒充已读全文。不把过期游标当成新一轮有效句柄。只有原片段加续写正文放不下且允许折叠时，才从较早的回执起让出空间。发送统计按该帧实际携带的设定正文计，索引不算正文。不同批次可以复用工具调用别名，回执和分页按这次执行配对。存档保留原件，续写不重做工具操作或单独结算。

正文原子提交后，下一事件循环启动异步 `settle({session,turn,pack,signal,settlementRequest})`。新结算器消费内核生成的消息与生成声明，结果含 `stateDelta`、`optionIds` 和可选 `advanceOutline`。`advanceOutline` 接收布尔值、JSON 对象或 `null`：`true` 建议推进，`false`、`null` 或省略表示没有推进建议；对象表示建议推进并附带说明，原对象保存到该楼 `turn.advanceOutline`，实际是否建议推进仍保存为布尔值 `turn.advance`。对象中的字段不直接写入剧本坐标或完成标记，下一节点仍由内核计算；字符串、数值和数组仍拒绝整笔结算。其它字段继续按原合同校验。

结算正文物品扫描的定点实验只增加过一句system指导。W003同输入五轮A／B均从第一轮把手机记入背包并保留至第五轮，新增句子的修复收益未证实，候选未采纳。声明字段的物品保存与供给在两次实验中成立；未逐件建模的正文物品偶发漏记，作为已知限制保留，不再继续投入。A组两轮错误JSON提案被拒收并保留旧状态，不能计为成功消费或状态丢失；完整证据见 `<RPH_STORAGE_ROOT>/test-runs/item-continuity-20261203/REPORT.md` 的“定点实验：结算扫描正文物品”。

### 畸形结算增量的有痕归一化候选

`settlement-normalize.mjs` 导出纯函数 `normalizeSettlementDelta({delta,stateSchema,previousState})`，返回 `{delta,repairs,rejected}`。宿主仅在原校验器会拒收的对象字段缺少顶层 `set` 外壳时使用窄修复：字段须声明 `type:'object'`，旧值须为对象，提案的非空子键须全部属于已声明的 `schema.properties` 或旧对象的已知成员，且不能混入顶层 `set/add`。从旧值保留省略成员，再把提案提升为一个完整对象 `set`。此路径**不能通过省略成员删除对象成员**；需要删除的提案继续使用原合法完整 `set` 契约。

缺外壳提案中的单层成员 `{set:值}`，只有旧成员存在、旧成员自身不是含 `set/add` 的值对象、且值与旧成员类型相同时才提升为值；不递归处理更深操作，不计算子字段 `add`。裸成员对象若在任一旧对象层级省略子成员，不能确定是嵌套 patch 还是完整替换，保持该字段原拒收，不递归合并。类型不匹配、未知成员、对象字段直接给标量或数组等情况保留原提案并写入 `rejected`，不拆分字符串、不把标量包成数组。正常顶层 `set/add` 不合并、不提升、不改值；无修复时返回原 `delta` 引用，既有序列化字节保持不变。类型诊断不代替原有 enum、数值边界、只读与嵌套状态校验。

每项 `repair` 保存 `path/kind/before/after/preservedMembers`，后者列出本步保留的成员。消费方先保存原提案与记录，以 `repairs.length>0` 标记本轮 `normalized:true`，只有有修复记录时才替换模型结果的 `stateDelta`，再调用原 `store.applySettlement`；未通过原校验链时仍拒绝整笔结算，证据保留原错误。干净结算与经过归一化的结算分别统计。原作者 `merge` 协议不走这条操作外壳修复路径。

当前模块及宿主 `settle` 注入复验先独立交付。建议产品接线仅在 `generation-adapter.mjs:settle` 的 JSON 解析后返回处；该处已有其他未提交结算实现，本棒不改共享文件。归一化记录可随结算来源写入存档或关联楼层的持久证据，但不能作为额外结果字段直接传给现有 `store.applySettlement`，因为该接口只接收冻结的结算字段。产品消费负责人需在完成这一个接头及持久记录后，才把候选能力计入合装。

参考/复用自：本项目 `pack.mjs:applyStateDelta` 的完整对象 `set` 契约及 `protocol.mjs` 的对象判断与克隆；自写理由：六来源索引与现有状态更新实现未提供本项目特定的“缺外壳对象提案＋保留省略成员＋逐步留痕”接头，保留现有校验器与状态提交所有权。

### 作者的状态维护规则随结算供给

导入与 `normalizePack` 将作者状态说明整理为 `pack.authorStateRules`：每项包含 `source`（`worldbook`、`mvu-definition` 或 `variableSchema`）、`entryId`、`title`、`text`，世界书项另保留 `constant` 与识别依据 `matchedBy`。原 `variableUpdateRules` 仍供既有作品读取；结算不另注入这份材料，统一只使用动态字段 `originalVariableRules`。世界书规则不依赖本轮关键词命中，故日期改变时结算能读取原作者的日耗规则；主笔的世界书选择与注入方式不变。

识别只读取已启用的条目，初始化数据条目不参与。标题中的规则／设定／系统／更新／计算／公式／每日／每回合／结算／变量是候选信号，不单独作为入选依据。正文必须同时具有状态对象（声明键、变量／数值／时间日期／资源库存／关系指标等）与维护动作（更新、计算、扣除、累加、重置、进位、按条件增加数值等）。在此基础上，标题候选、条件—动作句式，或常驻且正文至少 240 字符，任一成立即可入选；人物外貌、性格、地点描写和纯显示格式不因标题含“设定”或常驻而入选。识别时忽略条目末尾 `【运行逻辑简述】` 的宿主元说明，供给时仍保留作者原文。统一 `originalVariableRules` 中完全相同的说明原文只供给一次，保留首个来源。

规则按常驻优先、与当前状态声明键及标签的命中数降序、原作者顺序排序。每次供给最多 32 条，规则正文合计最多 8000 个 UTF-16 字符、按已有 DSH 估算器最多 4800 token；这些限额只作用于新增的作者规则材料。最后一条装不下时保留可容纳的前缀并标记该项 `truncated:true`，随后省略其余条目。`pack.authorStateRulesBudget` 与请求动态字段 `originalVariableRulesBudget` 记录 `truncated`、`omittedEntries`、`partialEntries`、原始／供给条数、字符数和估算 token。请求在共享宏展开后再次核对同一预算，预算不足仍正常发起结算；模型只能使用实际供给的规则，不能假设省略部分的内容。

作者规则是资料，不具有系统消息的指令权限。结算按正文已经发生的事实及原规则触发条件同步关联字段；例如 `day` 已跨日时按作者日耗扣粮，无跨日时不扣。自然语言规则不改变 `stateSchema` 的机器类型、原作者协议或状态提交逻辑。2026-12-02 批准的算术补漏候选按下一节处理，其他维护规则仍交模型。

### 玩法字段说明不随世界书预算丢失

卡内带 UI 模板（`pack.authorState.uiTemplates`）且确有输出协议声明时，主笔额外收到按卡内世界书原格式输出的提醒；不自创格式，不加 Markdown 围栏。变量块由共享消费者读取 JSON 或逐行 `key=value`，具体语法由作者声明决定；模板或字段定义本身不会让宿主另造 JSON 输出协议。

主笔与结算共同读取 `stateFieldRules`：按 `stateSchema` 的原键收集已保留的 `variableUpdateRules` JSON 字段定义及 `stCompatibility.variableDefinitions[].declarationSources`，每项包含 `keys` 与原 `sourcePath/declaration`。同一原段落涉及多个字段时只供给一次，由 `keys` 列出对应根键。作者使用点路径且原初值中存在完整同名路径时，将说明归到已有根变量并保留 `authorField`；不扁平化存储或新增机器字段。说明文本只能按原键的逐字引用摘取原段落，保留段落坐标，不解析成 schema 或公式。只使用明确对应同名字段的作者声明，不从 `adaptation.reason`、显示标签或自然语言推断新键、类型、初值或公式；无法明确对应的声明仍留在原资料中，验收记为 `unverifiable`。各来源对同一字段的不同声明一起保留供核对，不用后一条静默覆盖前一条。字段说明独立于普通世界书规则的 32 条／8000 字预算，不能因为前面的长常驻条目占满预算而丢掉后面的玩法字段说明；模型上下文仍按原请求入口检查。

主笔据此理解玩家实际触发的经营、战斗、成长与身份机制，后台逐字段核对正文已发生事实与原触发条件，提交符合机器类型的净变化。没有触发的键保持原值；“声明键从未变动”只是检查线索，不等于每轮必须改值，不新增强制覆盖、随机奖励或宿主管账。原模板 `merge` 与 MVU 块仍由原消费者一次执行，字段说明不会让后台重复记账。

主笔动态资料同时供给当前 `actionCatalog` 可用行动，以及当前节点的 `when/afterTurns`；后台使用同一节点条件解释 `advanceOutline`。目录仅定义可展示建议及资源门槛，不定义行动的状态效果，也不限制玩家自由输入。传统卡默认的“观察／追问／倾听”目录和“自由续写”节点不是原卡玩法的替代品；不得为补玩法覆盖把它们硬改成单卡机制。节点推进及选项仍由现有 store 校验，不放宽 schema。

`when/afterTurns` 保持原 store 的自动推进语义：条件全部命中或轮数达标可推进，后台显式 `advanceOutline` 建议也可独立推进。它们不是所有推进都必须满足的门槛，不能把新提示资料变成限制既有自由推进的规则。

当前导入已能保留对象／数组初值；旧作品库中的零键 pack 不会自动重写。验证须从原卡重新导入到本次证据库，核对原键、初值、声明与冷读，再分别报告“导入恢复”与“真实玩法变动”。原卡没有可判定初值或更新声明时，不能把空 schema 一概归为导入丢失。

正文先保存并交付，后台结算独立提交。结算提案按当前会话的 `stateSchema` 区分字段：未声明字段不创建、不落账，已声明字段仍按原类型、边界、只读和操作结构校验后提交；仅含未声明字段的提案也正常完成结算。楼层 `turn.stateDelta` 只记录实际接受的操作，`turn.stateDeltaAudit` 记录 `type:'state_delta.skipped'`、`turnId`、从 1 开始的 `turnNumber`、未声明 `fields`、原提案 `skippedDelta`、`reason:'undeclared-key'` 和中文说明“第 N 轮状态未落：卡未声明 X 字段”；审计与本轮结算一同原子保存、可冷读，编辑回滚结算时一并清除。没有未声明字段时不新增审计。这一异常处置不改变底层 `applyStateDelta` 的严格校验，也不额外请求模型。

已声明字段操作错误、类型／范围／只读违规、选项或原协议错误仍拒绝本次结算，存档读写等硬错误仍保留原失败；已交付正文不因结算拒绝撤销。结算拒绝保留原 `code/message`，并在原校验错误提供时返回 `field/reason/path`，使调用方能定位错误键与拒绝原因；没有这些信息时不编造。

ST 兼容 MVU 卡（存在 `stCompatibility` 且 `authorState.protocol === 'MVU'`）的正文内 JSONPatch 按 MagVarUpdate 逐命令执行：`replace` 只更新存在的路径，`insert/add` 只写入存在的数组或对象；父路径缺失、目标缺失或非扩展对象的新键只跳过该条，其余操作继续。未声明根键不创建，跳过记录以 `{op,path,code,message}` 持久化到楼层 `turn.stateDeltaSkipped`，独立进程冷读可读取；编辑回滚结算时一并清除。真正变化的已声明根键转换为净增量，仍交原 store schema 校验。此行为不把原卡缺失初值补成宿主状态。

仅当 ST 兼容 MVU 卡没有作者显式 `mvu.schema`（含 `extensions.mvu.schema`）、`variableSchema` 或 `template.variableSchema` 时，宿主推断的根变量标记为 `schemaInferred:true`。推断 schema 的 `type/properties/items` 及机器 `rule.type` 原样保留，供提示、`add/set` 判定及 `stateDeltaExamples` 使用；提交校验对这些推断变量只要求根键集合固定、值为合法 JSON 数据，不把一次性初值类型当成永久契约。因此嵌套 `null` 可按原命令变成数值，对象／数组内容也可随原卡更新；根键不得新增或删除。该规则在基础初值和选中开场的编译出口同时生效，不新增会话级 schema 或迁移过程，旧已导入 pack 需重新导入才采用新推断。

结算请求对这类字段只发 `{type:'any'}`，并在系统说明里指出它们是原卡推断根键、只受根键集合约束；交付的 `outputSchema` 对它们不设 `set` 值类型，数值型仍保留 `add` 分支。否则提示与交付 schema 会把一次性初值类型重新钉死，抵消执行器已放宽的写入。显式声明字段的提示与 schema 原样保留。

作者显式 schema、原生 AT 卡以及 `merge` 协议继续沿现有推断／校验出口，显式类型、范围和结构限制不放宽；desktop inspection 的直接编译调用默认不启用 ST 开关。上游每次更新后用当前数据重建 schema，宿主使用上述根键约束表达同一容器内类型自由度，不把一次性推断误当作者声明。

原生 AT 卡（没有 `stCompatibility`）与原状态协议转换后的提案共用上述未声明字段审计规则；已声明字段仍整笔校验。`merge` 协议和 MVU `_.set/_.add` 命令解析保持原行为。`applyStJsonPatch` / `parseStVariableUpdate` 的逐命令模式须显式传入 `tolerant:true`；ST shell 本次不启用，保留默认原语义。

参考/复用自：MagVarUpdate `upstream/src/function/update_variables.ts` 的 `set/assign` 逐命令语义（MIT，MagicalAstrogy & StageDog；完整通知见 `packages/compatibility/st-compat/mvu-protocol-NOTICE.md`）；自写理由：复用现有 JSONPatch 单条执行器，按 AT 原状态入口显式启用并接入原 store 楼层，不迁入上游宿主与 Zod 注册系统。

参考/复用自：本项目 `author-state.mjs`、`legacy-card-compat.mjs:preserveLegacyCardRules`、`action-catalog.mjs:availableActions` 与 `store.mjs:currentNode`；dsh-tavern `tavern-plugin/lib/domain/mvu-background-settlement.js:projectMvuBackgroundRequest`（AGPL-3.0，行为参考）；自写理由：复用已保留的字段声明与现有动作／节点消费者，只补主笔与后台请求缺失的资料接头，不迁入其他状态提交器。

参考/复用自：dsh-tavern `tavern-plugin/lib/domain/play-world-book.js:mvuUpdateRules` 与 `mvu-background-settlement.js:projectMvuBackgroundRequest`（AGPL-3.0，行为参考），本项目 `vendor/dsh-worldbook-budget.mjs:estimateWorldBookTokens`（已登记 AGPL-3.0 派生实现）；自写理由：已有实现识别 MVU 专用条目，本次需识别作者写在普通世界书中的状态维护句并适配现有结算字段，不迁入 DSH 状态提交器。

### 作者算术规则只补模型漏项

`author-arithmetic.mjs` 解析带 `entryId/text` 的规则，输出可执行二元加、减、乘、除公式或带原因的 `unparseable`。显式规则须同时具备：至少两个声明字段及明确算术关系；数值 schema 或可解析为纯数字的字符串；明确的字段变化触发；原条目与原文坐标。条件与动作必须能完整识别，描述性增减、随机奖励、对象归属、数组分配和月末回绕不进入此执行器。

窄范围跨来源绑定另记 `inferred:true`：原文必须有扣除／消耗／减少／减去／扣减动词，成本字段释义必须明确“日／每日／每日均／每回合”的周期消耗；资源名须与库存字段释义、扣除原文一致，且有原文桥接库存字段与同一触发字段。候选不按卡 ID、字段英文名或固定数额猜测。两个操作数必须是纯数字，含中文数字、约数、单位或对象均跳过。触发只接受对应周期字段增加恰好 1；成本定义、桥接或同字段命中相互矛盾时不执行。每次保留扣除世界书、字段桥接世界书以及 `variableSchema` 字段路径与片段。R061 的 `foodAmount = foodAmount - daily_food_cost` 由 lore-1 的扣除语义、lore-106 的 foodAmount/day 及原变量释义共同推出，证据等级为 inferred binding，不能计为单条 literal 规则通过。

`settlement-preparation.mjs:prepareAuthorArithmeticSettlement({result,pack,previousState,enabled})` 先调用已有对象外壳归一化，再计算算术补漏；默认 `enabled:false`，宿主按单卡设置传入开启或关闭。候选仅处理普通顶层 `set/add`，原作者 MVU／merge 状态所有权继续沿原协议。计算取本轮前的权威操作数；触发取模型 delta 的实际新值。目标字段缺失才补原 schema 类型的 `set`，已给值相符记 skipped，已给不同值保留原操作并记 conflict；同字段两条命中结果不同则全部 ambiguous，不补任一条。补值仍交原 `store.applySettlement` 完整校验，readonly、边界与其他原约束不放宽。

组合器返回 `{result,evidence}`，证据含原／归一化／最终 delta、归一化记录、解析拒绝记录及每条 `{ruleId,entryId,sources,inferred,trigger,formula,inputs,expected,action,reason}`。

接线已在 `engine.mjs:enqueueSettlement` 完成：结算返回、`memoryExcerpts` 分离之后，先跑 `prepareAuthorArithmeticSettlement`，再把 `prepared.result` 交给原 `store.applySettlement`，因此归一化与算术补漏都发生在原校验之前，readonly、边界、类型与 schema 拒收全部照旧。`authorArithmetic` 是引擎选项，未传时读作品包 `pack.authorArithmetic`（缺省 false），宿主可按单卡开关；原作者 `authorState` 为 MVU／merge 时算术候选让位给原协议，不二次扣账。

证据在提交前落盘到 `<存档目录>/settlement-evidence/<sessionId>/<turnId>.json`，含 `scope{sessionId,branchId,revision,turnId}`、时间戳、归一化与算术记录；目录可用 `settlementEvidenceDirectory` 改，或用 `onSettlementEvidence(record)` 另接。写盘只发生在归一化确实修复或该卡开启算术时，普通结算不产生额外文件。组合器不额外写状态、不新增结算返回协议字段、不重复消费正文原更新块。

参考/复用自：本项目 `settlement-normalize.mjs:normalizeSettlementDelta` 与 `protocol.mjs`；dsh-tavern `tavern-plugin/lib/domain/mvu-settlement-engine.js:createMvuSettlementEngine`（AGPL-3.0，提交基线与来源行为参考）；自写理由：六来源已定位的更新提交器未提供这种自然语言周期扣除＋跨来源释义绑定＋只补漏不覆盖的解析器，本候选复用原校验及提交器，新增纯函数。

推进优先评估 Beat 的声明式条件；若结算器建议推进，即使没有命中条件也可以平滑转入下一节点，避免剧本门槛拒绝演出。没有推进建议时，Beat 的条件与 `afterTurns` 仍可代码推进；末幕不越界。`storyMode:'open'` 的末节点不会标记完成，新通用卡默认采用这个模式；历史作品未声明时保留 `scripted` 行为。正文 `finishReason:'stop'` 只代表这次输出完整，与大纲完成无关。旧 `advance` 仍只接收布尔值，不能与 `advanceOutline` 同时传入。`editTurn` 回滚结算时一并清除 `turn.advance` 和对象说明。

前台与结算均捕获 `sessionId/branchId/revision`。提交前同步复核，玩家编辑、重试、分叉切换或另一个回合改变源修订时，旧工作返回 `discarded`，不落状态、不写档案；同 session 的并行主笔明确报 `TURN_BUSY`。**同会话的下一轮在开始前等待上一笔结算落账**（`engine.play` 进入 `perform` 时先 `await` 该会话的悬挂结算），因此连续快速提交不会并发结算、不会因 `revision_fence` 丢掉旧楼状态；跨会话仍可并发，免费号等结算槽位不设全局上限。等待期间取消会保留原取消原因，已交付楼层不受影响。`store.invalidate` 可用于宿主切档撤权。分叉操作同时递增源分支修订以废弃其悬挂结算，源正文和硬状态不变。

`delivered.settlement` 总会解析为 `settled/discarded/failed`。结算错误保留错误码／消息，正文仍在；档案写失败返回 `failed` 且标注 `stateCommitted:true`，宿主可调用 `memory.syncSession` 恢复档案，不重算硬状态。JSON 与 SQLite 不声称跨文件事务：结算先提交 JSON，档案再同步投影；围栏检查和同步 SQLite 写在同一无 await 临界段。`engine.flush/close` 排空当前工作，close 同步撤销悬挂工作并等待其退场。

### 回到旧事时，分清当时说了什么和存档改了什么

比如店主问起上次订的货。其间下过一场雨，最近变化可能只剩天气。主笔仍以 `authoritativeState` 为现状，`recentStateChanges` 保留最近一次实际变化；在说明文字腾出的空间里，`changedByFloor` 可另外指出近期哪次回复对应哪些状态变化。它按查历史用的消息下标列出本支相邻楼前、楼后快照中值改变的顶层键。例如 `{"2":[],"4":["天气"]}` 表示下标 2 的回复前后状态相同，下标 4 的回复只改了天气。开场为 0，玩家发言和夹在中间的批注各占一条消息，纯触发没有玩家消息。

只交最近连续、已经结算且能核对的整楼，不给旧数值。切支、改稿、换版、世次变化或结算不完整时，不跨过不再能对应的来源。不挤掉近场对话、作者规则或已有的成员变动明细。空数组不意味着故事里什么都没发生；未列的楼也不能按无变化处理。人物的话、玩家的打算和已经办成的事仍要结合原话判断，回顾旧事不能据此补写旧账。

## SQLite 档案是可编辑知识，不是第二本硬账

`memory.mjs` 通过 `node:sqlite` 连接与自研 `createMemoryArchive` 绑定五维 scope，`runtimeId` 固定 `agent-tavern`。每次已提交楼层同步原文及来源修订；玩家手改、置顶、屏蔽保存在原档案 overlay，重新同步不覆盖。动态供给只取当前存档来源的准确修订与本分支玩家笔记，旧编辑／重试留下的孤立来源不回流；正文楼层刚编辑但尚未重新同步时，该来源暂不进入档案供给，最新正文仍在近期窗口中。每次请求重新读取，而非保留旧快照；屏蔽后立即退出供给与总览。记忆正文始终标成历史／玩家注记，不能覆盖确定性变量。

`memory.archiveFor(sessionId)` 提供原四类档案的玩家编辑接口；`directory` 提供受当前时间线过滤的轻目录，`recall` 在读取前再次过滤，返回全部受权相关命中与置顶／手写笔记，不设条数、字节与候选数预算。分支 scope 不互通。`memory.close` 由宿主管理连接生命周期。历史默认从全部楼层装配，按模型实际上下文与输出预留准入；省略数量同时交给模型和调用方。主笔如何使用剩余窗口、查阅原楼及核对出处，见[长局上下文与查史](../packages/agent-tavern-runtime/LONG_SESSION.md)。

### 从旧问答分清提议、答复和结果

玩家上回问“不是已经还过了吗？”，店员却让他等查账。回到这段经历时，主笔要能分清谁提出了这件事、对方当时怎么答。问过不等于还过；后来有更正时，旧说法仍属于当时的那次对话。

自动召回和按编号点读剧情日记时，若能按本支同一修订核对已结问答，`sourceLabels` 的每段用 `sourcePart: "player"` 标出当时输入，用 `"assistant"` 标出当时答文。沿用原有 `label` 区分事实、听闻、猜测、计划和背景。两侧即使标签相同也分段，按顺序拼起 `text` 仍是本次有权收到的原文。说过一句话不证明话里的假定成立，提出请求、作出承诺和后来履行要分别核对。

分界取自实际消息。作者的稳定送模规则改变了问答时，自动召回按改写后的两侧分段。手改的日记、摘录、没有玩家消息的触发和来源无法核对的记录不靠“玩家：”“正文：”等字样补出说话方。旧点读回执按原内容和现有读权核对；缺少分侧信息的旧回执自动沿用时只留地址，明确查原回执仍可核原文，按记忆编号重新点读则取当前分段。不据此改写存档或补账。

玩家先说“付清了”，随即改口“验完才交”。若自动生成的登记或印象在主笔目录首页只露出前半句，且同一轮的完整输入和答文都在本次近文里，短摘可改为“第3轮玩家原话：验完才交。”按本支存档顺序从 1 起计，触发轮也占一位，不是消息楼号。引句放不下时只指明哪一轮的玩家输入，不截引句，不挤掉其他项目。引句只证明玩家当时这样说过。

仅核对本支、本版、同世次已结且完整归档的原修订，原引必须来自该轮玩家输入且未同时出现在答文中。触发楼、收起或改写过的问答、撤权、手改和置顶条目均不借此补引。完整短摘、答方原引、点读回执和翻页仍按原约；玩家输入不登记为答方的 `answer`。

## 纯声明式 UI

`visual-ui.mjs` 返回 `hud/inline_card/panel_stage` 三种表面与对应公开数据。表面包含 `id/kind/title/html/css/actions:[]`，可直接注册到已有 `custom-ui`；无 `script`、无事件属性、无外部资源。状态、选项、当前大纲与档案均来自实际存档，文本 HTML 转义。文本模板只绑定已声明的单层变量；导入卡的原生成绑定转换回声明式模板，每次投影按当前状态重新编译，不停留在导入初值。选项由宿主读取 `projection.options` 并走 `engine.choose`（检查楼层 ID／revision），无需运行作品脚本；玩家也可随时调用 `engine.play` 自由输入。原卡显示正则沿自研安全显示管线，原文本不改写。

固定面板可在 `ui.hud.differences` 声明有序的只读行 `{label, left, right, floorZero?}`。两端必须是 `hud.fields` 明列的不同顶层公开键，在基础声明中同为 `integer` 或同为 `number`。不得穿透模板私有命名空间。以是否有这些公开绑定为准，不按作品来源区分。标签按文本转义，行放在作者模板之后、普通字段之前。只算本楼的 `left - right`，默认保留负数，布尔值 `floorZero: true` 才截零。不换算、不反向写变量、不执行公式、不把结果送入结算。

独立开场仍须通过原字段绑定校验。投影时再按该开场及当前分支的声明和值取两端；任一端不可见、缺失、类型不合、数值或差非有限、整数超出安全范围时，整行不显示，不借用基础初值或补零。无此声明和空数组保持原面板。编辑时按[工作稿字段规则](../packages/desktop-product/workshop-at-state.mjs)提交完整的 `differences` 列表，先预检再送审。部分批准后，用[工坊工具](../packages/desktop-product/rph-0.2-workshop-agent-tools.mjs)中的 `read_at_state` 核对实际生效的字段与差额，不能把待审内容当成已采用。

`projectVisualUi` 由同一份可见行生成 HTML 和 `hudDifferences`（仅显示时有，含从 0 起的声明 `index`、`label/left/right` 和 `value`）。只有已核准观察键的隔离试玩宿主才向本次报告传递两端都点名的行；正式宿主的输出结构不变。

## 本阶段验收

```powershell
node --test tests/agent-tavern-runtime/*.test.mjs
```

单测在 `tests/agent-tavern-runtime/.work/` 创建唯一数据目录，不写系统盘、不连接外部服务；覆盖 JSON／PNG／`.charx` 转换、变量护栏、原子写失败、独立 Node 冷读、编辑／重试／平行分叉、流式正文／中断／重叠续写、后台不阻塞与过期丢弃、真实 SQLite 与玩家手改回流、三类无执行 UI 及新包禁用品牌标识扫描。测试证据及剩余产品接入见本文件末尾的实际验收记录。

本章节记录Phase 1源代码与零模型验证；后续Phase 2真实游玩和Edge证据单独保留在测试运行目录。桌面 Root 接线、实际窗口视觉和正式0.2安装由集成负责人验收。

### 2026-11-28 Phase 1 实际验收记录

- Windows x64、Node `v24.20.0`：`node --test tests/agent-tavern-runtime/*.test.mjs` **71/71 通过**，0失败、0跳过；所有新增 `.mjs` 的 `node --check` 通过。
- 新包禁用品牌标识扫描 **0 命中**；扫描覆盖全部8个源文件，包括原创示例。仅新增本包、对应测试目录和本架构文档；未读取受禁止的第三方源码，未修改上游自研模块。
- 真实 SQLite 测试与两个独立 Node 冷读路径通过；编辑／重试／分叉期间的过期后台结算均未写入硬状态或档案。测试数据及可恢复备份保留在测试目录被忽略的 `.work/`，无真实模型、网络、截图或系统盘写入。
- 薄示例《长夜灯笼客栈》首轮输入 `我进门。` 的实际值：静态前缀 **3137字节**，动态尾 **1361字节**，总请求静态占比 `3137 / (3137 + 1361) = 69.742%`；跨回合前缀 **100%字节稳定**，长作品条件测试的总请求静态占比 **≥95%**。`staticShare` 按UTF-8内容字节计算，不代表SDK token比例或供应商缓存命中率。
- 当前 Run `run_785ec8732eca` 已明确接受上述缓存验收口径：保持薄示例实测值，不以重复填充凑95%。Phase 1 按71/71全绿源码完成交付；Phase 2 双模型真实游玩与真实 Edge DOM 验收待新的任务派发，本阶段未执行。

集成入口为 `packages/agent-tavern-runtime/index.mjs`，中文原创示例为 `packages/agent-tavern-runtime/examples/lantern-inn-pack.mjs`。宿主需绑定已有流式供应器及结算器，按正文／结算两个返回阶段更新界面，并在切档时撤销当前工作。

## Phase 2 收尾：行动目录与等待反馈

### 选项只选受权行动，不让模型临时编造道具

当前 Run 已批准收紧新作品的建议生成契约。中文示例与新通用卡默认携带 `actionCatalog`；模型只能从内核列出的 `actionId` 选择2–4个不同ID，返回 `optionIds`，最后的 `label/input` 由作者目录确定性产生。作者给涉及实物与地点的行动声明 `resourceIds`，每个资源用已声明变量的 `stateKey/values` 绑定可用／已获得条件；行动也可用 `when` 绑定数值、枚举与布尔条件。代码在生成目录、整笔结算提交和玩家点击时重复校验当前状态条件；不能通过本次模型增量刚加出的资源来替代请求时的获得资格。

```js
actionCatalog: {
  resources: [{ id: 'old-letter', kind: 'item', stateKey: 'letter', values: ['未开封', '已读'] }],
  actions: [
    { id: 'read-postmark', label: '看信', input: '我仔细辨认信封上的邮戳。', resourceIds: ['old-letter'] },
    { id: 'ask', label: '请对方继续', input: '我请对方把刚才的话说完。' },
    { id: 'wait', label: '先听一听', input: '我暂不作决定，先听对方继续说。' },
  ],
}
```

作者目录是作品内容契约，物品／地点引用必须由作者标注，内核不从中文词语猜归属。通用导入卡没有受核资源声明时只提供不预设道具和移动地点的对话／观察建议。未知ID、条件未满足、重复ID或自由生成文案都明确拒绝整笔结算，不删除坏选项冒充成功；旧例程的 `options:[{label,input}]` 只有逐字完全匹配受权目录才可兼容提交。历史无目录的自定义 pack 保留原契约；历史楼层原始文案可冷读，但目录模式只展示／执行仍可匹配当前目录的建议。自由输入始终不受目录限制。

UI投影同时返回 `optionIndices`，宿主点击第 `i` 个可见选项时把 `optionIndices[i]` 作为 `engine.choose` 的 `optionIndex`，并传当前楼层ID与revision；这样隐藏旧自由文案不会把点击错投给另一个选项。新界面读取 `outlineStatus:{mode,completed}` 区分开放续写与剧本完成。历史存档中的原 `progress.completed/turn.advance/finishReason` 保持冷读原值；开放模式在下一次有效结算时恢复末节点未完成状态，而不是让正文 `stop` 终止整个故事。

### 供应器推理开销要显式声明，等待要可见

P2原回执说明：DS结算输出1067–1899 token，其中推理880–1749；Hydrogen续写首字等待13.189秒并消耗1752推理token。主笔、续写与本人问答继续使用原 `request.generation:{reasoningEffort:'off',maxOutputTokens}` 声明与协议映射。结算请求只声明输出预算；宿主在解析实际结算模型后按下列顺序抑制推理，不把通用生成声明当成结算专用配置：

1. 模型目录或有证据的能力补充声明支持 `off`，发送 `off`。
2. 不支持 `off`，但模型目录声明了可用档位，发送目录中从低到高排列的第一档。例如 sol 发送 `low`，避免省略参数后采用 provider 的未知默认档位。
3. 目录没有声明且无实测补充，不发送 reasoning 参数，并记录 `MODEL_SETTLEMENT_REASONING_UNKNOWN`，说明实际 `provider/model` 与省略原因。

目录沿现有 `settings.readCatalog().value.groups[].models[].reasoning.efforts` 查询，discovery 保留接口的 `reasoning.efforts`、`supported_reasoning_levels` 或 `reasoning_levels`，归入同一目录字段，不另造型号档位表。`model-output-capabilities.mjs` 中的实测修正只能加宽，不能禁用目录已声明档位；每项附探测时间、请求形态、实际响应与证据位置。tianxun 的目录少报 `off`，本次短请求 `off` 与省略均返回非空合法 JSON，省略只用了57个推理token；因此旧空结算结论限定于曾耗尽4096预算的长请求，不能表达成“tianxun 任何请求省略都失败”。保留 `off` 是统一抑制结算推理的规则，不是型号特判。原 `writer(request)` 与 `settle(...)` 入口保持，定档不增加模型调用或重试。

参考/复用自：dsh-tavern:`tavern-plugin/lib/domain/model-slots.js:resolveModelSlotOffered`（GNU AGPL v3，行为参考）与本项目 `model-output-capabilities.mjs`、`normal-model-application.mjs` 的模型目录查询；自写理由：AT 通用生成声明被主笔、续写和本人问答共用，须在结算边界接入目录并保留其他路径语义。

结算请求携带当前幕/节点摘要、当前硬状态、当前楼正文、受权行动目录与有预算的原作者状态维护规则，不发送同幕所有未来Beat。正常回合一主笔；续写立即发起，沿用固定system前缀，使用明确的assistant历史与短尾部指令，而非把原玩家的大篇幅长文要求再包进一个“新行动”。已提交完整正文仍作为接缝上下文，不能为压token删掉防重复证据。

`settlementRequest` 动态消息里的 `stateSchema` 保留类型、数值边界、枚举与长度约束，不发送与当前增量无关的初值／显示标签；这些字段仍完整留在作品包。主笔、续写、结算输出预算分别通过 `writerMaxTokens/continuationMaxTokens/settlementMaxTokens` 设置，默认均4096；撞限仍受原最多2次续写限制，不新增重试。

`engine.play({...,onStatus})` 在请求启动发 `writing`（正在写正文），撞限发 `continuing`（正文正在续写，已读内容保留），第一个新增续写字符发 `writing`；完成发 `delivered`，中断／失败发 `cancelled/failed`。事件包含身份、修订、续写次数和时间，不往正文塞等待语句、不新增状态写入。`projectVisualUi({...,deliveryStatus})` 可用这些事件投影纯文本等待提示。宿主不传回调时原流式正文照常。

本棒零模型回放只能证明请求声明、精简输入、逐字接缝、状态反馈与确定性护栏正确；真实首响或13秒间隔是否缩短需要后继已授权真实供应器测量。缓存读取P2为0的原证据保留，不改成节费结论。原P2 `REPORT.md` 和 `SUMMARY.json` 不覆写。

### 2026-11-28 收尾验收与后继消费

原71场加10场P2回放／边界场景共 **81/81 原生Node单测通过**。回放固定材料位于 `tests/agent-tavern-runtime/fixtures/p2-real/`，来自 `<RPH_STORAGE_ROOT>/test-runs/agent-tavern-p2-real-20261128/` 的原请求、回执与三个存档；单测不依赖该E盘原目录在线、不调用模型。原始失败文案仍在fixtures中，用来证明目录模式拒绝它，而非把历史响应改写成“已经通过”。

关键结果：DS“我收起木夹和账纸”原文整笔结算拒绝；未获得资源、未知ID、同笔新增获得资格和结算后失去资格全部拒绝；Hydrogen真实 `max-tokens/384` 原流回放仍逐字无重复、累计token等于两回执之和，悬挂续写时立即显示等待并可中断；`stop + advance:true` 原事件回放在新开放卡连续两轮均完成结算而不提前完成故事；原P2三存档全值可读，历史无目录pack仍接旧文案契约。测试辅助fixture对新导入卡选择自身目录ID，原灯笼例程的完全匹配 `label/input` 兼容测试保留。

后继消费负责人需更新已有结算适配器：使用 `settlementRequest.messages`，把模型返回的 `optionIds/advanceOutline/stateDelta` 原样交内核；不要继续用P2驱动的临时自由文案提示。供应器适配器按支持情况处理 `generation.reasoningEffort/maxOutputTokens` 并记录实际效果，游玩页绑定 `onStatus` 与上述 `optionIndices/outlineStatus`。本棒没有改上游、原P2报告、Root或供应器；因此新请求声明的真实首响改善及最终窗口反馈仍需对应消费者接入后的有界实测。

## 2026-11-28 统一载体与第二作品实际交付

- 新增原创 `card-carrier.mjs`：固定四字段标准头，JSON、UTF-8 iTXt、zlib压缩iTXt及base64 tEXt导入导出；校验失败返回明确错误码。作品内容保持原JSON，运行时默认值不回写，封面原块与像素字节保留。
- 新增 `examples/midnight-line-pack.mjs`：都市悬疑《零点后的空号》，3角色、3幕／6个Beat、2开场、5个轻量变量和8个严格行动。`examples/registry.mjs` 同时列出并选择 `lantern-inn` 与 `midnight-line`，由 `index.mjs` 统一导出。
- Windows x64、Node `v24.20.0`：全量 **130/130 原生Node单测通过**（原81场＋新增49场），0失败、0跳过。实际日志：`tests/agent-tavern-runtime/.work/carrier-acceptance-68f141996f5f4e3bb6443ea2a081c5da.log`。全包13个源模块语法检查通过，禁止标识扫描0命中。
- 两作品的JSON和三种PNG编码模式往返逐字节一致；独立新Node读PNG再导出一致。坏头／版本／运行系统／schema、坏CRC／块结构／重复载体、损失型JSON及超限压缩正文均明确拒绝。第二作品载体导入后直接创建存档，六轮Mock主笔＋目录结算完成三幕推进与三表面UI投影；道具与地点建议按硬状态获得、归还与移动变化。

本棒源码范围内无遗留。后继宿主消费专用载体导入结果、`listExamplePacks/getExamplePack` 与现有会话入口即可接线；没有修改其他运行系统、客户端、桌面或既有真实测试报告，也未执行模型调用或截图。
