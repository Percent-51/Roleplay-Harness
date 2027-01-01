# 旧工坊卡声明语义供件

2026-11-28。Task：`task_548a2deff731`；Dispatch：`ctx_fdbf494e58fa`。先交 `INVENTORY.md` 后按协调者确认继续实现。

## 可直接消费的能力

入口：`packages/compatibility/st-compat/legacy-workshop-card/index.mjs`。

- `compileLegacyWorkshopCard(card,{panelBindings})`：去重 UI 模板镜像，保留模板命名空间；返回 initialState、gauges、普通数据 flags、其它类型 variables、机器协议和待适配项。
- `parseLegacyWorkshopUpdate(compiled,text,state,{streaming})`：解析两种逐行标记为原子候选及来源 span，绝对值覆盖，不按 delta 二次累加，不提交账本。
- `renderLegacyWorkshopPanels(compiled,committedState)`：纯占位模板或显式只读绑定生成静态隔离表面。空模板不造面板，脚本依赖的原面板明确记录需适配。
- `registerLegacyWorkshopPanels(compiled,state,registry)`：通过既有 registry 注册，挂载槽位由消费者依据 trace 的 placement/order 决定。
- `rollLegacyWorkshopDice({notation,seed,cursor})` / `evaluateLegacyWorkshopDice(compiled,id,options)`：确定性显式骰式、种子与恢复游标，结果仍为候选。

声明、更新和 trace 带 `source:'author-rule'`。补充检索不在此模块执行，也不能修改作者判定。

## 真实样本验收结果

| 对象 | 初始声明 | 一次模拟更新与面板内容 |
| --- | --- | --- |
| 云养 v418 / latest-v337 | 15 个变量逐项与原卡相同；1 个 0–100 truth_progress gauge，1 个 opening_done 普通 flag，六个事实数组为空 | v418 完整19行 `<yunyang_state>` 更新 heroine_id=C01、opening_done=true、truth_progress=4 等同名字段；stamina/affinity/location/日期等留在块快照，不写进长期档案；HTML 原为空，返回0个表面 |
| 姜禾 v2 | 17 个变量逐项与原卡相同；10 条 0–100 整数刻度，day 为从1起、无上限类型变量 | `<<<JH_STATE` 模拟更新 day=101、rank=12、trust=17、mood=好奇、slot=早上；13项直接映射，act1–4 保持原空值，delta/flags 留在块元信息；显式13字段只读表面逐项显示候选提交后的相同值 |
| 声明式小夹具 | 纯占位 HTML/CSS、数值/字符串/boolean | 变量 HTML 转义；生成 sandbox document 的 CSP 保持 connect/frame 禁止，不输出作者脚本或动作 |
| 显式骰式小夹具 | 4d6+2、8d6、d1-3、卡中2d20-1 | 同 seed/cursor 同结果，拆分投掷后恢复游标与连续8次投掷相同；真实两类样本没有骰子，不宣称真实骰子已验收 |

姜禾原 UI 是脚本驱动的混合模板，当前使用明确的只读字段声明表面，而非宣称保真复刻雷达、名分图形、折叠或推荐动作按钮。云养原手机的正则脚本载荷未执行。两者仍是后续卡脚本适配的实际依赖。

## 验证

新增 `tests/compatibility/legacy-workshop-card.test.mjs` 13/13 通过：真实初值、schema 两形态、镜像、day无上限、普通flag、模拟更新、长期/现场分离、静态面板、HTML转义与既有CSP、缺省/错误/readonly/数组、逐字流式、骰子复放、原样本只读与浏览器打包。

相关最小回归命令：

```text
node --test tests/compatibility/legacy-workshop-card.test.mjs tests/compatibility/clean-room-card-mapper.test.mjs tests/compatibility/play-display-regex.test.mjs tests/compatibility/st-shell-compat.test.mjs
```

结果 59/59 通过。随后补充状态编码/日期/时间和额外类型数组的实际错误路径，仅重跑新增13项，全部通过；未改上述三个既有模块。

首轮局部测试发现两项真实缺陷并修复：模拟字段错写为 affection，而原样本实际是 affinity；平铺数值 schema 的整数约束在 `_update_rules` 中，现从该声明供给，防止信任值17.5被当作合法。原先失败未当成通过。

没有模型、截图、外部平台源码读取或原卡写入。测试只读原卡 JSON，不将整份卡放入仓库。生产入口没有文件/网络/动态执行依赖，esbuild 浏览器打包通过。源码及文档平台名扫描无命中。

## 顺带完成的世界书要求

- `worldbook/index.mjs` 的作者条目、注入消息、trace 新增 `source:'author-rule'`，原命中和位置算法未改。四项相关真实书/深度回归通过；本次没有执行旧ST源码oracle。
- `worldbook/FRAMEWORK-AND-CONFLICTS.md` 给分层框架与5条渐进冲突记录，不作保留/废弃最终裁决。
- `worldbook/prefix-comparison.mjs` 提供可复放离线量化：同一730条卡、两轮同输入，原 before/after 的共同开头40,312字节，分层候选48,116字节，静态核心48,115字节；核心前缀稳定性83.7826%对100%。派生depth=4案例也保持100%，说明depth只插chat时不必然破坏系统核心。未实测模型cacheReadTokens/TTFT，比例不叫缓存命中率。

## 消费者下一步

协调者组织独立复审；卡适配消费者将候选交给实际落账层，在确认提交后渲染，并将生成表面送入现有隔离registry。不把普通 flags 当权限，不把静态字段面板作为原脚本手机兼容签收。

真实安装、实际表面挂载/视觉效果、持续玩家流程、脚本雷达/按钮、自然正文状态推断、长期事实真实性与追加规则、原生兜底路由均未由本供件实现或验收；它们不在“声明静态首批”通过范围中。
