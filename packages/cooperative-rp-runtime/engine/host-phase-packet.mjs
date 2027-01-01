// 阶段基础报文：原连续组装及浅对象身份保持；不重新选择阶段。
import { REQUEST_CHECKPOINT_RULE, isTimedReplyCheckpoint, timedReplyDecisionInstructions } from '../host-phase-context.mjs';
import { RULING_DELIVERY_PLAN_RULE } from '../delivery-command.mjs';
import { hostIndexedPacket, hostOpeningMaterials, hostOpeningWorkView, hostNarrativeReviewMaterials, hostCurrentDecisionMaterials, hostSourcedWorkView } from '../host-material-view.mjs';
import { PROPOSAL_PLANNING_RULE } from '../host-proposal-phase.mjs';
import { ADOPTION_REVIEW_RULE, TIME_FRONTIER_RULE, TIMED_DELIVERY_FIELD_REPAIR, TIMED_SUPERSEDE_FIELD_REPAIR } from '../host-adoption-phase.mjs';
import { NARRATIVE_REVIEW_RULE, closedNarrativeReviewWorkView } from '../host-narrative-review.mjs';
import { observationTaskRule } from '../observe-now.mjs';

export function buildHostPhasePacket({
  indexPacket, hostPayload, opening, requireGroundedSpeech, requestId, repairOpeningDependency, openingInstructions, repairOpeningTaskFields, repairOpeningSpeechDeclaration, repairOpeningClosure, repairOpeningObservation, repairOpeningPlayerActor, repairOpeningActorProposal, groundPlayerActions, work, rule, closedNarrativeRepair, hostVisibleMaterials, narrativeSourceSet, strictSpeech, trace, repairFrontierAdopt, reviewShapeTarget, repairTimedDelivery, repairTimedSupersede, mixedAdoption, hostRule, pendingReplies, currentWork, repairProposalReaction, repairProposalScope, rejectedTasks, singleProposal, hostBackgroundCatalog, checkpoint, immediateObservationAdoption, speechDeliveryFrontier, tasks, applied, published
}) {
const packet=indexPacket?hostIndexedPacket(hostPayload):hostPayload;
      let reviewQueryCharacters;
      if (!hostPayload.repair && packet.narrativeReview?.revisionHistory) {
        const supersededDrafts = new Set(packet.narrativeReview.revisionHistory.map(row => row.draftTaskId));
        packet.tasks = packet.tasks.map(row => {
          if (!supersededDrafts.has(row.id) || row.status !== 'superseded') return row;
          const { result, revisionChecks, ...draft } = row;
          return draft;
        });
      }
      if (opening) {
        const accessPolicy = 'access.knownBy列实际知情者，access.readerVisible标叙事可读；public不等于人物已阅。activityWindow区分作业区间与time入账。';
        if (requireGroundedSpeech) {
          packet.materials = hostOpeningMaterials(packet.materials,requestId);
          packet.work = hostOpeningWorkView(packet.work,packet.materials);
          if (repairOpeningDependency) packet.instructions=openingInstructions+'\n修订只处理该首批计划。repair.details.missingProposals列不存在的裁决→提案引用。重交完整首批；未知的本人行动先排本人act，不为未来提案写裁决。如需收到玩家话语才决定，先照玩家原意裁实际送达，不预建未收到问题的答复。';
          if (repairOpeningTaskFields) packet.instructions=openingInstructions+'\n修订只处理首批任务字段。repair.details.field是不能复制的字段，allowedFields列出该任务只允许的字段；不同kind不要混用字段。保完整原话和真实因果，重交首批合法计划，不重复规划或把错形当欠一个字段。';
          if (repairOpeningSpeechDeclaration) packet.instructions=openingInstructions+'\nrepair.details.taskId 的 replyAfterDelivery 未通过首步单一发言声明核验。只在满足原规则时保此字段；原话含动作则保其实际裁决和逐字发言，由结果证实送达后再安排本人，不把动作改报为 speech。重交完整首批。';
          if (repairOpeningClosure) packet.instructions=openingInstructions+'\nrepair.details 列出同批闭合正文和未执行任务，均未启动。原话确有新工作时先排实际工作，待结果发表、确可交回时再排闭合正文。重交完整首批。';
          if (repairOpeningObservation) packet.instructions=openingInstructions+'\nrepair.details.taskId 把当前观察和实际动作范围写进同一任务了。若必须先取当前位置读数，只用observe_now，无playerScope，后续仍核原话；若直接裁已授权的等待，则保逐字wait范围，不填phase。不要扔掉玩家的等待授权。重交完整首批。';
          if (repairOpeningPlayerActor) packet.instructions=openingInstructions+'\n只修 repair.details.taskId 的玩家角色字段。若任务确含本轮逐字授权的玩家行动或等待，在 actingEntityIds 列 repair.details.playerId，保实际参与NPC、原话限制、逐字等待止点及原送达和本人提案依赖；纯NPC工作不列玩家，也不声明玩家行动范围。重交完整首批，不能扩大授权。';
          if (repairOpeningActorProposal) packet.instructions=openingInstructions+'\nrepair.details.actorId 尚无本轮本人提案；被拒首批未执行。旧台词和过去同意只说明条件，不是当前尝试。先裁玩家能独自做的接触、送话或观察；本人需收到新实际结果才决定的，待送达后再派本人。确能独立开始的工作可排本人act，未知提案不先排共同裁决。保原话中尚未满足的条件，不替人物答应或替玩家提前动作；重交完整合法首批。';
          delete packet.materialIndex;
          packet.materialReadPolicy = '从materials引用作品事实、开场记录、最近一轮及本轮原文和实体近况。开场记录按当时使用。首批需其他旧依据时沿query按准确sourceIds或作品entityIds补查。缺资料不等于事情没发生。' + accessPolicy;
        } else packet.materialReadPolicy = 'materials给当前全文，materialIndex以ID索引旧记录，原文用query.sourceIds查。' + accessPolicy;
      }
      if (groundPlayerActions && requireGroundedSpeech && !opening && repairOpeningClosure) {
        packet.instructions=(packet.instructions??'')+'\n只修被拒的本步增量计划；已有任务、其原playerScope及已核候选保持，不重新放入tasks、不重裁或把被拒发表当已发生。原话尚有等待终点或本人工作时，先排必要工作并核实际结果，待可交回时再选closeTurn；不要同批新增本人工作和闭合正文。publish只引用已有合法候选；任务ID用nextTaskId。registeredDeliveryTaskIds才是当前已登记交付目标；rejectedNewTaskIds是未登记被拒任务，省略而不可supersede。';
      }
      if (groundPlayerActions && requireGroundedSpeech && repairOpeningObservation) {
        packet.instructions=(packet.instructions??'')+'\n当前观察保原字段：'+observationTaskRule(work.play.playerEntityId)+' 只移除冲突playerScope，不把includePlayerAction改false、不增加NPC提案。原话另有动作或等待时保其完整授权，观察后再按实际前置续接。';
      }
      if (requireGroundedSpeech && rule===NARRATIVE_REVIEW_RULE) {
        packet.materials=closedNarrativeRepair?
          hostNarrativeReviewMaterials(hostVisibleMaterials.filter(row=>narrativeSourceSet.has(row.id)),packet,requestId,narrativeSourceSet,packet.repair.rejectedOutput):
          hostNarrativeReviewMaterials(hostVisibleMaterials,packet,requestId,narrativeSourceSet);
        delete packet.materialIndex;
        packet.instructions='验读唯一正文。对照引文、可见性、知情者和实际发生时点。activityWindow若有，是实际作业区间；time是入账时点，不用入账冒发生，不猜区间内具体时刻。只有本轮实际新发表的台词才能写成刚说，旧台词按原时点归属。';
        packet.materialReadPolicy='materials默认只列当前验读工作集与引用全文；缺依据沿原query按准确sourceIds或作品entityIds查原文。不从省略推不存在，access.readerVisible与access.knownBy仍分别表示叙事可读及知情者。';
        if(closedNarrativeRepair)packet.instructions+=' 被拒计划全未生效。按 repair 改正原替换计划中的字段或依据；priorQuote 必须逐字在当前旧稿，修订引用只用叙事可读来源。未在默认包内的来源先核读权，不得用私下发言支持玩家所见。替换稿交回后仍须独立验读。';
        const dialogueReview=strictSpeech&&closedNarrativeReviewWorkView(packet,{tasks,applied,publications:trace.publications,
          playerId:work.play.playerEntityId});
        if(dialogueReview){
          if(!Object.hasOwn(dialogueReview,'current'))reviewQueryCharacters=packet.work.characters;
          Object.assign(packet,dialogueReview);
        }
      }
      if(repairFrontierAdopt||reviewShapeTarget){
        // Keep the rejected command and the original dependency frontier; never normalize it into a write.
        packet.materials=hostCurrentDecisionMaterials(hostVisibleMaterials,packet,requestId);
        delete packet.materialIndex;
        packet.materialReadPolicy='默认给原话、当前工作、已有引用与本轮实际发表；缺必要旧原文沿原query按准确来源或实体ID查，不从省略推不存在。';
        if(repairFrontierAdopt)packet.instructions=RULING_DELIVERY_PLAN_RULE+'\n被拒plan全未生效：没有adopt字段；裁决项用publish的taskId/effectIndex，本人台词用publish的taskId。按现有因果检查重交本步合法plan，不把被拒后果当已送达，不照抄未核的依赖、耗时或待做动作。';
        if(reviewShapeTarget)packet.instructions=`只重交 ${reviewShapeTarget} 的正文替换plan：保同一revisionOf和supersede目标，关闭正文用closeTurn:true，不接受旧稿、不发表或重裁。requestReview若提交，用核对项数组[{"requestQuote":"完整原话的逐字片段","status":"handled","evidence":[{"sourceId":"repair.details.allowedSourceIds中的实际来源ID","quote":"该来源逐字原文"}]}]；按实际覆盖原请求，不复制只读{version,items}。未采用候选不算新事实；替换后照常独立验读。`;
      }
      if (rule===TIME_FRONTIER_RULE) {
        packet.materials=hostCurrentDecisionMaterials(hostVisibleMaterials,packet,requestId);
        delete packet.materialIndex;
        packet.instructions='核原话是否还授权时间推进；未采用的时间候选不算窗口。';
        if (repairTimedDelivery) packet.instructions+='\n'+TIMED_DELIVERY_FIELD_REPAIR;
        if (repairTimedSupersede) packet.instructions+='\n'+TIMED_SUPERSEDE_FIELD_REPAIR;
        packet.materialReadPolicy='仅默认带本轮、前轮、实体近况和任务所引全文；旧来源沿原query按ID或实体补查。activityWindow是作业区间，time是入账时间。';
      }
      if (strictSpeech && mixedAdoption && rule===ADOPTION_REVIEW_RULE) {
        packet.materials=hostCurrentDecisionMaterials(hostVisibleMaterials,packet,requestId);
        delete packet.materialIndex;
        packet.materialReadPolicy='默认带本轮、前轮、实体近况与明确引用；关键资源或实际接触所需的旧原文，沿原query用当前version按准确sourceIds或entityIds补查。不从省略推断没有，也不把尚未发表的台词当证据。';
      }
      const timedReplyCheckpoint=groundPlayerActions&&requireGroundedSpeech&&rule===hostRule&&!hostPayload.repair&&
        !pendingReplies.length&&isTimedReplyCheckpoint(hostPayload,{tasks,applied,published,playerId:work.play.playerEntityId});
      if (groundPlayerActions&&requireGroundedSpeech&&
          (timedReplyCheckpoint||rule===PROPOSAL_PLANNING_RULE&&currentWork.actorProposalTaskIds.length===1)) {
        const basis=repairProposalReaction||repairProposalScope?{...packet,tasks:[...packet.tasks,...rejectedTasks]}:packet;
        packet.materials=hostCurrentDecisionMaterials(hostVisibleMaterials,basis,requestId);
        delete packet.materialIndex;
        if(repairProposalReaction)packet.instructions='只修本阶段：被拒计划未发表、未执行。保原提案及玩家原时序；待新观察实际发表后，再判断是否需要本人接续。';
        if(repairProposalScope)packet.instructions='被拒计划全未生效。不要把 repair.details.taskId 从台词截出的行动或等待当成授权。照完整 input 核引号外真正的动作；有则按其原话继续裁，若只需答话则按本人原提案 deliver，不执行其未获采用的尝试。';
        packet.materialReadPolicy='默认提供单提案决策工作集：本轮、前轮、实体近况、真实接触与任务已引原文；旧材料沿原query按准确ID或实体补查。不从默认省略推断旧事实不存在。';
        if (singleProposal && (!hostPayload.repair||repairProposalScope) && !hostBackgroundCatalog)
          packet.work=hostSourcedWorkView(packet).work;
      }
      if (timedReplyCheckpoint&&!packet.directSpeechContactBlocks?.length) {
        packet.instructions=timedReplyDecisionInstructions(checkpoint.unpublishedSpeechTaskIds[0])+'\n'+REQUEST_CHECKPOINT_RULE;
      }
      if (!hostPayload.repair&&immediateObservationAdoption) {
        packet.materials=hostCurrentDecisionMaterials(hostVisibleMaterials,packet,requestId);
        delete packet.materialIndex;
        packet.materialReadPolicy='默认带当前单项观察的原话、候选、现况、本轮及前轮和已有引用。候选不是事实；缺旧依据仍用原 query 按准确来源ID或实体补取。';
      }
      if (!hostPayload.repair && speechDeliveryFrontier) {
        packet.materials=hostCurrentDecisionMaterials(hostVisibleMaterials,packet,requestId);
        delete packet.materialIndex;
        packet.instructions='核发言候选的真实听众和原话；先发表合法候选，再由实际听众独立回应。后续原授权仍保留。';
        packet.materialReadPolicy='默认提供本轮原话、裁决和接触材料；需要更旧依据沿原query按准确ID或实体补查。不从省略推不存在。';
      }
      return { packet, reviewQueryCharacters, timedReplyCheckpoint };
}
