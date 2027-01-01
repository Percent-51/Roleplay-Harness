# 导入 ST JSON 角色卡时选一本配套书

给没有内嵌书的角色卡选一本 JSON 世界书，确认导入后会得到一份带书的新作品。比如独立书只有 0、7、19 三条，工坊改第 7 号的正文后，导出**整张角色卡**，在另一处单独导入这张卡即可读到改稿。第 7 号不会因排在第二行变成 1。无需再附原书。

## 两种书，分别读入

- **卡内数组**：`entries` 是非空数组，每行有唯一的安全整数 `id`（含 0）和文本正文 `content`。整卡导出保留原字段，局部改词只同步原来已有的写法。RPH 能读到的别名不一定是 SillyTavern 导入卡内书时读取的字段。
- **ST 独立书**：非空 `entries` 对象。每个键是该行非负安全整数 `uid` 的十进制原写法，如 `"7"` 对应 `uid: 7`。允许稀疏编号；不按行号、标题或 `displayIndex` 重新派号。要有原生主副词数组、启停、顺序与位置。支持角色前、角色后和指定深度（0、1、4）。混入另一份 `originalData`、独立表中已有卡内 ID、槽位不符、重键、冲突字段或无法兑现的筛选条件时，在分配作品前拒绝整本，不静默删条。

独立书按 ST 的对象枚举顺序转换成卡内数组。保留书头、作者扩展、原 `uid` 与其他自定义数据。映射 `uid → id`、`key/keysecondary → keys/secondary_keys`、`disable → !enabled`、`order → insertion_order`。原数值位置进入 `extensions.position`，卡内顶层按 ST 写 `before_char` 或 `after_char`；指定深度仍按扩展的数值位置、深度和角色执行。保留概率开关、同组竞争及递归条件里的 0 和 false。未写同组计分开关或显式写 `null` 时，条目沿用书头的计分设置；只有明确写 `false` 才退出计分。通过工坊的原位条目编辑更改查词或启停时，同时更新已有的两种写法。独立书原文件不变，此处导出的是带书的整卡，不是独立书文件。

### 想让 SillyTavern 也读到改过的副词

用卡内数组配书时，先在书的副本中按下面的写法填好字段。例如，7 号告示要同时提到“渡口”和“夜”才出现：

```json
{
  "entries": [{
    "id": 7, "content": "末班船九点离岸。",
    "keys": ["渡口"], "secondary_keys": ["夜"], "selective": true,
    "enabled": true, "insertion_order": 70, "position": "after_char"
  }]
}
```

在工坊把副词从“夜”改成“暮”，导出的整卡里应能找到 `data.character_book.entries[0].secondary_keys`，值为 `["暮"]`。若原行只写 `keysecondary`，改后仍只写在那里。RPH 重导能读到“暮”，但 SillyTavern 1.19.0 的 `convertCharacterBook` 会读成**没有副词**。

尤其要显式写 `enabled: true` 来启用条目。省略 `enabled` 时，SillyTavern 会把该行当作停用，即使另写了 `disable: false`。主词和顺序分别用 `keys` 和 `insertion_order`，不能只写 `key` 和 `order`。原来两种写法都有时，主副词和启停要逐项一致。

这是按 SillyTavern 1.19.0 `public/scripts/world-info.js:5626–5644` 核对的字段读法。上面的例子用于数组书；数字键独立书按前一节转换，不要先把它拆成数组。

## 范围与回执

只接标准 v2/v3 的 `data` 卡。可以没有书，或只有空 `entries` 数组与空 `extensions`。不追加、不替换已有书、配置、别名、镜像或本地包。只有单一 `data.extensions.world` 软引用可按原文件名约定精确兑现，兑现后只移除作者副本上的该引用。不按文件名搜索、不读取相邻文件、不启用全局书或预设。未选书沿用原流程。

仅 `import` 明示 `runtimeId=sillytavern`、`format=json` 时允许 `stWorldbook`，且仅含 `id`（单个 JSON 文件名）和 `base64`（当次提供的 UTF-8 JSON）。预检只读卡。成功及冷开 `read` 返回 `stWorldbook: {id, entryCount}`，计数是导入条数，不是触发数。错误文件、字节、卡格式、书结构或歧义行以 `CARD_WORLDBOOK_INVALID` 拒绝；已有书、其他书源或引用冲突以 `CARD_WORLDBOOK_CONFLICT` 拒绝。

