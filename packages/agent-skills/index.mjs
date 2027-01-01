export { diagnoseAndProposeRepair, submitRepairProposal } from './log-diagnose-and-repair.mjs';
export { sliceNovelText, extractNovelDraft, createOutlineProgress, NOVEL_EXTRACTION_DEFAULTS } from './outline-and-novel-extractor.mjs';
export { createBuiltinHelpSearch } from './builtin-help-search.mjs';

export const AGENT_SKILL_IDS = Object.freeze(['log-diagnose-and-repair', 'outline-and-novel-extractor', 'builtin-help-search']);
