// 预检兼容入口：原具名exports保持，职责函数沿engine/guards分组。

export { validatePlanShape } from './engine/guards/shape-validation.mjs';

export { taskDependencies } from './engine/guards/task-graph-reference.mjs';

export { validateProposal } from './engine/guards/shape-validation.mjs';

export { validateRuling } from './engine/guards/shape-validation.mjs';

export { validateCoordination } from './engine/guards/shape-validation.mjs';

export { validateSameLocationSpeechState } from './engine/guards/temporal-projection.mjs';

export { preflightDangerScopeGaps } from './engine/guards/temporal-projection.mjs';

export { preflightTaskGraph } from './engine/guards/task-graph-reference.mjs';

export { preflightPublicationDependencies } from './engine/guards/publication-adoption.mjs';

export { preflightFinishMutation } from './engine/guards/narrative-revision.mjs';

export { preflightSupersede } from './engine/guards/task-graph-reference.mjs';

export { preflightReviews } from './engine/guards/publication-adoption.mjs';

export { preflightPublicationReferences } from './engine/guards/publication-adoption.mjs';

export { preflightRulingSpeechReservations } from './engine/guards/publication-adoption.mjs';

export { preflightNarrativeReferences } from './engine/guards/narrative-revision.mjs';

export { preflightUnknownReferences } from './engine/guards/task-graph-reference.mjs';

export { preflightAdoptionReviews } from './engine/guards/publication-adoption.mjs';

export { projectRulingClock } from './engine/guards/temporal-projection.mjs';

export { offsiteRouteCrossing } from './engine/guards/temporal-projection.mjs';

export { preflightPublicationTime } from './engine/guards/temporal-projection.mjs';

export { preflightNarrativeRevisions } from './engine/guards/narrative-revision.mjs';