`originalCard` 留存导入前的卡。只有作者副本的 `data.character_book` 装入所选书，沿 `unmappedOriginal.card` 供游玩、工坊和导出；映射的 `card` 是独立草稿。不把书头继承值写入各行。扫描和递归沿现有 ST 选择器，`token_budget` 是原声明，不代替活动预算。备份沿用 `importDraft`。重导带书整卡不会凭内容重建导入历史或原附件名。

## 复核：改的是 7 号，原书没变

**公开源码**：在源码根目录用 Node.js 24 运行下面的 ES 模块（从标准输入传给 `node --no-global-search-paths --input-type=module -`）。示例调用[导入与工坊接口](../packages/desktop-product/docs/rph-0.2-api.md#json-卡外挂世界书回执)的本地实现，在系统临时目录建两个独立资料根，不启动客户端或调用模型。

```js
import assert from 'node:assert/strict';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stWorldbookInput } from './packages/client/runtime-shell/ecosystem-transport.mjs';
import { createCardImporter02 } from './packages/desktop-product/rph-0.2-card-import.mjs';
import { createDiskOriginalReader } from './packages/desktop-product/rph-0.2-real-host-files.mjs';
import { createCardWorkingCopy02 } from './packages/desktop-product/rph-0.2-card-working-copy.mjs';
import { entryReader } from './packages/desktop-product/workshop-entry-patch.mjs';
import { exportWorkshopDraft } from './packages/desktop-product/rph-0.2-draft-workshop.mjs';

const runtimeId = 'sillytavern';
async function library() {
  const persistenceRoot = await mkdtemp(join(tmpdir(), 'st-book-'));
  const stCharactersRoot = join(persistenceRoot, 'characters');
  await mkdir(stCharactersRoot);
  const importer = createCardImporter02({ root: join(persistenceRoot, 'card-imports'), stCharactersRoot,
    assertAccess(kind, target) {
      assert.equal(kind, 'card-import');
      assert.equal(target.runtimeId, runtimeId);
    } });
  const drafts = createCardWorkingCopy02({ persistenceRoot, readOriginal: createDiskOriginalReader({ stCharactersRoot }) });
  return { importer, drafts };
}

const card = { spec: 'chara_card_v3', spec_version: '3.0', data: { name: '守渡人', first_mes: '候船。' } };
const entries = Object.fromEntries([0, 7, 19].map(uid => [uid, {
  uid, key: ['船期'], keysecondary: [], disable: false, order: 80, position: 1, content: '旧告示' + uid,
}]));
const book = new File([JSON.stringify({ name: '渡口', entries })], '渡口.json');
const input = await stWorldbookInput(new File([JSON.stringify(card)], '守渡人.json'), runtimeId, { stWorldbookFile: book });
const a = await library();
const first = await a.importer.invoke('import', input);
assert.equal(first.stWorldbook.entryCount, 3);
const scope = { runtimeId, workId: first.workId };
const draft = await a.drafts.read(scope);
const page = entryReader(draft, scope)({ offset: 1, limit: 1, expectedRevision: draft.revision });
const { entryKey, expectedEntryHash } = page.items[0];
assert.deepEqual(entryKey, { field: 'uid', value: 7 });
await a.drafts.save({ scope, expectedRevision: page.revision,
  ops: [{ entryKey, expectedEntryHash, changes: { content: '末班船改到九点' } }] });

const payload = exportWorkshopDraft((await a.drafts.read(scope)).card, 'json').toString('utf8');
const b = await library();
const second = await b.importer.invoke('import', { format: 'json', runtimeId, payload });
const restored = await b.drafts.read({ runtimeId, workId: second.workId });
const rows = restored.card.data.character_book.entries.map(e => [e.id, e.content]);
assert.deepEqual(rows, [[0, '旧告示0'], [7, '末班船改到九点'], [19, '旧告示19']]);
assert.deepEqual(JSON.parse(await book.text()).entries, entries);
const original = await a.importer.invoke('read', { importId: first.importId });
assert.deepEqual(original.originalCard, card);
assert.equal(JSON.parse(Buffer.from(original.unmappedOriginal.data, 'base64')).card.data.character_book.entries[1].content, '旧告示7');
console.log(rows);
```

第二次只给整卡。输出的 0 号、19 号仍是旧告示，7 号是新船期；最初选择的书仍保留旧告示。

**完整开发仓**：在仓库根运行 `node tests/desktop-product/st-selected-worldbook-object.test.mjs`，另核主副词、启停、同组竞争和冲突拒绝。这份专测不随公开源码分发。
