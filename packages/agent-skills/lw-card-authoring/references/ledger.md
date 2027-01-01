# 把硬结果交给账本，把选择留给人

先问哪个结果需要在下一楼、重开与分支里保持一致。没有这类结果，不为凑面板强加数字。

## 例：交船费

在 ledger.fields 中声明 fare 为 mode: hard、type: number、initial: 7、min: 0。动作写入 actions 数组，下面只示范一条动作：

```json
{"id":"pay","title":"付两枚船费","requires":{"ledger":{"fare":{"eq":7}}},"effects":{"ledgerDelta":{"fare":-2},"advanceMinutes":5}}
```

这里故意只允许余额恰为 7 时执行，不能当作通用的“余额足够”。执行后应为 5，再试一次条件不成立。绝对赋值用 ledgerSet，数值差额用 ledgerDelta，不要让旁白再扣一次。开场若有 ledgerOverrides，先核对它覆盖后的初值。需要解释性判断的字段才用 mode: ai 并选 arbiter 或 chronicler；显示方式 display 与可见权限 visibility 分开配置。

## 给隐患留下可感知的迹象

在 clocks 或 lore.clocks 放入时钟，例如：

```json
{"id":"tide","title":"涨潮","segments":4,"initial":0,"visibility":{"scope":"world_only"},"advanceHint":"每过一班船检查潮位","softWarning":"水漫上第一级台阶。","hardConsequence":"栈桥封闭。"}
```

提示文字不等于自动执行。需要满格联动时用 onCompleteEventId 绑定已声明事件。对照“错过一班船”和“打听班次”，检查前者是否推进、后者是否误推。不要把隐藏计数直接写到舞台。启用日程目标后，scheduleGoalActions 的 relievesClockId 只可指向带 warningAt 的公开时钟。
