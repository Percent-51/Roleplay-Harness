# 换时间线或接管角色后谁能认出谁

在 lw-work/v1 中用 anchorPlan 声明多锚点，format 为 lw-anchors/v1。先列 anchors，再核对各自的 openingId、historyId、时间 time 和 openingMinuteOfDay、label、premise、summary。每个锚点明确 locationIds、positions、entryIds、ruleIds、ledgerKeys 和 external；present 省略时沿用对应开场。它们是当前底本的选择范围，不是把整本未来档案提前交给演员。

## 用两次反向接管检查认人

若甲乙均可接管且彼此相识，分别在 seats 中写甲的 recognizedBy 含乙、乙的 recognizedBy 含甲。还要核对固定人物中乙的 tensions 指向甲、甲的 tensions 指向乙。recognizedBy 是“谁认得这个被接管者”，不能倒填；单向认识只写有依据的一侧。未被接管的固定人物关系检查 relations 中有向的 [from,to]。同场 NPC 的认人短称另查 scenePerception.recognition。

1. positions 给出各固定人物真实地点，不填 player；可接管者必须在开场地点。不能只在 present 写上名字。
2. external 是外来身份；seats 每项用 id 绑定人物。个人 memories 的 kind 可取 experience、hearsay、judgment，保留 source、text、at，时间不得晚于锚点。
3. 逐锚点核对外来者、甲、乙三种开局。检查裁剪后的外观、认人表、个人记忆和账本，不能出现未来角色 ID、真名或尚未发生的经历。图片声明 imageIds 不等于读取授权。
