# 互动故事成书工坊

把一次互动故事会话整理为可阅读的书：先在本地清洗与分章，再选择 Markdown、纯文本或 EPUB；需要时注入模型润色，或把故事终局整理为续作世界书。

运行环境为 Node.js 24，无外部 npm 依赖；公共入口为 `index.mjs`。本包只返回字符串、Buffer 或对象，不写文件、不发送网络请求。

## 本地生成一本书

```js
import { cleanStoryMessages, splitChapters, exportStoryBook } from './index.mjs';

const messages = cleanStoryMessages([
  { is_user: true, name: '旅人', mes: '我推开旧宅的门。' },
  { role: 'assistant', text: '<gametxt>门后传来一句问候。</gametxt><think>草稿推理</think>' },
]);
const book = {
  metadata: { title: '旧宅来信', author: '旅人', description: '一场关于重逢的故事。' },
  chapters: splitChapters(messages, { strategy: 'single' }),
};
const markdown = exportStoryBook(book, { format: 'md' }).content;
const epub = exportStoryBook(book, { format: 'epub' }).buffer;
```

也可直接调用 `exportStoryBook({ messages: 原始消息数组, metadata, splitOptions: { strategy: 'auto' } }, { format: 'txt' })`。多分支列表必须用 `splitOptions.branchId` 指定目标，未标分支的行视为宿主已物化的公共前缀；继承切点由宿主解析，工坊不猜测父分支。预分章时传入单分支 `chapters`。无可读正文时不生成空书。

一次导出按 UTF-8 计量，正文及书目信息合计 16 MiB、单章 2 MiB、最多 4096 章，封面 10 MiB；超限报 `STORY_BOOK_LIMIT`，不截掉尾章。封面支持本地 PNG、JPEG、WebP 字节、Base64、对应 data URL 及宿主的 `{mimeType,data:Buffer}`，拒绝远端地址与类型不符的字节。Markdown 将作者文本作为字面量排版；EPUB 逐章生成并压缩 XHTML。

### 消息与分章契约

- 接收 ST 的 `mes/is_user/is_system/name`，以及 AT、LW 的 `role/content` 或 `role/text`；`content` 也支持文本块数组。纯字符串作为叙事消息。system、tool、function 与 ST 元数据行不入书，user 与 assistant 正文都保留；不替玩家补写动作。
- `cleanStoryMessages` 返回 `{ id, role, name, content, floor }[]`，`floor` 是从 1 开始的原始消息位置，清洗后为空的消息不入书。已清洗消息再次清洗保留原 `floor`。
- 清洗移除变量更新、分析、JSONPatch、思考、状态占位符，以及 HTML 状态面板、style/script/iframe 和相应代码块；`gametxt` 保留内部正文。普通 HTML 段落转为纯文本，保留段落与对话顺序，空行统一为一行。正文中的比较符号与普通引用不当成 HTML 删除。
- `splitChapters(messages, { strategy, floorsPerChapter })` 返回 `{ id, title, content, sourceFloors, kind }[]`。`single` 合为一章；`by-floors` 按保留消息条数分组，默认每 8 条；`auto` 优先识别开头的“第…章”或 Markdown 章节标题，并在达到分组条数后的叙事消息处切章，不截断段落。
- `metadata` 支持 `title/author/description/language/identifier/modified/cover`。语言默认为 `zh-CN`。无封面时不生成封面资源。`modified` 为可选 ISO 时间；EPUB 自动生成标识符与修改时间。
- 多章 Markdown 有目录锚点；纯文本有书名、简介与章节分隔；EPUB 3.0 有导航、旧阅读器 NCX、CSS、封面页和完整阅读顺序。所有动态 XML 内容统一转义，不把故事作为 HTML 执行。导出格式只接受 `md/txt/epub`。

## 润色与人物志附录

```js
import { polishStoryBook, exportStoryBook } from './index.mjs';

const polished = await polishStoryBook(book, {
  runModel: async ({ system, prompt, signal }) => hostModel({ system, prompt, signal }),
  worldbookEntries: [{ comment: '林舟', content: '旧宅的守信人。' }],
  memoryEntries: [{ title: '终局', content: '林舟最终把信交给了旅人。' }],
  maxChapters: 10,
});
const result = exportStoryBook(polished, { format: 'epub' });
```

`maxChapters` 是润色正文的章节数上限，超出的章节保留原稿。有附录材料时，另调用一次 `runModel` 整理附录。省略 `runModel` 则仅在本地汇编。端口接收 `signal`，返回字符串或 `{text}`。单章失败或返回空文本时保留原章并记录 `warnings`；附录整理失败时使用原材料。出版前请核对润色后的剧情事实。

## 校审并生成续作世界书

```js
import { auditContinuityAndBuildSequelWorldbook } from './index.mjs';
const result = await auditContinuityAndBuildSequelWorldbook(book, { runModel });
// result.timelineIssues / unresolvedThreads / characterArcs
// result.sequelWorldbook：可 JSON.stringify 的世界书条目数组
```

校审使用每章前 1800 个字符。模型返回 JSON 对象（也接受 JSON 代码围栏），例如：

```json
{
  "timelineIssues": [{ "description": "同一夜发生顺序冲突", "chapterIds": ["chapter-001"], "evidence": "原文证据" }],
  "unresolvedThreads": [{ "thread": "信封上的徽记", "introducedIn": ["chapter-001"], "evidence": "原文证据" }],
  "characterArcs": [{ "name": "林舟", "finalState": "已交出信件，仍留在旧宅", "evidence": "原文证据" }]
}
```

校审不自动修订小说正文。缺失数组按空列表处理，章节引用与结论由作者核对。模型还可返回 `sequelWorldbook` 数组；本地将有效条目整理为 `uid/key/comment/content/constant/selective/order/position/enabled` 字段，宿主按目标导入器包装顶层文件。

## 验收

```powershell
node --max-old-space-size=96 --test 'tests/story-book-workshop/*.test.mjs'
```

离线验收覆盖 500 轮多分支回读、混合协议、分章、三格式、封面与容量边界，以及模拟润色、附录、校审和世界书字段。

参考/复用自：本仓 `packages/compatibility/charx-and-portable-backup.mjs:crc32/writeZip`（许可 AGPL-3.0，沿项目自有源码授权）；自写理由：现有 ZIP 写入器未公开导出且绑定备份模块，本包提取其自有 ZIP 布局思路并独立实现 EPUB 资源与三档成书流程，不引入其运行依赖或外部源码。
