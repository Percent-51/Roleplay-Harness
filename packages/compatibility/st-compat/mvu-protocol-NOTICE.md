# MVU 协议来源与修改

自研的有版本 schema 注册、严格迁移、宿主原子事务与桥接接点位于 `mvu-protocol.mjs`、`st-shell-session.mjs` 和 `bridge/`。新旧数据事件参数、嵌套 delta 展示与订阅生命周期参考以下来源；没有搬入远端执行脚本或 Cica 的宽容更新器。

- MagicalAstrogy & StageDog，MagVarUpdate：本地 dsh 供件 `c8f31d62689092646517cb05955101e0bad2fb69/tavern-plugin/lib/vendor/magvarupdate/upstream/src/function/update_variables.ts`、`variable_def.ts`，独立 MIT。展示从逐操作日志改为原子事务净变化，数组整值比较；本项目无 lodash/klona 依赖。
- flizzywine，dsh-tavern：同供件 `src/client/runtime/helper-event-api.js` 的顺序/stop/清理行为，AGPL-3.0；本项目继续使用本地 Map 总线。
- Shikasar7，CicaTavern，固定 commit `de92bb029a1b0641ccbfb554c6a7715ae685d13c`：`server/card-scripts.mjs` 的事件顺序，AGPL-3.0-only；本次只参考接口，不复制容错路径。
- TavernHelper 4.12.1：`@types/iframe/exported.mvu.d.ts` 的接口参数；该类型文件不随本协议装载。原生适配器另行维护的 Helper 源码及编译产物仍受 PolyForm Noncommercial 1.0.0 约束，不改授许可。组合发布判断继续由 `docs/third-party-licenses.md` 管理。

## MagVarUpdate MIT 通知

2026-12-05：`mvu-update-markup.mjs` 复用同作者 MagVarUpdate `src/function/update/structured_update.ts:4–234` 的结构扫描与标签配对，去除 TypeScript 类型并补 `Update_Analysis` 别名。用于经典命令、JSONPatch 与完整协议的共同边界；思考区、字符串和注释中的标签不执行，未闭合结构保留给调用方报错。以下 MIT 通知同时覆盖该文件。

Copyright (c) 2025 MagicalAstrogy & StageDog.

Permission is hereby granted, free of charge, to any person
obtaining a copy of this software and associated documentation
files (the "Software"), to deal in the Software without
restriction, including without limitation the rights to use,
copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the
Software is furnished to do so, subject to the following
conditions:

The above copyright notice and this permission notice shall be
included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES
OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT
HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,
WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR
OTHER DEALINGS IN THE SOFTWARE.
