# 最小集起步证明

**只写最小集八组也能跑：一个场景、两个人、三件待办事，在原 runtime 中完成开局、一回合 Mock 正文和一次本人目标变化。**

## 作者骨架逐组勾选

[work.json](work.json) 只有下表声明；测试逐层核对全部对象键，额外作者字段为 **0**。

| 检查 | 八组声明 | 本骨架怎么填 |
|---|---|---|
| ☑ | `formatVersion/id/version/title` | `1 / minimal-start / 0.1.0 / 值班室的三件事`。 |
| ☑ | `play.premise/playerEntityId` | 玩家提出交接顺序，由许宁决定是否接受。 |
| ☑ | `entities[].id/name/kind` | 玩家、许宁、值班室：两个人，一个地点。 |
| ☑ | `characters[].id/profile/goals/initialState` | 许宁的做法、三件待办顺序，以及 `locationId/condition`。 |
| ☑ | `facts` | `[]`；不需要预设知情事实。 |
| ☑ | `principles` | 本人决定才能采用；谈妥顺序不等于工作完成。 |
| ☑ | `initial.time/locationId/present/summary` | 时间 `0`、值班室、许宁在场、可接话的开局。 |
| ☑ | `narrative.style/viewpoint` | 具体短对白；`viewpoint: player`。 |

作者未填 `schedule`、`visibleEntityIds`、`knownFactIds` 或任何其他可选组。校验器在副本里补入的 `schedule: []`、`initial.visibleEntityIds: []`、`characters[0].knownFactIds: []` 是空默认值，不是额外玩法。

## 一回合回放：先做什么真的变了

**开场（版本 1，0 轮，0 次 Mock 调用）：**

> 值班室里只剩你和许宁。交接前还有三件事：整理桌面、核对登记、确认钥匙。许宁原本想先整理桌面，见你进来，问：『你想先从哪件开始？』

**玩家：**“我们先核对登记，另外两件暂缓，可以吗？”（本人收到 `r1:material:1`）

**提交后的正文：**

> 值班室还没开始交接。许宁回答你：『可以，先核对登记。桌面稍后整理，钥匙随后确认；现在只是改了顺序，还没做完。』三件待办仍未完成，只是下一步先做什么有了变化。

许宁原话发表为 `r1:material:3`，正文引用这一来源；本人 `stance` 为 `accept`。提交后的 **`actors.xu-ning.goals`** 从 `[先整理桌面, 再核对登记, 最后确认钥匙]` 变为 `[先核对登记, 稍后整理桌面, 随后确认钥匙]`，保存版本 **1 → 2**，轮数 **0 → 1**。地点、时间与“准备交接，三件待办均未完成”的状态保持不变；没有把计划写成完成。

**验证：**2026-11-29，运行 `node --test packages/cooperative-rp-runtime/works/minimal-start/tests/minimal.test.mjs`，**1 项测试通过；5 次确定性 Mock 调用，0 真模型调用**。原模板与引擎未改；骨架没有新增必需声明。

完整回放与同次骨架：`<RPH_STORAGE_ROOT>/test-runs/living-world-minimal-start-20261129/REPLAY.json`、`work.json`；可重放测试：[minimal.test.mjs](tests/minimal.test.mjs)。

**新手先写最小集，再按题材加可选：这份骨架可直接作为第一轮的起点。**
