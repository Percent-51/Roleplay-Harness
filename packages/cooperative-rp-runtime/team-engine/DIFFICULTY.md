# 下一轮切换裁决尺度

`engine.setDifficultyMode('relaxed')` 切换当前会话；`engine.getDifficultyMode()` 读取有效档位。三档为 `hardcore`（铁面硬核）、`relaxed`（平衡故事）、`protagonist`（主角光环）。普通作品新局推荐 `relaxed`，作品可用 `manifest.defaultDifficultyMode` 指定推荐。建档时保存一次，缺少推荐记录的旧档仍用 `hardcore`。Store 和 engine 均接受第二参数 `{ scope: 'session', branchId }`，或 `{ scope: 'global' }`；这里的全局指同一 SQLite 存档内所有会话，不跨其他数据目录。

`play({ difficultyMode })` 仅覆盖本轮，不改变持久设置。优先级：本轮参数、会话设置、桌面显式全局设置、engine 初始化参数、预设 `difficultyMode`、Store 全局设置、建档推荐。桌面未设置时把选择留给引擎，可查[引擎如何选择本轮档位](engine.mjs)。一轮开始后锁定档位，后台场记与定向对齐沿用该轮尺度。

静态 System 的难度规则只有一句：`本轮裁决尺度严格以动态区块中的【当前难度尺度】为准。` 物理结构、已成立事实、视角隔离、作者硬规则和 JSON 协议仍是固定契约；裁决手感、资源苛刻程度与机会倾向仅在缓存边界后的最后一条动态消息中提供当前一档。旧 `gmTone` 保留导入格式，其探索侧重点转移到动态区，仅在 `hardcore` 中生效，避免覆盖新档位。静态世界库不随档位重建。

旧《水世界》原件在反特权规则中包含“主角光环”，请求投影将该处措辞等义显示为“身份特权”，并将静态目录的“防媚主”“反神化”标签显示为“人物自主”“能力边界”；原件、角色底本、字段、交易条件不变。难度可以改变尚未裁决的机会与态度，不能翻案已落账的结果、白送未存在的物品或泄漏秘密。

## 接入一次性命运干涉

可选 `lw-trainer-plugin` 默认关闭。宿主把 `trainer.consumeFateDirectives(scope)` 返回的记录传给 `play({ trainerDirectives })`，不存入静态 System 或历史消息；仅主持和判官接收指令原文，演员和主笔接收本轮已裁决的可见后果，避免泄漏后台指令与秘密。干涉视为机会安排，仍须通过硬账和视角合同。

本轮有指令时结果、trace 与持久 State 标记 `trainerAssisted: true`。数值修改经 Store 的 `applyTrainerLedgerPatch` / `restoreTrainerLedger` 接入已有 `applyLedgerChanges`；修改与撤销都保留辅助标记。成就系统须读取插件审计及 State，而非按当前插件开关判断是否辅助过。

改账或撤销会推进前景 revision；如果此时有旧回合正在生成，其提交会明确报 `REVISION_CONFLICT`，不能用旧账覆盖修改。宿主应在回合空闲时操作控制台。

验收以 `measureCachePrefixStability` 检查真实组装请求，连续 `hardcore → relaxed → protagonist → hardcore` 的静态比率为 1，包含完整追加历史。请求结构测试使用 Mock 模型；叙事质量与模型实际服从程度需另作真实模型验证。
