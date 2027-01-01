# 旧工坊卡声明语义

把真实卡中明确的变量、状态块和静态模板编译为可审计声明；宿主保存原卡，模块只返回候选，不自行提交。

```js
const compiled = compileLegacyWorkshopCard(card);
const state = compiled.initialState;
const update = parseLegacyWorkshopUpdate(compiled, reply, state, { streaming: false });
// update.candidate 交给落账层；确认提交后再用其状态渲染。
const panels = renderLegacyWorkshopPanels(compiled, committedState);
for (const surface of panels.surfaces) registry.register(surface);
```

## 变量保持原意

`templates` 保留每个模板的命名空间，`initialState[templateId]` 是完整原初值。编译结果含 `gauges`（明确有限上下限的数值）、`flags`（普通 boolean 卡状态）和 `variables`（其它类型）；所有声明、候选和 trace 标注 `source:'author-rule'`。这些 flags 不是权限授权，不带伪造的 grantActions。无上限变量仍为类型变量，不为了适配数值仪表盘修改上限。

支持平铺字段、`fieldDefinitions` 和 `properties`，类型为 number/integer/boolean/string/text/enum/array/object/null/any 及 `array<T>`（T 为上述集合中除 enum 外的类型）。text 映射为 string；无类型按原 JSON 初值推断，未声明固定类型的 null 空槽编译为 any，保留 null 初值并允许填入完整对象；显式 type:null 仍只接受 null。旧模板的十进制数值文本保留为 string，并以 `numericType` 记录数值说明，在编译时校验有限性、整数与 bounds；显式 MVU schema 不允许此文本替代数值。读取显式 bounds/enum；描述中的明确 0–100 与正整数、无上限约定可形成约束，来源路径保留在 trace。初始对象优先于 schema default，缺少两者时报错。各类型接受的值和拒绝条件见[变量声明与值校验](variables.mjs)。字段合法不表示获准落账；[宿主接入契约](CONSUMER-CONTRACT.md)另列候选、提交和显示的职责。

本批模板更新模式为 `merge`；其它模式显式报 `LEGACY_WORKSHOP_UPDATE_MODE`，不改成合并。生成表面按 order 排列，原 placement/order 在 trace 中交给壳的槽位选择者，不向字段受限的表面声明额外塞键。

## 状态块只形成候选

从世界书公开模板或 `variableSchema._update_rules` 中读取逐行状态块字段，不读脚本推导。支持 `<name>…</name>` 和 `<<<NAME` 换行到独立 `>>>` 两种完整模板。按实际字段行数记录必需字段，标题中的口头数字不替代机器模板。

`parseLegacyWorkshopUpdate(compiled,text,state,{streaming})` 返回 `{matched,candidate,updates,blocks,deferred,sourceText,source}`；candidate 为状态副本。完整块有错时抛出 `LEGACY_WORKSHOP_*`，不提交前半；流式未闭合块暂存，候选不包含该块。无块保留当前状态。字段以绝对值覆盖，不按 delta 二次累加；只映射已声明的同名变量，其它协议字段保留在 block 的 values 中。`delta` 和 `flags` 不晋升为变量或权限。

云养 `<yunyang_state>` 现场字段只进入对应块快照；长期模板仅更新其已声明的重叠字段，六个事实数组不从地点或情绪推断。日期/时间/枚举约束来自字段机器定义或公开模板。当前能力不从自然正文推测状态，也不替作者生成四条推荐动作。

## 静态表面不执行卡脚本

纯 HTML/CSS 模板支持 `{{field}}` 的文本及属性占位，变量值按 HTML 转义；属性仍受既有静态白名单约束，不支持的属性进入适配项。模板使用已有隔离表面的 `id/kind/title/html/css/actions` 形状，`actions:[]`，无作者脚本、外部资源或主文档写入。空 HTML 返回无表面。

含脚本、事件、iframe、SVG 或外部资源的模板保留为 `adaptationItems`，不把删掉脚本的残壳当作还原完成。可以传显式声明 `panelBindings[templateId]`（`{field,label}` 数组），生成只读数值/状态面板；来源标注为作者规则与调用者适配选择分别记录。真实姜禾首批用此声明面板显示卡内初值和模拟更新值，原雷达、折叠及行动按钮仍待适配。

例如先把脚本面板中的心境和时段显示出来：

```js
const compiled = compileLegacyWorkshopCard(card, {
  panelBindings: {
    jh_state_panel: [
      { field: 'mood', label: '心境' },
      { field: 'slot', label: '时段' },
      { field: 'day', label: '天数' },
    ],
  },
});
const { surfaces } = renderLegacyWorkshopPanels(compiled, committedState);
```

## 显式骰子复放

`rollLegacyWorkshopDice({notation,seed,cursor})` 支持 `NdM±K`，返回 rolls/total/nextCursor 和 RNG 版本。显式 seed 与 cursor 是恢复输入，不使用系统时钟或 `Math.random`。`evaluateLegacyWorkshopDice(compiled,id,{seed,cursor})` 只接受卡中已声明的 dice 项，附作者规则来源。结果仍是候选，不自动写变量。

## 接入与范围

入口 `index.mjs` 为浏览器 ESM。真实样本路径和结构清点见 `INVENTORY.md`，代码不读文件、不复制整卡、不加载外部平台源码、不执行样本脚本。世界书和正则供件可继续按原模块消费；本模块不重新实现那两个引擎。

候选提交、表面实际挂载、能力授权和退出恢复由宿主负责。本模块单测验证声明、候选和生成表面内容，不等同于已安装运行。
