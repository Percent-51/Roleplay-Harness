# 万条设定：让当下需要的原文先到场

## 改旧作，先读决定行为的几条

顶层 `read_at_worldbook` 用 query 查标题、正文、提示、关键词、别名和专名。换用作品原称或动作词分查；空结果不证明缺规则。按 ids 点读原文，沿 relatedEntryIds 和 referencedBy 追到会相互影响的条目。目录和引用只指路，不代表读过。超窗沿 spillId 用 read_spill 续读。

核对触发、执行条件、例外和原有结算方。涉及持久变化，再按 settlement 分册核面板与变量。不要用全书替换做局改。

- 把同一修订的 batchBasis 内各项放入 worldbookBatch。operation 为 patch 时 entries 每项给原 id 和变化字段；append 只给新条目及其 title、text、触发条件。保留原顺序、作者私有设置与知情范围。用 constant 标明常驻，keywords 写场景中实际会说的话，knownBy 限定知情者。
- 顶层 validate_card_tech 只交本批。passed 为 true 后，将 technicalValidationId 和 summary 直接交 propose_at_worldbook_batch。批准后核实实际 ID 与原文。

## 试玩时分清查到、送达和生效

用实际行动和只提同名词做对照。区分主笔新注入、历史留用和结算原规栏，不要把秘密改常驻来补漏。settingInjection 的 staticLoreCooldownTurns 为非负整数，0 关闭静态防重复。recent-read 可回填近期同版静态原文，不等于本楼重新触发。分层选材取决于实际窗口、输出预留、目录成本与 sceneSelection。预算不足先查省略与截断，不编固定配额；游玩端分段取材使用当次句柄的 nextOffset，不在工坊调用游玩工具。
