# MVU 变量框架实战手册（InitVar ＋ Zod 4 ＋ UpdateVariable / JSONPatch）

先判断这张卡到底需不需要数值。纯叙事、日常陪伴、以人物回应为主的卡完全可以零 MVU、零状态栏；只有确实需要经营、养成、战斗、阶段推进或明确数值面板时，才启用变量系统。

> 本文是独立制卡协议参考。以 `MagicalAstrogy/MagVarUpdate`（MIT）的公开变量接口和 JSONPatch 约定为准。历史参考：助手的 MVU 接口声明与 `helper-mvu-context-20261203` 的 Zod 4 适配记录。实际可调用范围以目标宿主提供的能力为准。

## 一、一条完整的 MVU 状态链

```text
[InitVar] 初值（＋可选 Zod 4 Schema）
  → 提示词注入当前 stat_data（蓝灯 D1）
  → 模型输出 <UpdateVariable>（_.set 命令或 <JSONPatch>）
  → MVU 解析校验并写入本楼层 stat_data
  → 触发 Mvu.events.VARIABLE_UPDATE_ENDED → 面板按本楼层刷新 → 随存档冷读恢复
```

任何一环断裂都不能宣称状态已保存。切记：**`tavern_helper.variables` 只是脚本配置数据，不能冒充 `stat_data` 初值。**

## 二、初值设计（`[InitVar]` 世界书条目）

MVU 会在新开局时扫描所有**名称/注释包含 `[InitVar]`** 的世界书条目。**硬契约：`[InitVar]` 条目必须显式设为 `enabled: false`！** 引擎初始化会自行读取禁用态条目；若误留 `enabled: true`，整块初值 JSON 会被当作普通世界书灌进提示词，既白耗上下文又污染前缀缓存。

### 经典二元组写法（初值 ＋ 更新说明）
```json
{
  "日期": ["03月15日", "mm月dd日，按剧情经过天数推进"],
  "资金": [100, "非负整数，接单收定金或进货后增减，禁止凭空编造"],
  "角色": {
    "宁霜": {
      "信任": [20, "0~100整数；共同修好重要旧表或替她解围时+2~+5；普通寒暄不变"],
      "当前状态": ["在工作台调游丝", "随本轮行动更新为简短客观状态"]
    }
  }
}
```
- **多开场不同初值**：在备选开场白（`alternate_greetings`）末尾附 `<UpdateVariable>` 覆盖语句，MVU 会在 `[InitVar]` 基础上按所选开场自动覆写。
- **不给 AI 看的内部字段**：需要避开酒馆助手取值宏的私有数据可用 `$` 前缀；只读派生字段可用 `_` 前缀（在 Zod 适配层防模型直接篡改）。

## 三、蓝灯状态注入与两种更新方言（不要混写！）

在世界书里放一条常驻 `at_depth`（典型 `depth: 1` 或 `0`，`role: system`）条目，把当前 `stat_data` 喂给模型并规定更新格式（优先用 `{{format_message_variable::stat_data}}` 输出 YAML，不要外面再手工套引号）：

### 方言 A：经典 `_.set` 命令（稳定版 MVU 最广泛兼容）
支持 `_.set(path, oldVal, newVal)`、`_.add(path, delta)`、`_.insert(path, keyOrVal)`、`_.delete(path, key)`、`_.move(from, to)`：
```xml
<UpdateVariable>
<Analysis>
资金: Y (收下航海怀表定金30)
角色.宁霜.信任: N (初次谈价，尚未建立信任事件)
</Analysis>
_.set('资金', 100, 130);//接单收下30定金
_.set('角色.宁霜.当前状态', '在工作台调游丝', '核对怀表摆轮轴磨损');//检查来客怀表
</UpdateVariable>
```

### 方言 B：新版 `<JSONPatch>`（RFC 6902，MVU Beta / 结构化输出首选）
适合复杂嵌套对象、数组和强类型 Zod 4 校验：
```xml
<UpdateVariable>
<Analyze>
资金增加30；宁霜状态更新。
</Analyze>
<JSONPatch>
[
  { "op": "replace", "path": "/资金", "value": 130 },
  { "op": "replace", "path": "/角色/宁霜/当前状态", "value": "核对怀表摆轮轴磨损" }
]
</JSONPatch>
</UpdateVariable>
```
- **严格二选一**：一张卡只用一种更新方言，绝不在同一条规则里混教 `_.set` 和 `<JSONPatch>`！
- **配套局部正则（纯酒馆必配）**：
  1. 去除 `<UpdateVariable>[\s\S]*?</UpdateVariable>`（作用范围 AI 输出，勾 `仅格式显示`＋`仅格式提示词`，既不让玩家看到代码，也不让旧更新块污染后续上下文）。
  2. 若用状态栏占位符，再配对应显示/隐藏提示词正则。

