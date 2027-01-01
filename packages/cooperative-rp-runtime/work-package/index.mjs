// Living-World 通用作品箱子（lw-work/v1）统一出口：
// 一套全引擎通用的 JSON/目录作品加载器 + 引擎托管硬账/声明式动作 + ST/AT 兼容只读屏幕投影 + 0 成本静态体检器。

export {
  LW_WORK_FORMAT,
  VALID_LEDGER_TYPES,
  VALID_LEDGER_DISPLAYS,
  VALID_LEDGER_MODES,
  VALID_AI_ANALYZERS,
  VALID_LEDGER_VISIBILITIES,
  VALID_REBIRTH_MODES,
  VALID_ACTION_VISIBILITIES,
  loadLwWorkPackage,
  compileLwWork,
} from './schema.mjs';

export {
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
  resolveLwFramePath,
  renderLwPanelTemplate,
  buildDefaultLwPanelTemplate,
} from './ledger-and-ui.mjs';

export {
  lintLwWork,
} from './linter.mjs';

export { scaffoldWorkshopProject, openWorkshopProject, exportWorkshopProject } from './workshop-project.mjs';
export { validateAnchorPackage, bindInstalledAnchors, exportDossierAnchors } from './installed-anchors.mjs';

export {
  BUILTIN_LW_STANDARD_PACKAGES,
  listBuiltinLwStandardPackages,
  buildLwTemplateSrcdoc,
  createDesktopTeamBackendAdapter,
  createLwPackageHostAdapter,
} from './desktop-host-adapter.mjs';

export {
  TOOL_SPECS,
  toOpenAiTools,
  toOpenAiMessages,
  fromOpenAiToolCalls,
} from '../team-engine/tool-protocol.mjs';
