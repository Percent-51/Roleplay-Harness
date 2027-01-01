# 审阅、恢复与按需使用个人记忆

工坊想起一条常用约定时，先查个人记忆，再把相关条目放入本次会话的动态块：

```js
import { createPersonalMemoryService } from '../index.mjs';

const memory = createPersonalMemoryService({ dataRoot: '/your/local/data' });
const note = memory.create({
  category: 'writing-preference', title: '叙事节奏',
  text: '偏好短句和具体动作，少用抽象总结。', tags: ['叙事'], source: '用户明确要求',
});
const block = memory.assemblePersonalMemoryBlock({
  scene: 'workshop', query: '叙事短句', maxEntries: 4, maxChars: 1200,
});
// block.text 放在本次会话动态区，block.items 可供本地审阅。
```

`list({ category?, query? })` 返回条目数组。`create` 返回完整条目；`update` 返回新版条目与 `trashId`；`remove` 返回 `{ id, trashId }`。`listTrash()` 返回 `{ trashId, at, operation, entry }` 快照数组；`restoreFromTrash(trashId)` 返回恢复条目、`restoredFromTrashId`，覆盖已有条目时另返回旧版的 `trashId`。所有操作同步执行，文件错误原样抛出。

存储为 `<dataRoot>/personal-memory/entries.json` 和 `.trash/*.json`，可直接本地查看。写入先通过临时文件与原子重命名完成；旧版备份成功后才改动索引。多服务实例每次操作读取最新索引。备份不自动清空，恢复不会消耗备份。

通过 `/learn` 确认时，标题取确认正文的前 40 个 UTF-16 码元，仅供显示。`titleFromText: true` 表示编辑正文后标题同步更新，发给模型的偏好块只放一次正文。未改标题的表单即使回传原值也按此处理。用户另填不同标题后，标题独立保存，后续编辑不覆盖它。旧记录仅在确有学习来源且标题仍等于原有正文的自动标题时沿用此行为；手工创建的标题不跟随正文。

## 场景与预算

- `scene: 'writing'`：文风偏好与常用约定。
- `scene: 'workshop'`：文风偏好、制卡习惯、常用约定。
- `scene: 'preferences'`：全部分类。
- `scene` 也可直接用 `writing-preference`、`workshop-habit`、`rule-note` 或 `custom`。
- 游玩场景或未知场景返回空块，宿主可显式选个人偏好场景；不会把偏好当成剧情记忆。

上述分类是范围上限。通过 `/learn` 确认的 `source.scope` 进一步限定用途：`play` 只进 `writing`，`workshop` 只进 `workshop`，`work` 只进 `writing` 且调用的 `scope.runtimeId`、`scope.workId` 必须与来源逐项相同。同作不区分存档。没有指定范围的原记录（包括字符串来源）继续按分类使用。

先筛掉不适用的记录，再对正文、标题、tags 和分类检索。提供 `query` 时正分结果优先，其余按最近更新时间补足；没有查询词时只按最近更新时间。结果 `{ text, items, usedChars, truncated }` 的 `maxChars` 为整个块的 UTF-16 码元上限，含提示、标题与正文。放不下的整条跳过，不截断原文。

## 整理先审阅，再确认

```js
const preview = memory.curate(); // 默认 apply: false，不写入任何文件
// 审阅 preview.proposals；确认合并后执行：
const result = memory.curate({ apply: true });
// result.trashIds 可恢复合并前每一条完整记录。
```

预览和确认都只在同分类、同适用范围内比较。近似重复生成 `type: 'merge'` 提案，选择较完整文本；不同附加句完整并置，tags 合并，来源保存在 `mergedSources`。数字值不一致、否定与肯定不一致且主题相近时生成 `type: 'conflict'` 审阅项；确认整理也不自动解决冲突。这是可观察词面线索，无法检测所有语义冲突。`maxEntries` 限制扫描数量，`truncated` 标记未扫描部分。

`list()` 对来源混杂或范围无法核清的旧条返回 `scopeReviewRequired: true`，原文件不变。不要把这类条目当成生效偏好。按 `mergedSources[].id` 核对 `listTrash()` 中 `operation: 'curate-merge'` 的原条目和时间，再用 `restoreFromTrash(trashId)` 恢复。只改标题或正文不改变原条目的授权。

参考/复用自：本包 `v2/cjk-bm25.mjs`；自写理由：需要独立本地目录、完整旧快照和确认后整理，采用 Node.js 文件系统原子写入；未取得 dsh-plastic-memory 原码及许可，未复制其代码。
