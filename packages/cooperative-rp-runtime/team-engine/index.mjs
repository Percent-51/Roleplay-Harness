// Living-World v3 五人并行陪玩团队引擎（主持 · 判官 · 演员 · 主笔 · 场记）统一出口。

export { materializeAnchor, restoreAnchor } from './multi-anchor.mjs';

export {
  TEAM_ROLES,
  ROLE_SYSTEM_PROMPTS,
  ROLE_PLAY_CONTRACTS,
  PLAY_SKILLS,
  listSkillsForRole,
  loadSkillForRole,
  buildStaticSystemPrompt,
  getStaticInjectedIdsForRole,
} from './skills.mjs';

export {
  selectSteppedWindowTurns,
  createTeamStore,
} from './store.mjs';

export {
  createLivingWorldTeamEngine,
  computeReachableLocations,
} from './engine.mjs';

export {
  TOOL_SPECS,
  toOpenAiTools,
  toOpenAiMessages,
  fromOpenAiToolCalls,
} from './tool-protocol.mjs';

export {
  LW_PRESET_FORMAT,
  VALID_PRESET_ROLES,
  VALID_GM_TONES,
  LW_DIFFICULTY_MODES,
  LW_DIFFICULTY_ANCHOR,
  normalizeDifficultyMode,
  buildDifficultyDynamicTail,
  DEFAULT_LW_TUNING,
  BUILTIN_LW_PRESETS,
  normalizeLwPreset,
  buildPresetStaticAddon,
  resolvePresetAutoSkills,
  detectNarrativeRepetitionHint,
  hasRepeatedStreamTail,
  findRepeatedStreamTailCut,
  foldConsumedToolMessages,
} from './presets.mjs';

export {
  LW_WORK_FORMAT,
  VALID_LEDGER_TYPES,
  VALID_LEDGER_MODES,
  VALID_AI_ANALYZERS,
  VALID_LEDGER_VISIBILITIES,
  VALID_REBIRTH_MODES,
  VALID_ACTION_VISIBILITIES,
  loadLwWorkPackage,
  compileLwWork,
  createInitialLedgerState,
  createInitialUiState,
  applyLedgerRebirth,
  applyUiStateRebirth,
  applyLedgerChanges,
  listAiStateDescriptors,
  applyAiStateUpdates,
  evaluateWorkAction,
  listWorkActionStates,
  projectWorkUiFrame,
  lintLwWork,
  BUILTIN_LW_STANDARD_PACKAGES,
  listBuiltinLwStandardPackages,
  buildLwTemplateSrcdoc,
  createDesktopTeamBackendAdapter,
  createLwPackageHostAdapter,
} from '../work-package/index.mjs';
