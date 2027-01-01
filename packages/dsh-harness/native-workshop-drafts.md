# 从空白原生稿到采纳

双端「＋新建」调用 `workshopSkills.createDraft({runtimeId,title})`，保存返回的 `{scope,card,revision:0,draftOnly:true}`。`scope` 只含 `runtimeId,workId`。按引擎调用 `listDrafts({runtimeId})` 获取 `{drafts:[{scope,title,revision,draftOnly:true}]}`。选中后 `readCard({scope})`，手编保留完整原生对象，`saveCard({scope,card,expectedRevision})`，成功重新读稿，冲突先核对新版本。

| runtimeId | 标题 / 描述 | 开场 |
|---|---|---|
| `sillytavern` | `data.name / data.description` | `data.first_mes` |
| `agent-tavern` | `title / premise` | `openings[]` |
| `cooperative-rp-runtime` | `world.title / world.premise` | `openings[]`，关联地点与角色 |

`grill → answerGrill → planGoal → goal → goalStatus` 全程复用 scope。执行和合入分别批准。完成未合入时 `play({scope,goalId,prompts,modelSelection})` 对该目标的最终检查点做隔离 `model-probe`，回传 `goalId,checkpoint`，不把试稿问题当成当前稿问题。`applyGoal({scope,goalId})` 只合入草稿。省略 `goalId` 时仍试玩当前稿，按回执 `mode` 区分引擎与探针。正式发布是另一次显式操作，不能把 `draftOnly` 当成上架回执。旧 `projectId` 从原项目列表兼容打开，不拼装成原生 scope，不作为新建前置步骤。

确认另建后，ST / AT 用 `/api/rph-0.2/workshop` 的 `adoptCard({source:{kind:'working-copy',...scope},expectedRevision,mode:'create',targetRuntimeId:scope.runtimeId})`。LW 空白原生稿用 `workshopSkills.adoptLwDraft({scope,expectedRevision,confirmed:true})`，仅接受当前版本，复用作品入库端口为副本分配独立 `manifest.id`，返回 `{saved,workId,runtimeId,sourceRevision,…}`；以返回的 workId 打开正式作品。未确认返回 `AGENT_APPROVAL_REQUIRED`，版本过期返回 `WORKSHOP_COPY_STALE`。
