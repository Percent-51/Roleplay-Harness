# 把角色底栏的调整保存到当前回复

玩家在底栏重新分配点数后，可以先看原值、申请值和不会保存的附加字段，再决定是否保存。聊天草稿另行处理：填稿、发送、页面内缓存和按钮提示都不能代替存档确认。

## 谁能提出调整

宿主只取[本次只读视图](author-template-state.md)中实际读过的一个根的完整赋值。须核实玩家操作、当前挂载、档支、作品版本、唯一启用的 `character/bottom/merge` 声明、原槽及读写许可。核稿绑定原值和这次赋值，不从摘要、同名字段、上一页或本地缓存推断。两个会话方法只给宿主使用，不提供给卡内脚本。

## 预览和确认

- `prepareTemplateStatePatch({templateId,field,value,expectedRevision})` 同步返回 `{changes:[{path,before,after}],omitted:[path]}`，不写盘。修订号为数字。路径依次包含模板 ID、声明根和逐段原键，数组下标为十进制字符串，不拆含点的键。
- 仅既存、非只读的同型叶可以变化。对象须保有原键；数组长度、顺序、各行原值必须全同。仅数组中原对象行直接多出的普通展示标量可列入 `omitted`，保留原数组，不将附加值写入变量或回放。缺键、换型、增删行、改行、嵌套新增、危险键或归属不明，整笔拒绝。
- `commitTemplateStatePatch({templateId,field,value,expectedRevision,expectedChanges,expectedOmitted},verify)` 复算并逐项对照预览。无实际改动不提交。沿原 `state.edit` 逐叶核准实际状态路径（去掉模板 ID，另传 `templateId`），由宿主在原子写入前通过 `bookFence` 调用 `verify()`，复核同一挂载、来源和玩家批准；返回 false 或抛错即拒绝。取消、失权、修订变化或预览不符都不留半笔。
- 一次提交只推进当前支一次修订，返回 `{status:'applied',revision}`。更新尾楼数据、当前槽与检查点，在该回复原有结算依据中追加实际叶的 `manual` 操作。开场无模型结算，不补造旧凭据。其他回复版本、原卡与其他档不改。宿主以同档读回核实结果，回执不明先查原档，不自动重交。
