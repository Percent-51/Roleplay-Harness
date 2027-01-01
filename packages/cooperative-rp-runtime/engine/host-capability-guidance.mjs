// 固定受信能力按原表达式顺序组装；不选阶段、不修改 packet、不请求模型。
import {
  placementEvidencePrefix, observationAdoptionGuidance, retailInspectionGuidance,
  worldAndDangerGuidance, resourceAndRouteGuidance,
} from './host-environment-guidance.mjs';
import {
  lookupDecisionPrefix, actorAndReportGuidance, lookupAndContinuationGuidance,
} from './host-interaction-guidance.mjs';
import { narrativeCapabilityGuidance } from './host-narrative-guidance.mjs';

export function hostCapabilityGuidance(context) {
  // 使用有序 + 保原换行、activeRule 转字符串时点和后续字段读取短路。
  return placementEvidencePrefix(context) + lookupDecisionPrefix(context) + context.activeRule +
    observationAdoptionGuidance(context) + retailInspectionGuidance(context) +
    worldAndDangerGuidance(context) + resourceAndRouteGuidance(context) +
    actorAndReportGuidance(context) + lookupAndContinuationGuidance(context) +
    narrativeCapabilityGuidance(context);
}
