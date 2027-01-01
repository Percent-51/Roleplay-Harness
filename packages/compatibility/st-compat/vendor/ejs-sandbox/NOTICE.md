# EJS 沙箱的第三方来源

- `ejs.js`：完整原文件，复用 DSH 保留的 ST-Prompt-Template 上游 `d6f520d149aba146305b0b781ddd691d449c28d2/src/3rdparty/ejs.js`，未修改。EJS 作者 Matthew Eernisse、Tiancheng “Timothy” Gu；Apache-2.0，见 `LICENSE.upstream` 及文件内版权声明。上游仓库：<https://github.com/zonde306/ST-Prompt-Template>，独立 EJS：<https://github.com/mde/ejs>。
- DSH 供件来源：<https://github.com/flizzywine/dsh-tavern>，本地受管目录 `dsh-tavern-c8f31d62689092646517cb05955101e0bad2fb69`；模板插件外层为 AGPL-3.0，全文保留在 `LICENSE.plugin-reference`。
- `../../ejs-read-context.mjs`：取值和聊天读取函数复用上述固定 ST-Prompt-Template 的 `src/function/variables.ts`、`src/function/chat.ts`，最近消息 getter 复用 `src/function/ejs.ts:prepareContext`，作者 zonde306 与 ST-Prompt-Template contributors，AGPL-3.0。修改为去除 TypeScript 标注，宿主变量改由回合 JSON 输入提供，保留原读取与消息筛选算法；DSH `packages/dsh-tavern-STcontext/lib/prompt-template.mjs` 的 JSON guest 接头作为适配参考。未采用插件 handler/command/UI。
- `lodash.min.js`：从 DSH `tavern-plugin/lib/vendor/runtime-assets/lodash/` 复制的完整 Lodash 4.17.21，未修改；OpenJS Foundation and other contributors，MIT，完整版权与许可保留于 `LICENSE.lodash`。只在 QuickJS guest 内用于原读取函数的路径与深复制。
- `quickjs-wasi/`：Vercel, Inc.，3.6.2，MIT，见该目录 `LICENSE`；<https://github.com/vercel-labs/quickjs-wasi>。从已有本地 npm 包保留 dist 的四个原 JS 文件、包身份与 `quickjs.wasm`，不加载其可选扩展。WASM 内含 QuickJS-NG，MIT；保留其独立通知 `LICENSE.quickjs-ng`。
- 本项目 `ejs-template-renderer.mjs` 的编译默认值采用固定上游 `src/function/ejs.ts:evalTemplate/compileTemplate` 的 `async: true`、`outputFunctionName: 'print'`、`_with: true` 与 `localsName: 'locals'`；Promise 使用 quickjs-wasi 原微任务／结果 API 求值。改造接线按 AGPL-3.0 管理，保留 zonde306 与 contributors 署名。它不修改第三方编译器，不自写 EJS 语法，不提供文件／网络／宿主函数。

重建供件时，从上述原 npm 包复制同名文件，从固定 ST-Prompt-Template 提交复制 `ejs.js`，保留所有许可。网络分发前，发行负责人须把这些文件、接线源码与许可一同加入对应源码及源码获取入口；本任务没有发布。

2026-12-05 修改：`ejs-read-context.mjs` 按同一固定上游 `src/function/variables.ts:setVariable` 与 `src/function/ejs.ts:prepareContext` 的点路径、局部域别名及缓存更新语义补齐 `setvar`/`setLocalVar`。仅改造本次求值的深复制 JSON 表，不接入上游宿主保存、磁盘或网络。实现复用现有 Lodash 路径操作，署名与 AGPL-3.0 许可沿既有条目保留。

2027-01-01 修改：同一 `ejs-read-context.mjs` 在本次求值内复用固定上游 `src/function/variables.ts:195–224,287–305,385–389,738–766` 的条件写入、索引、合并和返回值语义，沿 `src/function/ejs.ts:278–279` 的局部域绑定。缓存和指定域共用一次判定，原输入与消息槽由本项目快照提供；不引入插件的宿主跟踪计数或持久化。作者、AGPL-3.0 许可和 Lodash 来源同上。

2027-01-01 补充：按同一上游 `src/function/variables.ts:699–726` 的 Lodash 读写语义，局部域已有完整键时优先用该键。按写前键名向同次请求的后续宏同步变更是本项目接线。

2027-01-01 补充：沿同一上游 `src/function/variables.ts:287–325,446–455` 无 schema 时的对象引用语义，同路径原位修改共享对象时也更新本次请求的局部宏。宏读值复用本项目 `macros.mjs` 中依据 SillyTavern 1.19.0 `public/scripts/variables.js:getLocalVariable` 的数值转换。只传宏值或删除标记，不传沙盒对象。
