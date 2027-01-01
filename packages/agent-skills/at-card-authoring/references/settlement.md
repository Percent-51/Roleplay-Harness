# 一次事实只结算一次

## 给已有 AT 作品改持久状态

顶层 `read_at_state` 传空对象查键、固定面板和修订，带 keys 查实际声明和绑定。若有 ruleRefs，取有关 entryId，用 `read_at_worldbook({ids, ...batchBasis})` 读同版原文。地址不是原文；另按作品用语查单位、关联和例外，分清何时只查看、何时才记账。没有地址也不代表没有规则。先核对开场覆盖、原协议与唯一记账方；保留只读 readonly 和既有规则。声明初值和显示数字都不能让它自动变化。

若 stateScope 是 template-local，按原模板 ID 点读 keys，看 displayByKey 下的 templateRefs：sourcePath 是原位置，panelIndex 是当前 ui.author_templates 下标，localKeys 只归这块面板。通用 HUD 和原生文本模板拿不到这些根；改 fields 不会让玩家看到这笔账。核对原面板与原规则，不按同名选表、广播或新建第二份账。平铺稿也可能有 templateRefs。textBindings 为空不能排除原面板引用；声明不证明脚本已运行。

原书有 ui_template_updates 样例且当前已授权 merge 时，读原条后用 `read_at_worldbook({ids:[entryId], ...batchBasis, checkUpdate:{openingIndex:0, excerpt}})`。excerpt 逐字取唯一一段，不省略块内内容；省略此参数会连说明一起当答文。看 updateCheck：changed 核 changedRoots 和 blocks[].targets，unchanged 无净变，noBlock 没读到块，rejected 看 code。只按该开场初值试这段，不补 ID 或猜表，不抵整稿预检、实局结算和显示。

把 batchBasis 的修订字段放入 statePatch：
- variables 每项给 operation、key、rule。新增用 add，给出有依据的 type、initial；已有用 patch，只给变化属性。
- hud 只交变化属性。fields 是完整顺序，保留原项；已有自定义 html 时在原模板上用 `{{变量键}}` 补绑定。只改指定区。

只想看两项差额时，先查两项的单位、用途和可用条件。能折算不等于能直接使用；不要为显示再建一份要跟着结算的余额。AT 固定面板可用 `hud.differences`，每项 `{label, left, right, floorZero?}`，只读本楼 left 减 right。两端须是 fields 明列的不同公开键，同为 integer 或同为 number。默认保留负号，只有 floorZero 为 true 才截到零；省略数组保留原行，传入时给完整顺序，[] 清空。不要把算式写进模板。核对有余、相等和不足时是否合乎作者本意，缺项不能当零。

顶层 validate_card_tech 单独校验 statePatch，不通过先按 issues 修正重验。通过后先用 technicalValidationId 和 summary 调 propose_at_state_patch。需调整设定时另批改规则：写清触发、反例、字段与变化。普通数值用独立短句写明唯一绑定的面板字段标签和增减量，条件不能省。跨场景需要的公开机制与条件剧情分开，别扩散秘密。

## 只验实际已应用稿

确认改动已落稿且获准后用 run_workshop_trial，watchHud 点名新旧数值，watchEntries 点名相关条。看差额时要同时点名两端：逐楼对照 display.hudDifferences 的面板显示和 variables.hud 的真实账目。只看不动、实际收付都要核对；未显示不等于零。再核正文和 settlementRules，notListed 先查当楼是否触发及字段指向；exact 只是原文已给。若未结或 stopped，说明停在哪一步，不续发剩余输入。把实际修订、失败操作和观察值带回对话。

运行端原有 7、实付 2，只选差额 `{"stateDelta":{"coins":{"add":-2}}}` 或终值 `{"stateDelta":{"coins":{"set":5}}}`。不重复计算作者协议、公式或命令已维护的值。未成交不扣，非数值不用 add。有动作目录用合法 optionIds，否则遵循 options 契约。
