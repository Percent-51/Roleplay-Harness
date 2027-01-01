# 有限上下文中的按需召回

玩家问起旧暗号、过去的约定或某项设定时，已经保存但退出近轮 `history` 的原资料应重新进入本轮请求。召回使用已有 `searchHistory` 中文分词与 BM25 检索，不调用模型，不重发全部 records。

## 供给合同

- 真实消费入口是 `createCachePrefix` 的 `living-three-tier@1` 动态报文；原非分层入口保留原内容。即使调用者只准备当前场景、没有绑定 SQLite archive，也从已提交 records 补回命中的原资料。
- 非 actor 按本轮 `input.text` 检索；actor 只按本人实际 `received` 的原话检索，不使用玩家未送达的输入。
- 候选沿原角色读权与当前 Cycle 过滤。召回不产生 acquisition，不让 NPC 获得玩家暗号或别人的私密资料。
- 近轮 history、settings、materials、queryReplies、knowledge.currentContext 已供给的同 ID 同正文不重复发送。其余命中放在动态 `recall.items`；保留原 ID、类型、时间、实体、来源及知情者，不改写原文，也不把旧事件当现态。
- 每次最多 8 条，召回原文及来源元数据 JSON 数组的独立上限沿用该档 `contextBytes` 数值：fast 1024、standard 2048、deep 4096 字节。现有 currentContext 不被挤出，近轮 history 预算不变；新增量只有这份有界召回及短回执。超预算整条不注入，不截断锚，静态 definition 不随召回变化。
- 无命中不新增 recall。被预算省略的候选用计数和原因在 recall 回执中说明，供下一步沿精确来源读取；不以无来源文本补答案。

## 验收

Mock 后端检查真正收到的 packet，不以库内搜索结果代替请求证据。复放末日 50 轮的五次探针：两条原锚共 7 个问题，修前请求 0/7 含锚，修后 7/7；记录每轮请求字节、召回字节和来源。另测 actor 隔离、跨世、已供给去重、无命中、超长正文、静态缓存前缀与原入口兼容。

真实模型复验另行授权；本次不改变原 50 轮报告中的自然输出或召回质量判定。