## 四、Zod 4 Schema 实战契约（给复杂卡上硬类型护栏）

MVU 进阶卡使用酒馆助手全局提供的 **Zod 4 `z`**，通过 `registerMvuSchema(Schema)` 注册校验（不把第二份 Zod runtime 打进卡）。**硬契约：`schema.ts` / 校验脚本严禁写任何外部 `import` 语句（例如 `import { z } from 'zod'`）**——沙箱运行时已全局注入 `z` 与 `registerMvuSchema`，写外部 `import` 会直接加载报错。写 Schema 守住 5 条硬纪律：

1. **必须幂等**：`Schema.parse(Schema.parse(x))` 结果必须完全相等！禁止在 `.transform()` 里做自增、扣费、`Date.now()` 或随机数。
2. **用 `.prefault()` 代替 `.default()`**：让默认值也完整走过校验和 transform；对象容器用 `.prefault({})` 时，其所有子字段必须有合法缺省值。
3. **容器选型（Zod 4 准确写法）**：
   - 数字：`z.coerce.number()`（可接 `.transform(v => Math.min(100, Math.max(0, v)))` 做防越界 clamp）；
   - 布尔：`z.boolean()`（**禁用** `z.coerce.boolean()`，它会把字符串 `"false"` 转成 `true`！）；
   - 固定字段：`z.object({ ... })`；
   - 动态物品/任务/NPC 集合：优先 `z.record(z.string().describe('名称'), ItemSchema)`（Zod 4 必须传 key + value 两个参数；允许缺键的枚举字典用 `z.partialRecord(z.enum([...]), ValueSchema)`）。
4. **只读派生字段用 `.transform()` 算，别让模型自己维护**：
   ```ts
   export const Schema = z.object({
     资金: z.coerce.number().transform(v => Math.max(0, Math.round(v))).prefault(100),
     信任: z.coerce.number().transform(v => Math.min(100, Math.max(0, v))).prefault(20),
     _关系档位: z.string().prefault('合伙试探'),
   }).transform(d => ({
     ...d,
     _关系档位: d.信任 >= 70 ? '生死搭档' : d.信任 >= 40 ? '默契拍档' : '合伙试探',
   }));
   ```
   模型只需改 `信任`，`_关系档位` 由 Schema 自动重算，且带 `_` 前缀的段会被适配层拦住直接改写。
5. **跨回合限幅靠事件钩子，不靠 Schema**：像“单回合好感增幅不超 +3”需要对比旧值，写在 `eventOn(Mvu.events.VARIABLE_UPDATE_ENDED, (vars, prevVars) => { ... })` 里，并用 `_.clamp` 护栏。

## 五、显示层读取与事件订阅

- 面板脚本开头先 `await waitGlobalInitialized('Mvu')`。
- 读本楼层变量：`Mvu.getMvuData({ type: 'message', message_id: getCurrentMessageId() }).stat_data`（历史楼层读自己的 `message_id`，绝不拿 `'latest'` 覆写旧楼层）。
- 订阅 `Mvu.events.VARIABLE_UPDATE_ENDED` 刷新面板，并记住初始化时主动渲染一次。
- **展示层只读**：面板不替代模型私自改账；若确实需要脚本修正模型拼写错误（如中文间插 `-`），监听 `Mvu.events.COMMAND_PARSED`。

## 六、关系数值与工具边界

- 关系数值必须由真实事件驱动，写清正事件、保持原值的反例（普通寒暄、礼貌回应、买东西不自动加分）、单次变化上限；阶段门槛须为“数值＋实际事件”共同判断，不到分数就替玩家宣布关系升级。
- `propose_template_variable` 只改声明式模板初值，不替代 MVU 初始化器；改 MVU 卡时直接提案修改对应的 `[InitVar]` 世界书条目、蓝灯更新规则、局部正则与 `tavernHelper` 脚本，诚实标注对 MVU 插件的依赖。
