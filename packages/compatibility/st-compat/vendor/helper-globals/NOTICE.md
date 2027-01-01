# Helper 公共全局资源

供应契约来自酒馆助手 4.12.2 `src/iframe/third_party_script.html`、`src/iframe/predefine.js`（StageDog、N0VI028 与 JS-Slash-Runner contributors，PolyForm Noncommercial 1.0.0）。未复制上述源文件；行为参考的[原许可](https://polyformproject.org/licenses/noncommercial/1.0.0)不替代各库的独立许可。本目录不需要随附原生扩展才能运行；若另发原生维护源或产物，仍须保留其完整许可、原通知并另审组合分发。

- `vue.runtime.global.prod.js`：Vue runtime 原全局发行文件，MIT，版权与版本在文件头，完整许可 `LICENSE.vue`。来源为 Helper 所声明 jsDelivr Vue npm 公共资产，固定供件而不在游玩时联网。
- `vue-router.global.prod.js`：Vue-Router 原全局发行文件，MIT，版权与版本在文件头，完整许可 `LICENSE.vue-router`。来源为 Helper 所声明 jsDelivr Vue-Router npm 公共资产。
- `schema-globals.js`：从本工程现有 dsh-tavern 引用树所安装 Zod 4.6.5（Colin McDonnell，MIT，`LICENSE.zod`）和既有 YAML 2.8.3（Eemeli Aro，ISC，`LICENSE.yaml`）以 esbuild 打包为 `window.z/window.YAML`；无外部运行依赖。
- `showdown.min.js`：SillyTavern 声明的 Showdown 2.1.0 原发行文件，ShowdownJS，MIT，见 `LICENSE.showdown`。
- `toastr.min.js`：SillyTavern `public/lib/toastr.min.js` 原文件，Toastr 2.1.3，John Papa、Hans Fjällemark、Tim Ferrell，MIT，见 `LICENSE.toastr`；同版本未压缩原件 `licenses/toastr-source.txt` 保留原版权与 MIT 链接，仅作许可文本，不执行。

本目录资产在独立 Helper 执行文档统一加载。jQuery、Lodash 沿既有 `original-ui`、`ejs-sandbox` 固定资源和许可供应；服务型 `Mvu`、`EjsTemplate` 由实际宿主接头负责，不由静态库伪造。
