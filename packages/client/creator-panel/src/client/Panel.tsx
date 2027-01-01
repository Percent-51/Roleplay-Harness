import { TemplateEditorWorkspace } from '../../../../creator-template-editor/TemplateEditorWorkspace';
import { IframeHostSection } from './IframeHostSection';
import { WorkCarrierJourneySection } from './WorkCarrierJourneySection';
import type { CarrierJourneyHooks } from './WorkCarrierJourneySection';
// R2：守卫判定与 canonical controller 共用同一纯函数（unknown 是否已由既有 readTurn 读取确认）。
import { isUnknownActionReadConfirmed } from './controller.mjs';
/**
 * 作品面板的两个组件：侧栏图标行（list 条目）与主面板体（keyed 'main' 条目）。
 *
 * 只用语义化 HTML + React，不 import 任何 DSH Client 包、不写 DOM、不加全局样式，
 * 以免把未验证的内部组件当成公开 API。样式由 DSH 主题 token 承担，本文件不引入 CSS。
 *
 * P13：外部 store 订阅改用 React 的 useSyncExternalStore（提交前订阅、稳定快照）；
 * 侧栏图标为本文件自带的内联 SVG；文本调用一律带参数，缺宿主 t 时用同键默认词。
 *
 * P14：数据形状迁移到共同合同的 ProjectRow
 * （`projectId,title,authorRevision,authorConfirmation,versions`）。旧的“确认版本”
 * 推导彻底移除：作者修订版本（checkpoint.version）、真实版本 ID/状态、作者确认能力态分别展示；
 * 零版本只表示“暂无运行版本”，不推断作者是否确认。
 *
 * P15（工作室体验包）：失联或读取失败时保留的旧内容必须显式标为“上次读取”，
 * 不能冒当前成功；错误态提供重试；选中行用 aria-current 反馈；连接态单独标注。
 */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';

/** 宿主注入的两个只读函数；两者都存在才算已连接。 */
export interface CreatorPanelHostHooks {
  listProjects?: () => Promise<unknown[]>;
  readProject?: (input: { projectId: string }) => Promise<unknown>;
}

/** 版本状态严格沿 `client-v3/local-ports.mjs` 的 VERSION_STATUSES。 */
export type CreatorPanelVersionStatus = 'pending' | 'unapproved' | 'runnable' | 'unsupported';

export interface CreatorPanelVersion {
  versionId: string;
  status: CreatorPanelVersionStatus;
}

/** 作者确认来源尚未接入时的固定能力态；不据此判断作者是否确认。 */
export interface CreatorPanelConfirmation {
  status: 'unavailable';
  reason: 'NOT_EXPOSED_BY_PROJECT_PORT';
}

/**
 * 能力详情（C 稳定合同 §8）：第三条独立读。
 * `declared.supported` 是**声明**，`verified` 是**已验证**，二者不得互相替代；
 * `unknown` 非空表示部分能力未知。缺资料只能显示“未知”，不能写成“无能力”。
 */
/**
 * 只读观察快照（`onPanelObservation` 的入参）：纯数据、可结构化克隆，
 * 由 `CreatorPanel` **在 React 提交时**用同一份 `useSyncExternalStore` 快照构造。
 * 不含方法/闭包；观察方不得回写 controller。
 */
export interface CreatorPanelObservation {
  /** 本次提交使用的快照序号（同一 controller 内单调递增）。 */
  sequence: number;
  /** 连接的只读投影，与 Panel 渲染用的是同一判定。 */
  connected: boolean;
  /** 失联/失败时保留旧内容，仅供“上次读取”呈现。 */
  stale: boolean;
  /** `state.status === 'loading'`。 */
  loading: boolean;
  /** `state.status === 'error'`。 */
  error: boolean;
  /** Panel 的 `data-status` 原值。 */
  status: 'disconnected' | 'loading' | 'ready' | 'empty' | 'error';
  /** 错误码（`state.code`）。 */
  code: string | null;
  /** 完整目录：按渲染顺序的 projectId 列表。 */
  catalogProjectIds: string[];
  /** 实际选择（`state.selected.projectId`），未选择为 null。 */
  selectedProjectId: string | null;
  /** 详情区身份；未读取或已被清空时为 null。 */
  detail: {
    projectId: string;
    authorRevision: number;
    authorConfirmationStatus: string;
  } | null;
  /** 交接状态的粗投影，便于观察方核对；未读取为 null。 */
  handoffStatus: string | null;
  /** 动作状态；从未提交为 null。 */
  actionStatus: string | null;
  /** 同回合正文状态；未读取为 null。 */
  turnStatus: string | null;
}
/** 兼容说明请求：只含当前渲染里已公开的事实，不含 checkpoint，也不代表已确认。 */
export interface CreatorPanelCompatibilityRequest {
  projectId: string;
  authorRevision: number;
  authorConfirmationStatus: string;
  /** 与面板渲染同一判定：能否请求。 */
  connected: boolean;
  loading: boolean;
  error: boolean;
  stale: boolean;
  code: string | null;
}
export interface CreatorPanelAvailability {
  contract: 'creator-panel-project-availability@1';
  projectId: string;
  title: string;
  authorRevision: number;
  declared: { supported: string[]; unsupported: string[] };
  verified: string[];
  unknown: string[];
  status: 'declared' | 'unknown';
  source: 'projectPort.inspect';
}

/**
 * 兼容说明（CL-INT-001）：来自宿主可信来源的**纯数据**。
 * `facts` 原义复用 `creator-resource-facts@1`（声明≠验证、未扫描≠不存在）；
 * `unsupported` 只含 `{capability, reason}`；位置细节留在宿主，用计数披露。
 */
export interface CreatorPanelCompatibility {
  contract: 'creator-panel-compatibility@1';
  projectId: string;
  authorRevision: number;
  sourceVersion: {
    checkpoint: { projectId: string; sequence: number; headSha256: string; version: number; candidateSha256: string };
    candidate: { bytes: number; sha256: string };
  };
  facts: {
    contract: 'creator-resource-facts@1';
    coverage: {
      selectedTemplates: number;
      htmlFragments: number;
      missingHtml: number;
      bytesChecked: false;
      externalChecked: false;
      regexScripts?: number;
      regexFragments?: number;
      regexMissing?: number;
    };
    totals: {
      references: number;
      occurrences: number;
      duplicateGroups: number;
      candidateAttributes: number;
      unresolved: number;
      byCategory: { reusable: number; adapt: number; unknown: number; unsupported: number };
      byStatus: Record<string, number>;
    };
    items: ReadonlyArray<{
      itemId: string;
      category: 'reusable' | 'adapt' | 'unknown' | 'unsupported';
      status: string;
      classification: string;
      kinds: ReadonlyArray<string>;
      occurrences: number;
      duplicate: boolean;
      asset: null | { bytes: number | null; hasHash: boolean; hasLicense: boolean; byteVerified: false };
      question: string | null;
    }>;
    flags: { approved: false; runnable: false; byteVerified: false; notCompleteDiscovery: true };
    limits: { network: false; bytes: false; external: false };
  };
  unsupported: ReadonlyArray<{ capability: string; reason: string }>;
  unsupportedPrivateLocations: number;
}

/** 兼容说明的请求/结果状态；`idle` 由 null 表达（从未请求）。 */
export interface CreatorPanelCompatibilityState {
  status: 'loading' | 'ok' | 'refused' | 'unavailable';
  projectId: string;
  authorRevision: number;
  code: string | null;
  result: CreatorPanelCompatibility | null;
}

/** 共同合同的五字段行；authorRevision 是作者修订版本（checkpoint.version），不是 versionId/sequence。 */
export interface CreatorPanelProjectRow {
  projectId: string;
  title: string;
  authorRevision: number;
  authorConfirmation: CreatorPanelConfirmation;
  versions: ReadonlyArray<CreatorPanelVersion>;
}

export interface CreatorPanelHandoffVersion {
  versionId: string;
  status: CreatorPanelVersionStatus;
  immutable: boolean;
  sourceSha256: string;
}

/**
 * 交接状态（C 合同 @6 §9，第五条公开读）。`status` 原样运输、绝不升级：
 * `version-runnable` 只表示“存在可运行版本记录”，不等于已批准/已存档/已验证。
 */
export interface CreatorPanelHandoff {
  contract: 'creator-panel-project-handoff@1';
  projectId: string;
  title: string;
  authorRevision: number;
  checkpoint: { projectId: string; sequence: number; headSha256: string; version: number; candidateSha256: string };
  confirmedCandidateSha256: string | null;
  /** @8 §9.1：当前 checkpoint 候选是否与最后确认候选一致；false 时状态为 stale。 */
  currentMatchesConfirmed?: boolean;
  runtimeVerified: false;
  storageVerified: false;
  versions: ReadonlyArray<CreatorPanelHandoffVersion>;
  status: 'unconfirmed' | 'invalid' | 'stale' | 'unapproved' | 'version-runnable';
  reason: string;
  versionId: string | null;
}
/**
 * 同回合文字提交状态（P 提议接口 `creator-panel-compose@1`，见 docs/studio-p-compose-v1.md）。
 * 宿主未提供时整体为 null，面板只显示禁用占位并说明原因；绝不另发请求。
 */
export interface CreatorPanelCompose {
  contract: 'creator-panel-compose@1';
  projectId: string;
  status: 'unsupported' | 'idle' | 'submitting' | 'failed';
  draft: string;
  result: string | null;
  code: null | 'creatorPanel.composeUnavailable' | 'creatorPanel.composeBusy' | 'creatorPanel.composeRejected';
}

/**
 * C 的兼容新增动作接缝（`state.action`，controller 内部 `submitText`）。
 * 只表示“提交到哪一步”，**不冒充同回合正文结果**；`maybeSubmitted=true` 时必须如实提示
 * 可能已提交，不能当成未发生。C 尚未封存该字段，P 按公开名对齐、待封存后复核。
 */
/**
 * C @10 的稳定动作接缝（`getState().action` + `controller.submitText`，seal `studio-c-panel-reads-ready@10`）。
 * **只表达提交状态，不含同回合正文**：`ok` 不等于“已保存/已生成/已进入下一回合”；
 * `unknown` 必须显示“结果未确定”，只提供人工重试（新 requestId），绝不自动重试。
 */
/** C @11：同回合正文的窄投影。`ok` 必带 text；`empty` 无 text；`absent`=权威证明没有该请求的完成回合；`unavailable` 是读取失败。 */
export interface CreatorPanelTurn {
  status: 'ok' | 'empty' | 'absent' | 'unavailable';
  /** C @18：本状态所属作品，与调用时传入的 projectId 一致。 */
  projectId: string;
  requestId: string;
  instanceId: string;
  turnId: string | null;
  text: string | null;
  /** @2：上游同回合 display.output 的唯一文本投影；@1/缺省为 null。 */
  display: { text: string } | null;
  code: string | null;
}

/**
 * R1：导入作品（carrier）的活跃游玩上下文。canonical controller 的 `state.play/action/turn`
 * 仍是屏上唯一 active play 状态；本上下文只描述「哪个作品/版本/实例」以及用于渲染若不存在时的身份。
 */
export interface CreatorPanelCarrierContext {
  projectId: string;
  versionId: string;
  instanceId: string | null;
}

/** C @12：开游玩实例的结果。`ok` 必带 instanceId。 */
export interface CreatorPanelPlay {
  status: 'ok' | 'rejected' | 'unavailable' | 'opening' | 'closing' | 'closed' | 'close-unconfirmed';
  /** C @18：本状态所属作品，与调用时传入的 projectId 一致。 */
  projectId: string;
  requestId: string;
  versionId: string;
  instanceId?: string;
  code: string | null;
}
/** 安全、身份绑定的 submit 失败诊断；code/at/commit 已由 host/remote 严格白名单校验。 */
export interface CreatorPanelSubmitDiagnostic {
  contract: 'creator-panel-submit-diagnostic@3';
  projectId: string;
  instanceId: string;
  requestId: string;
  stage: 'handoff' | 'assignment' | 'model' | 'runtime' | 'session' | 'instance' | 'boundary';
  code: string;
  /** v3 固定提交证明：'none'=确认零提交（可原样重试）；'unknown'=未确定（必须先读）。 */
  commit: 'none' | 'unknown';
  at?: string;
}

export interface CreatorPanelAction {
  status: 'busy' | 'ok' | 'unknown' | 'error' | 'rejected' | 'unavailable';
  /** C @18：本状态所属作品，与调用时传入的 projectId 一致。 */
  projectId: string;
  requestId: string | null;
  instanceId: string | null;
  version: number | null;
  replayed: boolean;
  maybeSubmitted: boolean;
  code: string | null;
  message: string | null;
  turnId?: string | null;

  /** 仅 unavailable 失败可带；无 diagnostic 时字段不存在，保持旧响应。 */
  diagnostic?: CreatorPanelSubmitDiagnostic | null;
}

/** CL-IMPORT-RPC-034：来源导入状态；null = 尚未导入。 */
export interface CreatorPanelImportState {
  status: 'busy' | 'ok' | 'unavailable' | 'rejected';
  sourceId: string | null;
  requestId: string | null;
  projectId: string | null;
  code: string | null;
  /** 导入成功但当前目录是否已包含该项目（false = 已导入、列表尚未包含）。 */
  listed: boolean;
}

/** 已绑定产品会话：只读、同 instance/package 的窄视图；display/variable 明确派生。 */
export interface CreatorPanelBoundStateField {
  path: string;
  type: string;
  value: unknown;
}

export interface CreatorPanelBoundState {
  contract: 'creator-panel-bound-state@1';
  status: 'ready' | 'unavailable';
  code: string | null;
  packageId: string | null;
  instanceId: string | null;
  requestId: string;
  turnId: string | null;
  version: number;
  sourceSha256: string | null;
  templateId: string | null;
  stateFingerprint: string | null;
  fieldCount: number;
  fields: ReadonlyArray<CreatorPanelBoundStateField> | null;
}

export interface CreatorPanelPlayerState {
  contract: 'creator-panel-player-state@1';
  status: 'ready' | 'unavailable';
  code: string | null;
  mode: 'initial' | 'committed' | 'clarification' | 'unavailable';
  source: 'initial' | 'this-turn' | 'previous-state' | 'none';
  packageId: string | null;
  packageDigest: string | null;
  instanceId: string | null;
  requestId: string | null;
  turnId: string | null;
  version: number | null;
  storeVersion: number | null;
  projection: Readonly<Record<string, unknown>> | null;
  visibleKeys: ReadonlyArray<string>;
}

export interface CreatorPanelBoundSession {
  contract: 'creator-panel-bound-product-session@1' | 'creator-panel-bound-product-session@2' | 'creator-panel-bound-product-session@3';
  status: 'ready' | 'empty' | 'closed' | 'unavailable';
  reason: string | null;
  instanceId: string | null;
  packageId: string | null;
  packageDigest: string | null;
  version: number | null;
  requestCount: number;
  requests: ReadonlyArray<{ requestId: string; turnId: string | null }>;
  selected: {
    requestId: string;
    turnId: string | null;
    version: number;
    receiptVersion: number;
    rawText: string;
    display: unknown;
    variable: unknown;
    derived: string;
    stateView?: CreatorPanelBoundState;
  } | null;
  playerState?: CreatorPanelPlayerState;
}


export interface CreatorPanelFailedRecovery {
  status: 'loading' | 'committed' | 'none' | 'unknown' | 'rejected' | 'unavailable';
  code: string | null;
  projectId: string;
  instanceId: string;
  requestId: string;
  attemptId?: string | null;
  baseVersion?: number | null;
  commit?: 'none' | 'unknown' | null;
  input?: string | null;
  turnId?: string | null;
  version?: number | null;
}

export interface CreatorPanelState {
  status: 'disconnected' | 'loading' | 'ready' | 'empty' | 'error';
  code: string | null;
  projects: ReadonlyArray<CreatorPanelProjectRow>;
  selected: { projectId: string; title: string } | null;
  detail: CreatorPanelProjectRow | null;
  /** 能力详情补充读；null = 未选中/未读，读取失败时为 null 且 availabilityCode 非空。 */
  availability?: CreatorPanelAvailability | null;
  availabilityCode?: 'creatorPanel.availabilityUnavailable' | null;
  /** 交接状态补充读；null = 未读/未选中，失败时 handoffCode 非空。 */
  handoff?: CreatorPanelHandoff | null;
  handoffCode?: 'creatorPanel.handoffUnavailable' | null;
  /** 同回合文字提交；null/缺失 = 宿主尚未提供提交接口。 */
  compose?: CreatorPanelCompose | null;
  /** C 的动作状态；null = 尚未提交过或宿主未提供 submitTextAction。 */
  action?: CreatorPanelAction | null;
  /** C 的同回合正文；null = 尚未读取。 */
  turn?: CreatorPanelTurn | null;
  /** C 的开游玩实例结果；null = 尚未开始。 */
  play?: CreatorPanelPlay | null;
  /**
   * R1 唯一活跃游玩：导入作品的 carrier 上下文。
   * null = 没有 carrier 活动；非 null 时 Panel 复用既有 ComposeFacts 作为唯一游玩面。
   */
  carrier?: CreatorPanelCarrierContext | null;
  /** CL-INT-001：兼容说明的请求/结果；null = 尚未请求或已随选择清空。 */
  compatibility?: CreatorPanelCompatibilityState | null;
  /** CL-IMPORT-RPC-034：来源导入状态；null = 尚未导入。 */
  importSource?: CreatorPanelImportState | null;
  /** 已绑定产品会话只读路径；null = 尚未读取/不可用。 */
  bound?: CreatorPanelBoundSession | null;
  memoryRepair?: { instanceId: string; requestId: string; repairId: string; status: 'busy' | 'saved' | 'failed' | 'unconfirmed'; version: number | null } | null;
  /** R3-A: explicit failed-request recovery (user-named requestId; host derives input). */
  failedRecovery?: CreatorPanelFailedRecovery | null;
  /** Author workbench: explicit enter/proposal/confirm state. */
  authorWorkbench?: any | null;
}

export interface ControllerLike {
  getState: () => CreatorPanelState;
  subscribe: (listener: (state: CreatorPanelState) => void) => () => void;
  refresh: () => Promise<CreatorPanelState>;
  select: (projectId: string) => Promise<CreatorPanelState>;
  /** 只允许选择服务实际返回的 requestId。 */
  selectBoundRequest?: (requestId: string) => Promise<CreatorPanelState>;
  repairMemory?: (input: { instanceId: string; requestId: string; repairId: string }) => Promise<CreatorPanelState>;
  isConnected: () => boolean;
  isConnected: () => boolean;
  /** C @12：项目作用域开游玩实例；结果在 state.play。 */
  openPlay?: (input: { projectId: string; versionId: string; requestId: string }) => Promise<CreatorPanelState>;
  closePlay?: (input: { projectId: string; instanceId: string; requestId: string }) => Promise<CreatorPanelState>;
  /** C @10：提交一段文字；结果在 state.action。 */
  submitText?: (input: { projectId: string; instanceId: string; requestId: string; text: string }) => Promise<CreatorPanelState>;
  /** C @11：读同回合正文；结果在 state.turn。 */
  readTurn?: (input: { projectId: string; instanceId: string; requestId: string; turnId?: string }) => Promise<CreatorPanelState>;
  /** R1 唯一活跃游玩：轻量读取当前 carrier 实例的权威上次正文（只读；结果在 state.turn）。 */
  readLatestCarrierTurn?: (input?: { instanceId?: string }) => Promise<CreatorPanelState>;
  /** CL-INT-001：读当前选择的兼容说明；结果在 state.compatibility。 */
  readCompatibility?: () => Promise<CreatorPanelState>;
  /** CL-IMPORT-RPC-034：导入可信来源；结果在 state.importSource。 */
  importSource?: (input: { sourceId: string; requestId: string }) => Promise<CreatorPanelState>;
  /** R3-A：显式失败请求恢复（只读；原 input 由封存 attempt 给出）。 */
  recoverFailedRequest?: (input: { projectId: string; instanceId: string; requestId: string }) => Promise<CreatorPanelState>;
  enterAuthorWorkbench?: (checkpoint: any) => Promise<CreatorPanelState>;
  authorWorkbenchGetState?: () => Promise<CreatorPanelState>;
  authorPropose?: (input: any) => Promise<CreatorPanelState>;
  authorRevise?: (input: any) => Promise<CreatorPanelState>;
  authorReject?: (reason: string) => Promise<CreatorPanelState>;
  authorConfirm?: (requestId: string) => Promise<CreatorPanelState>;
  authorReconcile?: () => Promise<CreatorPanelState>;
  authorClose?: () => Promise<CreatorPanelState>;
  /** R9 native generation stage 1 (host-private workflow stays behind RPC). */
  prepareNativeGeneration?: (input: { projectId: string; checkpoint: any; requestId: string }) => Promise<CreatorPanelState>;
  /** R9 native generation stage 2; only after this workbench's prepare. */
  buildNativeGeneration?: (input: { projectId: string; checkpoint: any; requestId: string }) => Promise<CreatorPanelState>;
  /** CL-UI-CONSUMER-INTEGRATION-1609：显式草稿入口（原文保真、不触发提交）。 */
  applyDraftSet?: (text: string) => string;
  getDraft?: () => string;
  subscribeDraft?: (listener: (text: string) => void) => () => void;
}

interface PanelInjected { templateEditorRpc?: (input: any) => Promise<any>; controller: ControllerLike; iframeRpc?: (input: any) => Promise<any>; cumulativeRpc?: (input: any) => Promise<any>; carrierJourney?: CarrierJourneyHooks; /** multi-ui-runtime-2320：可选多面板 RPC；未注入时保持 R3 单 iframe 行为。 */ carrierPanelsRpc?: (input: any) => Promise<any> }
type Translate = (key: string, params?: Record<string, string>) => string;

/**
 * 缺宿主 t 时的完整默认词：与 zh.ts 的键集一一对应，`{name}` 占位按参数替换。
 * 未替换的占位保持原样（不静默丢参数），正常界面不依赖该分支。
 */
const DEFAULT_TEXT: Readonly<Record<string, string>> = Object.freeze({
  'panel.title': '作品',
  'panel.aria': '作品面板',
  'panel.refresh': '刷新',
  'panel.boundTitle': '已绑定产品会话（只读）',
  'panel.boundInstance': '实例：{id}',
  'panel.boundPackage': '包摘要：{digest}',
  'panel.boundVersion': '正式版本：{version}',
  'panel.boundRequests': '已提交请求：{count}',
  'panel.boundSelect': '查看请求 {id}',
  'panel.boundRaw': '已提交正文',
  'panel.boundDisplay': '显示投影',
  'panel.boundVariable': '变量投影',
  'panel.boundDerived': 'display/variable 为派生投影，不是 K11 权威状态。',
  'panel.boundState': '权威状态投影（只读）',
  'panel.boundStateHint': '来自同一已提交回合的同源状态；字段 {count} 个，未截断。',
  'panel.boundStateUnavailable': '权威状态不可用：{code}',
  'panel.playerState': '同会话玩家状态（只读）',
  'panel.playerStateReady': '来源：{mode} / {source}',
  'panel.playerStateUnavailable': '玩家状态不可用：{code}',
  'panel.playerStateField': '字段',
  'panel.playerStateValue': '值',
  'panel.playerStateKeys': '模板可见字段：{keys}',
  'panel.boundStateSearch': '搜索字段名或值',
  'panel.boundStateEmptySearch': '没有匹配字段。',
  'panel.boundStatePath': '字段',
  'panel.boundStateType': '类型',
  'panel.boundStateValue': '值',
  'panel.boundStateIdentity': '请求 {requestId}｜回合 {turnId}｜版本 {version}｜模板 {templateId}｜指纹 {fingerprint}',
  'panel.boundUnavailable': '已绑定产品会话当前不可用。',
  'panel.boundClosed': '产品会话未打开或已关闭。',
  'panel.boundEmpty': '当前没有可读取的已提交请求。',
  'panel.boundMissing': '该请求不存在或不在此实例。',
  'panel.boundNoSelection': '选择一个已存在的请求以只读查看。',
  'panel.loading': '正在读取作品…',
  'panel.reloading': '正在重新读取作品；下方内容为上次结果，读取期间刷新按钮暂不可用，属正常。',
  'panel.empty': '暂无作品。',
  'panel.emptyHint': '可点下方按钮重新读取；面板不会自动轮询。',
  'panel.openUnavailable': '进入作品尚未接通；当前只能查看只读信息。',
  'panel.disconnected': '未连接作品服务；本面板只读，暂不可用。',
  'panel.unavailable': '作品读取失败；未自动重试。',
  'panel.failedBeforeResume': '上次读取没有成功；请用下方“重新读取详情”继续。',
  'panel.selectFailed': '读取作品摘要失败；已保留当前选择。',
  'panel.selectFailedRetry': '下一步：再次点击该作品重试。',
  'panel.selectFailedResumeHint': '重新读取没有成功；可再试一次，下方按钮会重新读取该作品。',
  'panel.staleContent': '以下内容来自上次成功读取，可能已过期。',
  'panel.selectionKept': '已保留选择：{title}',
  'panel.detailReloadHint': '重新连接后需要重新读取详情，避免显示过期内容。',
  'panel.detailReloadHintOffline': '连接恢复后可重新读取详情。',
  'panel.detailReload': '重新读取详情',
  'panel.selected': '已选择：{title}',
  'panel.authorRevision': '作者修订版本：{revision}',
  'panel.confirmationUnavailable': '作者确认状态尚未接入',
  'panel.authorConfirmedCurrent': '作者已确认当前修订',
  'panel.authorConfirmationStale': '作者确认已过期；当前修订未确认',
  'panel.authorNotConfirmed': '作者尚未确认',
  'panel.authorConfirmationFailed': '作者确认状态暂不可读',
  'panel.versions': '运行版本',
  'panel.noVersions': '暂无运行版本',
  'panel.availability': '能力详情',
  'panel.availabilityDeclared': '已声明支持',
  'panel.availabilityVerified': '已验证',
  'panel.availabilityUnsupported': '不支持',
  'panel.availabilityUnknown': '未知',
  'panel.availabilityUnknownNote': '部分能力未知；下面只是已知部分。',
  'panel.availabilityUnavailable': '能力信息暂不可用；其余详情不受影响。',
  'panel.availabilityRetryHint': '可再次点击该作品重试能力读取。',
  'panel.handoff': '交接状态',
  'panel.handoffStatus.unconfirmed': '尚无已确认候选',
  'panel.handoffReason.noVersionDirectory': '已有确认，但这个确认还没有版本目录；构建完成前没有可交接的版本。',
  'panel.handoffReason.noConfirmedCandidate': '这个作品还没有确认过候选，所以没有可交接的版本。',
  'panel.handoffReason.versionSourceUnknown': '还读不到版本来源，无法判断有没有可交接的版本；可以重新读取或稍后再试。',
  'panel.handoffReason.other': '目前没有可交接的版本；原因见上方交接状态。',
  'panel.handoffStatus.invalid': '交接无效',
  'panel.handoffStatus.stale': '交接已过期',
  'panel.handoffStatus.unapproved': '未批准',
  'panel.handoffStatus.versionRunnable': '有可运行版本记录',
  'panel.handoffVersionRunnableNote': '存在可运行版本记录，不等于已批准、已存档或已验证。',
  'panel.handoffUnverified': '未经运行验证，也未经存档验证。',
  'panel.handoffCurrentUnconfirmed': '当前保存与最后一次确认不一致；重新确认后才能交接。',
  'panel.handoffNeverConfirmed': '这个作品还没有确认过版本；先确认一次，才能判断当前保存是否与确认一致。',
  'panel.handoffVersions': '交接版本',
  'panel.handoffImmutable': '不可变',
  'panel.handoffUnavailable': '交接信息暂不可用；其余详情不受影响。',
  'panel.compose': '文字提交',
  'panel.composeDraft': '要提交的文字',
  'panel.composeSubmit': '提交这一回合',
  'panel.composeUnavailable': '宿主尚未提供提交接口；此处只显示占位说明，不会另发请求。',
  'panel.composeUnsupported': '这个项目暂不支持文字提交。',
  'panel.composeBusy': '正在提交，等待同一回合的结果。',
  'panel.composeFailed': '提交没有完成；可以修改文字后再试。',
  'panel.composeResult': '同一回合的结果',
  'panel.composeNoResult': '尚无回合结果',
  'panel.composeNoResultAfterFailure': '提交没有完成，所以还没有回合结果。',
  'panel.composeNotSaved': '提交成功不代表结果已保存。',
  'panel.composeActionRejected': '这次提交没有被接受；可以修改后重试。',
  'panel.composeActionOk': '上游已确认这次提交；同一回合的结果仍要另行读取，不代表已保存。',
  'panel.composeActionUnknown': '结果未确定：可能已提交，也可能没有。不要自动重试。',
  'panel.composeActionError': '提交失败；可以修改文字后用新的请求再试。',
  'panel.composeActionUnavailable': '上游没有提供这个动作，或这次调用不可用；不是你的输入问题。',
  'panel.composeManualRetry': '需要重试请手动再点一次提交；面板不会自动重试。',
  'panel.composeRecoverReload': '下一步：先重新读取这个作品，确认当前状态后再决定是否重新提交。',
  // v3：确定零提交 vs 结果未知的固定恢复动作（不新增审批）。
  'panel.composeNotCommitted': '确定没有提交：这个请求零提交，可以原样重试同一个请求。',
  'panel.composeFailureIdentity': '作品 {project} · 实例 {instance} · 请求 {request}',
  'panel.composeRetrySameRequest': '用原输入重试原请求',
  'panel.composeRetrySameRequestHint': '将复用请求 #{id} 与原文，不会生成新回合；修改文字请用普通提交（新请求）。',
  'panel.composeReadFirst': '先读取确认结果',
  'panel.composeReadFirstHint': '上次结果未确定。先读取这个请求的已提交结果；确认没有提交后，才能原样重试。',
  'panel.composeReadAbsent': '已读取：这个请求没有已提交的回合，可以原样重试。',
  'panel.composeReadCommitted': '已读取到原请求的已提交结果；没有再次提交。',
  'panel.composeRecoverInput': '文本为空或缺少数标识时不会发到上游；改好后再点提交。',
  'panel.composeRecoverUpstream': '上游这次不可用；原样重试可能仍失败，可以先刷新目录再试。',
  'panel.composeStale': '这是上次读取的状态；重新读取后才能提交。',
  'panel.carrierActiveTitle': '导入作品的游玩（唯一游玩区）',
  'panel.carrierActiveAria': '导入作品的活跃游玩',
  'panel.carrierActiveHint': '此处的输入、提交、读取与关闭都走同一个作品面板控制器；不会另开聊天框。',
  'panel.carrierReadLatest': '读取上次正文',
  'panel.carrierReadLatestHint': '只读：读取该实例最近一次已提交回合的权威正文，不提交、不调用模型。',
  'panel.composeMaybeSubmitted': '无法确认是否已提交；先重新读取再决定是否重试。',
  'panel.recoveryTitle': '恢复失败请求（只读核对）',
  'panel.recoveryRequestId': '失败请求的 requestId',
  'panel.recoveryRequestPlaceholder': '输入原失败请求的 requestId',
  'panel.recoveryRun': '恢复此失败请求',
  'panel.recoveryBusy': '正在核对封存尝试与已提交记录…',
  'panel.recoveryRejected': '这次恢复被拒绝：{code}',
  'panel.recoveryUnavailable': '恢复入口暂不可用；不会发起提交。',
  'panel.recoveryNone': '已核对：这个请求零提交；原输入如下（来自封存尝试）。',
  'panel.recoveryOriginalInput': '封存的原输入',
  'panel.recoveryRetry': '用原输入重试此请求',
  'panel.recoveryHint': '作品 {project} · 实例 {instance} · 请求 {request}',
  'panel.recoveryCommitted': '该请求已有已提交结果，正在读回；不会再次提交。',
  'panel.recoveryUnknown': '结果未确定；先读取该请求的已提交结果，不会重发。',
  'panel.recoveryRead': '先读取此请求',
  'panel.composeHandlerError.recovery': '恢复请求没有完成；不会自动重试，也不会改换请求。',
  'panel.composeReason.noInterface': '宿主尚未提供提交接口；此处只显示占位说明，不会另发请求。',
  'panel.composeReason.disconnected': '未连接宿主；连接后才能提交。',
  'panel.composeReason.busy': '正在提交，等待同一回合的结果。',
  'panel.composeReason.stale': '这是上次读取的状态；重新读取后才能提交。',
  'panel.composeReason.unsupported': '这个项目暂不支持文字提交。',
  'panel.composeReason.ready': '',
  'panel.composeReason.projectChanged': '已切换到另一个作品；请对这一件重新提交。',
  'panel.composeStaleRetained': '这是上次读取的作品状态；提交前请重新读取。',
  'panel.composeReason.noInstance': '还没有游玩实例；先打开这个作品的游玩实例再提交。',
'panel.composeReason.playRejected': '这个版本现在不能开始游玩（未被批准或与所选作品不匹配）；换一个版本或重新读取后再试。',
  'panel.composeReason.playUnavailable': '游玩实例暂时打不开；可以稍后重试，或先刷新目录。',
  'panel.composeStartPlay': '打开游玩实例',
  'panel.openGeneratedVersionHint': '将打开本次生成版本：{id}',
  'panel.openGeneratedUnapproved': '本次生成版本未批准，不能打开；可显式选择下方旧可运行版本或恢复旧实例。',
  'panel.openGeneratedUnknown': '本次生成版本的公开版本状态尚未读到，不能猜；可显式选择下方旧可运行版本或恢复旧实例。',
  'panel.openVersionBoundary': '当前确认版本不能直接打开；可显式选择下方已可运行版本。',
  'panel.openOtherVersions': '显式打开其它可运行版本',
  'panel.openVersion': '打开运行版本 {id}',
  'panel.composeClosePlay': '关闭游玩',
  'panel.composeRestorePlay': '恢复游玩',
  'panel.composeRetryClose': '重试关闭',
  'panel.composeClosing': '正在关闭游玩…',
  'panel.composeOpening': '正在打开游玩…',
  'panel.composeReason.closed': '游玩已关闭，已提交记录和草稿已保留。恢复游玩后可以继续。',
  'panel.composeReason.closeUnconfirmed': '关闭未确认。请重新读取会话，或明确重试关闭、恢复游玩。',
  'panel.composeHandlerError.close': '关闭未确认，请重新读取后再试。',
  'panel.composeReloadTurn': '重新读取回合结果',
'panel.composeReason.noDraft': '先输入要提交的文字。',
  'panel.composeSent.sending': '正在发送这段文字。',
  'panel.composeSent.sent': '这段文字已发出；正文仍需另行读取，不代表已保存。',
  'panel.composeSent.uncertain': '无法确认这段文字是否已发出；先重新读取再决定。',
  'panel.composeSent.notCommitted': '这段文字确定没有提交；草稿保留，可以原样重试原请求。',
  'panel.composeSent.notSent': '这段文字没有发出去；修改后可以重新提交。',
  'panel.composeSent.incomplete': '这次发送没有完成；草稿仍然保留。',
  'panel.composeSent.idle': '',
'panel.composeHandlerError.open': '打开游玩实例时出错，没有拿到实例；可以再点一次。',
  'panel.composeHandlerError.submit': '提交时出错，无法确认这段文字是否发出；草稿仍然保留，请先重新读取再决定。',
  'panel.composeHandlerError.turn': '读取回合结果时出错；正文未更新，可以点“重新读取回合结果”。',
  'panel.turnUnavailable': '回合结果暂不可读；可以点“重新读取回合结果”再试。',
  'panel.turnAbsent': '这个请求没有已提交的回合（权威读取确认，不是读取失败）。',
  'panel.turnForeignIgnored': '这里忽略了一份属于其它作品的结果，所以先显示“尚无回合结果”；切换回去可以看到它。',
  'panel.composeRequest': '请求 #{id}',
  'panel.composeReplayed': '这是重复的请求，上游已按原结果返回；没有再次提交。',
  'panel.composeVersion': '对应版本：{version}',
  'panel.versionId': '版本 ID：{id}',
  'panel.versionStatus.pending': '待处理',
  'panel.versionStatus.unapproved': '未批准',
  'panel.versionStatus.runnable': '可运行',
  'panel.versionStatus.unsupported': '不支持',
  'panel.versionStatusUnknown': '状态未知',
  'panel.compatibility.request': '查看兼容说明',
  'panel.compatibility.busyHint': '读取中，稍后再试。',
  'panel.compatibility.offlineHint': '未连接到作品服务，暂不能查看兼容说明。',
  'panel.compatibility.errorHint': '作品读取失败；重新读取成功后才能查看兼容说明。',
  'panel.compatibility.staleHint': '当前是上次读取的内容；重新读取作品后才能查看兼容说明。',
  'panel.compatibility.title': '兼容说明',
  'panel.compatibility.loading': '正在读取兼容说明…',
  'panel.compatibility.failed': '兼容说明读取失败；其余详情不受影响。',
  'panel.compatibility.refused': '这个来源现在不能给出兼容说明：来源未确认，或面板里的作者修订版本已过期。重新读取作品后再试。',
  'panel.compatibility.retry': '重新读取兼容说明',
  'panel.compatibility.sourceVersion': '对应版本：{version}',
  'panel.compatibility.reusable': '可复用（仅声明）',
  'panel.compatibility.adapt': '需适配',
  'panel.compatibility.unknown': '未扫描 / 未知',
  'panel.compatibility.unsupported': '不支持',
  'panel.compatibility.declarationNote': '声明不等于验证，未知不等于不存在；未扫描项保持“未知”。',
  'panel.compatibility.withheld': '另有 {count} 项的不支持位置细节只在宿主保留，未发送到浏览器。',
  'panel.compatibility.coverage': '扫描范围：模板 {templates} 个、HTML 片段 {fragments} 个；字节与外链未扫描。',
  'panel.import.title': '导入来源',
  'panel.import.label': '来源标识',
  'panel.import.placeholder': '可信来源标识（不是文件路径）',
  'panel.import.submit': '导入',
  'panel.import.busy': '正在导入…',
  'panel.import.okListed': '已导入，尚未确认。',
  'panel.import.okUnlisted': '已导入，尚未确认；作品列表尚未包含新项目。',
  'panel.import.rejected': '导入被拒绝：来源标识无效或与已有请求冲突。',
  'panel.import.unavailable': '导入暂不可用；连接或宿主未提供该动作。',
  'panel.import.disabled': '请先填写来源标识，并确认已连接。',
  'panel.import.notConfirmed': '导入不等于确认、批准、保存或可游玩。',
  'panel.open': '进入作品',
  'panel.retry': '重新读取',
  'panel.authorWorkbench': "作者工作台",
  'panel.authorEnter': "进入作者工作台",
  'panel.authorEnterHint': "需要显式接受当前作品的完整五字段检查点；不会自动选择最新头。",
  'panel.authorBusy': "作者工作台处理中…",
  'panel.authorFailed': "作者工作台暂不可用或读取失败；可重新明确进入。",
  'panel.authorMode': "提案模式",
  'panel.authorModeAuthor': "作者编辑",
  'panel.authorModePreserve': "原样保留",
  'panel.authorInput': "作者说明（非空原文）",
  'panel.authorPreserveHint': "原样保留：不选字段、不造 changes，会生成真实 changed:false 提案后再单独确认。",
  'panel.authorPropose': "生成提案",
  'panel.authorRevise': "修订提案",
  'panel.authorConfirm': "确认提案",
  'panel.authorRejectReason': "拒绝原因",
  'panel.authorReject': "拒绝提案",
  'panel.authorDirty': "有未提交的修改；先修订提案再确认。",
  'panel.authorReceiptCommitted': "确认已收到；请核对权威状态。",
  'panel.authorReceiptUnknown': "确认结果未知；不要自动重发，先核对。",
  'panel.authorReload': "重新读取工作台",
  'panel.authorReconcile': "核对未知提交",
  'panel.authorClose': "关闭作者工作台",
  'panel.authorGeneration': "原生生成",
  'panel.authorGenerationPrepare': "准备生成",
  'panel.authorGenerationBuild': "生成版本",
  'panel.authorGenerationBusy': "生成处理中…",
  'panel.authorGenerationPrepared': "已准备（未批准）",
  'panel.authorGenerationBuilt': "已生成版本（未批准，不可运行）",
  'panel.authorGenerationBuiltPublicRunnable': "已生成版本（公开版本状态：可运行）",
  'panel.authorGenerationBuiltPublicStatus': "已生成版本（公开版本状态：{status}）",
  'panel.authorGenerationFailed': "生成未完成；作者工作台事实保持不变。",
  'panel.authorGenerationUnavailable': "当前不能生成：作者工作台需就绪、已确认且未锁定。"
});

/** 版本状态到词典键的固定映射；四态之外只落到“状态未知”，不猜业务含义。 */
const VERSION_STATUS_KEY: Readonly<Record<CreatorPanelVersionStatus, string>> = Object.freeze({
  pending: 'panel.versionStatus.pending',
  unapproved: 'panel.versionStatus.unapproved',
  runnable: 'panel.versionStatus.runnable',
  unsupported: 'panel.versionStatus.unsupported'
});

/** 交接状态到词典键的固定映射；未知状态只落到“交接无效”，不升级成可玩。 */
const HANDOFF_STATUS_KEY: Readonly<Record<CreatorPanelHandoff['status'], string>> = Object.freeze({
  unconfirmed: 'panel.handoffStatus.unconfirmed',
  invalid: 'panel.handoffStatus.invalid',
  stale: 'panel.handoffStatus.stale',
  unapproved: 'panel.handoffStatus.unapproved',
  'version-runnable': 'panel.handoffStatus.versionRunnable'
});

function fillParams(template: string, params?: Record<string, string>): string {
  if (!params) return template;
  return template.replace(/\{([a-zA-Z][a-zA-Z0-9]*)\}/g, (placeholder, name) => (
    Object.prototype.hasOwnProperty.call(params, name) ? params[name] : placeholder
  ));
}

function defaultText(key: string, params?: Record<string, string>): string {
  const template = DEFAULT_TEXT[key];
  if (template === undefined) return key;
  return fillParams(template, params);
}

function versionStatusKey(status: CreatorPanelVersionStatus): string {
  return VERSION_STATUS_KEY[status] ?? 'panel.versionStatusUnknown';
}

/** 侧栏行图标：内联 SVG，仅用它收到的 size/active，不读全局状态。 */
export function CreatorPanelIcon(props: { size?: number; active?: boolean }) {
  const size = typeof props.size === 'number' ? props.size : 16;
  const active = props.active === true;
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      data-creator-panel-icon={active ? 'active' : 'idle'}
      data-active={active ? 'true' : 'false'}
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={active ? 1.9 : 1.4}
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{ display: 'inline-block', verticalAlign: 'middle' }}
    >
      <path
        d="M3.25 2.25h6.25L13 5.75v8H3.25z"
        fill={active ? 'currentColor' : 'none'}
        fillOpacity={active ? 0.16 : 0}
      />
      <path d="M9.5 2.25v3.5h3.5" />
      <path d="M5.5 8.75h5" />
      <path d="M5.5 11h3.25" />
    </svg>
  );
}

type AuthorConfirmationFact = {
  status: 'confirmed' | 'stale' | 'unconfirmed' | 'unavailable' | 'failed';
  labelKey: string;
  source: 'handoff' | 'workbench' | 'contract' | 'failure';
};
const NATIVE_CONFIRMATION_HASH = /^[a-f0-9]{64}$/;
function isObjectLike(value: unknown): value is Record<string, any> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function isConfirmationHash(value: unknown): value is string {
  return typeof value === 'string' && NATIVE_CONFIRMATION_HASH.test(value);
}
function unavailableConfirmation(source: 'contract' | 'failure' = 'contract'): AuthorConfirmationFact {
  return Object.freeze({ status: source === 'failure' ? 'failed' : 'unavailable',
    labelKey: source === 'failure' ? 'panel.authorConfirmationFailed' : 'panel.confirmationUnavailable',
    source });
}
/**
 * 选中详情的作者确认事实：只从公开 handoff（`confirmed.candidateSha256` 安全投影）或已就绪的
 * author workbench `authorRecords.confirmed` 做同身份/同 checkpoint candidate 精确比较。
 * 不从 runnable、versionId、最新版本、文件或 proposal/generation 推断确认。
 */
function deriveAuthorConfirmation(input: {
  detail: CreatorPanelProjectRow | null;
  handoff: CreatorPanelHandoff | null | undefined;
  handoffCode: string | null | undefined;
  workbench: any;
}): AuthorConfirmationFact {
  const { detail, handoff, handoffCode, workbench } = input;
  if (detail === null) return unavailableConfirmation('contract');
  // 补充读失败：不把上次缓存显示为“当前已确认”。
  if (handoffCode !== null && handoffCode !== undefined) return unavailableConfirmation('failure');
  if (handoff !== null && handoff !== undefined) {
    const checkpoint = handoff.checkpoint;
    const identityOk = handoff.contract === 'creator-panel-project-handoff@1'
      && handoff.projectId === detail.projectId
      && isObjectLike(checkpoint)
      && checkpoint.projectId === detail.projectId
      && Number.isSafeInteger(checkpoint.version)
      && checkpoint.version === detail.authorRevision
      && handoff.authorRevision === detail.authorRevision;
    if (!identityOk) return unavailableConfirmation('contract');
    const candidate = checkpoint.candidateSha256;
    const confirmed = handoff.confirmedCandidateSha256;
    if (confirmed === null) {
      return isConfirmationHash(candidate)
        ? Object.freeze({ status: 'unconfirmed', labelKey: 'panel.authorNotConfirmed', source: 'handoff' })
        : unavailableConfirmation('contract');
    }
    if (!isConfirmationHash(confirmed) || !isConfirmationHash(candidate)) {
      return unavailableConfirmation('contract');
    }
    if (confirmed === candidate && handoff.currentMatchesConfirmed === true) {
      return Object.freeze({ status: 'confirmed', labelKey: 'panel.authorConfirmedCurrent', source: 'handoff' });
    }
    if (confirmed !== candidate) {
      return Object.freeze({ status: 'stale', labelKey: 'panel.authorConfirmationStale', source: 'handoff' });
    }
    // confirmed 与 candidate 相同但 currentMatchesConfirmed 不是 true：合同自相矛盾，不猜。
    return unavailableConfirmation('contract');
  }
  // handoff 未提供（旧能力/未配置）时才使用已就绪 workbench 的公开确认记录。
  if (!isObjectLike(workbench) || workbench.status !== 'ready' || workbench.projectId !== detail.projectId) {
    return unavailableConfirmation('contract');
  }
  const data = isObjectLike(workbench.data) ? workbench.data : null;
  const checkpoint = data === null ? null : data.checkpoint;
  const stateValue = data === null ? null : data.state;
  if (!isObjectLike(checkpoint) || checkpoint.projectId !== detail.projectId
    || !Number.isSafeInteger(checkpoint.version) || checkpoint.version !== detail.authorRevision
    || !isObjectLike(stateValue)) return unavailableConfirmation('contract');
  const records = stateValue.authorRecords?.confirmed;
  if (!Array.isArray(records)) return unavailableConfirmation('contract');
  if (records.length === 0) {
    return Object.freeze({ status: 'unconfirmed', labelKey: 'panel.authorNotConfirmed', source: 'workbench' });
  }
  const last = records[records.length - 1];
  const confirmed = isObjectLike(last) && isObjectLike(last.candidate) ? last.candidate.sha256 : null;
  if (!isConfirmationHash(confirmed) || !isConfirmationHash(checkpoint.candidateSha256)) {
    return unavailableConfirmation('contract');
  }
  return confirmed === checkpoint.candidateSha256
    ? Object.freeze({ status: 'confirmed', labelKey: 'panel.authorConfirmedCurrent', source: 'workbench' })
    : Object.freeze({ status: 'stale', labelKey: 'panel.authorConfirmationStale', source: 'workbench' });
}

/** 五字段行的公共展示块：作者修订版本、作者确认事实、运行版本列表。 */
function ProjectFacts(props: { row: CreatorPanelProjectRow; t: Translate; confirmation?: AuthorConfirmationFact | null }) {
  const { row, t, confirmation } = props;
  const confirmationFact = confirmation ?? unavailableConfirmation('contract');
  return (
    <>
      <p data-fact="author-revision">{t('panel.authorRevision', { revision: String(row.authorRevision) })}</p>
      <p data-fact="author-confirmation" data-confirmation-status={confirmationFact.status}
        data-confirmation-source={confirmationFact.source}>
        {t(confirmationFact.labelKey)}
      </p>
      <div data-fact="versions">
        <p>{t('panel.versions')}</p>
        {row.versions.length === 0
          ? <p data-versions="none">{t('panel.noVersions')}</p>
          : (
            <ul>
              {row.versions.map((version) => (
                <li key={version.versionId} data-version-id={version.versionId} data-version-status={version.status}>
                  <span style={{ overflowWrap: 'anywhere' }}>{t('panel.versionId', { id: version.versionId })}</span>
                  <span> · {t(versionStatusKey(version.status))}</span>
                </li>
              ))}
            </ul>
          )}
      </div>
    </>
  );
}


/**
 * 能力详情：只呈现宿主真实给出的四类事实，缺资料只显示“未知”。
 * `declared` 是声明，不是验证；读取失败时只显示固定提示，绝不把空列表说成“无能力”。
 */
function AvailabilityFacts(props: {
  availability: CreatorPanelAvailability | null;
  code: string | null;
  connected: boolean;
  stale: boolean;
  t: Translate;
}) {
  const { availability, code, connected, stale, t } = props;
  if (availability === null && code === null) return null;
  if (availability === null) {
    return (
      <div data-region="creator-panel-availability" data-availability="unavailable" data-stale={stale ? 'true' : 'false'}>
        <p>{t('panel.availabilityUnavailable')}</p>
        {connected && <p data-hint="availability-retry">{t('panel.availabilityRetryHint')}</p>}
      </div>
    );
  }
  const groups: Array<[string, string, ReadonlyArray<string>]> = [
    ['declared', 'panel.availabilityDeclared', availability.declared.supported],
    ['verified', 'panel.availabilityVerified', availability.verified],
    ['unsupported', 'panel.availabilityUnsupported', availability.declared.unsupported],
    ['unknown', 'panel.availabilityUnknown', availability.unknown]
  ];
  const unknownNote = availability.status === 'unknown' || availability.unknown.length > 0;
  return (
    <div data-region="creator-panel-availability" data-availability={availability.status} data-stale={stale ? 'true' : 'false'}>
      <p>{t('panel.availability')}</p>
      {unknownNote && <p data-hint="availability-unknown">{t('panel.availabilityUnknownNote')}</p>}
      {groups.filter(([, , items]) => items.length > 0).map(([kind, labelKey, items]) => (
        <div key={kind} data-capability-group={kind}>
          <p>{t(labelKey)}</p>
          <ul>
            {items.map((item) => (
              <li key={item} style={{ overflowWrap: 'anywhere' }}>{item}</li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}


/**
 * 兼容说明（CL-INT-001）：在原详情区真正发起一次只读请求，并呈现**纯数据**结果。
 *
 * 判定与 controller 的闸门一致：断连 / 忙碌 / 错误态 / 上次读取残留 / 无详情 时不发请求，
 * 只禁用按钮并给出可执行原因；没有宿主接口时同样不发请求，也不伪造“空兼容成功”。
 */
function CompatibilityFacts(props: {
  compatibility: CreatorPanelCompatibilityState | null;
  detail: CreatorPanelProjectRow | null;
  connected: boolean;
  busy: boolean;
  error: boolean;
  stale: boolean;
  controller: ControllerLike;
  onRequestCompatibility?: (request: CreatorPanelCompatibilityRequest) => void;
  t: Translate;
}) {
  const { compatibility, detail, connected, busy, error, stale, controller, onRequestCompatibility, t } = props;
  const usesController = typeof controller.readCompatibility === 'function';
  const usesCallback = typeof onRequestCompatibility === 'function';
  const loadingCompat = compatibility !== null && compatibility.status === 'loading';
  const result = compatibility !== null && compatibility.status === 'ok' ? compatibility.result : null;
  const blocked = !connected ? 'offline'
    : busy ? 'busy'
      : error ? 'error'
        : stale ? 'stale'
          : detail === null ? 'no-detail'
            : loadingCompat ? 'loading'
              : (usesController || usesCallback) ? null : 'no-interface';
  const canRequest = blocked === null;

  const request = () => {
    if (!canRequest || detail === null) return;
    if (usesController) {
      void controller.readCompatibility!().catch(() => undefined);
      return;
    }
    if (usesCallback) {
      onRequestCompatibility({
        projectId: detail.projectId,
        authorRevision: detail.authorRevision,
        authorConfirmationStatus: detail.authorConfirmation.status,
        connected,
        loading: busy,
        error,
        stale,
        code: null
      });
    }
  };

  const hint = blocked === 'offline' ? t('panel.compatibility.offlineHint')
    : blocked === 'busy' || blocked === 'loading' ? t('panel.compatibility.busyHint')
      : blocked === 'error' ? t('panel.compatibility.errorHint')
        : blocked === 'stale' || blocked === 'no-detail' ? t('panel.compatibility.staleHint')
          : null;
  // 既无 controller 接口也无旧回调时，不渲染禁用装饰（旧宿主行为保持不变）。
  if (blocked === 'no-interface') return null;
  const failed = compatibility !== null && compatibility.status === 'refused' ? t('panel.compatibility.refused')
    : compatibility !== null && compatibility.status === 'unavailable' ? t('panel.compatibility.failed')
      : null;
  const counts = result === null ? null : result.facts.totals.byCategory;

  return (
    <div
      data-region="creator-panel-compatibility"
      data-compatibility={compatibility === null ? 'idle' : compatibility.status}
      data-stale={stale ? 'true' : 'false'}
    >
      <p>{t('panel.compatibility.title')}</p>
      <button
        type="button"
        data-action="request-compatibility"
        data-enabled={canRequest ? 'true' : 'false'}
        data-blocked-reason={blocked ?? 'none'}
        disabled={!canRequest}
        aria-describedby={hint === null ? undefined : 'creator-panel-compatibility-hint'}
        onClick={request}
      >
        {t('panel.compatibility.request')}
      </button>
      {hint !== null && (
        <span id="creator-panel-compatibility-hint" data-hint="compatibility-blocked">{hint}</span>
      )}
      {loadingCompat && <p data-hint="compatibility-loading">{t('panel.compatibility.loading')}</p>}
      {failed !== null && (
        <div data-hint="compatibility-failed">
          <p role="alert">{failed}</p>
          {canRequest && (
            <button type="button" data-action="retry-compatibility" onClick={request}>
              {t('panel.compatibility.retry')}
            </button>
          )}
        </div>
      )}
      {result !== null && counts !== null && (
        <div data-compatibility-result="ok" data-private-locations={String(result.unsupportedPrivateLocations)}>
          <p data-fact="compatibility-version">
            {t('panel.compatibility.sourceVersion', { version: String(result.sourceVersion.checkpoint.version) })}
          </p>
          <ul data-region="creator-panel-compatibility-counts">
            <li data-category="reusable">{t('panel.compatibility.reusable')}：{counts.reusable}</li>
            <li data-category="adapt">{t('panel.compatibility.adapt')}：{counts.adapt}</li>
            <li data-category="unknown">{t('panel.compatibility.unknown')}：{counts.unknown}</li>
            <li data-category="unsupported">{t('panel.compatibility.unsupported')}：{counts.unsupported}</li>
          </ul>
          <p data-hint="compatibility-coverage">
            {t('panel.compatibility.coverage', {
              templates: String(result.facts.coverage.selectedTemplates),
              fragments: String(result.facts.coverage.htmlFragments)
            })}
          </p>
          {result.unsupported.length > 0 && (
            <div data-region="creator-panel-compatibility-unsupported">
              <p>{t('panel.compatibility.unsupported')}</p>
              <ul>
                {result.unsupported.map((row) => (
                  <li
                    key={`${row.capability}:${row.reason}`}
                    data-capability={row.capability}
                    data-reason={row.reason}
                    style={{ overflowWrap: 'anywhere' }}
                  >
                    {row.capability} · {row.reason}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {result.unsupportedPrivateLocations > 0 && (
            <p data-hint="compatibility-withheld">
              {t('panel.compatibility.withheld', { count: String(result.unsupportedPrivateLocations) })}
            </p>
          )}
          <p data-hint="compatibility-declaration">{t('panel.compatibility.declarationNote')}</p>
        </div>
      )}
    </div>
  );
}

/**
 * 交接状态：按 C 合同 @6 §9 原样呈现。
 * `status` 不升级；`runtimeVerified`/`storageVerified` 恒为 false，必须如实说明；
 * `version-runnable` 只表示存在可运行版本记录，不得写成“可玩/已批准”。
 */

/**
 * 同回合文字提交（P 侧呈现）。宿主未给接口时只显示禁用占位并说明原因；
 * 提交成功不等于结果已保存——没有任何“已保存/已验证”的措辞。
 * 不新增 live region：忙/错/结果都用普通段落 + data 属性承载。
 */
/**
 * compose 的五组信号判定（纯函数，可在不渲染 React 的情况下单测）。
 * 规则与 `docs/studio-p-compose-v1.md` §18 一一对应；渲染层只消费返回值。
 */
export function composeViewModel(input: {
  compose: CreatorPanelCompose | null;
  action: CreatorPanelAction | null;
  turn: CreatorPanelTurn | null;
  play: CreatorPanelPlay | null;
  selectedProjectId: string | null;
  connected: boolean;
  stale: boolean;
  draftNonEmpty: boolean;
  memoryRepairBusy?: boolean;
}): {
  reason: string;
  reasonKey: string;
  disabled: boolean;
  editable: boolean;
  busy: boolean;
  actionStatus: CreatorPanelAction['status'] | null;
  instanceId: string | null;
  staleOrigin: 'live' | 'retained';
  sentState: 'sending' | 'sent' | 'uncertain' | 'notCommitted' | 'not-sent' | 'incomplete' | 'idle';
  sentKey: string;
  turnState: 'none' | 'body' | 'failed' | 'absent';
  turnText: string | null;
  turnDisplay: string | null;
  traceParts: string[];
  foreignTurn: boolean;
} {
  const { compose, action, turn, play, selectedProjectId, connected, stale, draftNonEmpty } = input;
  const busy = input.memoryRepairBusy === true || (compose !== null && compose.status === 'submitting') || (action !== null && action.status === 'busy')
    || play?.status === 'opening' || play?.status === 'closing';
  const actionStatus = action === null ? null : action.status;
  const instanceId = play !== null && ['ok', 'closing', 'closed', 'close-unconfirmed'].includes(play.status) && typeof play.instanceId === 'string' ? play.instanceId : null;
  const projectChanged = compose !== null && compose.projectId !== selectedProjectId;
  const reason = compose === null ? 'no-interface'
    : projectChanged ? 'project-changed'
      : !connected ? 'disconnected'
        : busy ? 'busy'
          : stale ? 'stale'
            : compose.status === 'unsupported' ? 'unsupported'
              : play?.status === 'closed' ? 'closed'
                : play?.status === 'close-unconfirmed' ? 'closeUnconfirmed'
              : play !== null && play.status === 'rejected' ? 'play-rejected'
                : play !== null && play.status === 'unavailable' ? 'play-unavailable'
                  : instanceId === null ? 'no-instance'
                    : !draftNonEmpty ? 'no-draft'
                      : 'ready';
  const reasonKey = `panel.composeReason.${reason === 'no-interface' ? 'noInterface'
    : reason === 'project-changed' ? 'projectChanged'
      : reason === 'no-instance' ? 'noInstance'
        : reason === 'no-draft' ? 'noDraft'
          : reason === 'play-rejected' ? 'playRejected'
            : reason === 'play-unavailable' ? 'playUnavailable' : reason}`;
  // 冷启动：空草稿只阻提交，不阻输入；其余门与 disabled 完全同源。
  const editable = reason === 'ready' || reason === 'no-draft';
  const sentState = actionStatus === 'busy' ? 'sending'
    : actionStatus === 'ok' ? 'sent'
      : actionStatus === 'unknown' ? 'uncertain'
        : actionStatus === 'error' ? 'notCommitted'
          : actionStatus === 'rejected' ? 'not-sent'
            : actionStatus === 'unavailable' ? 'incomplete'
              : 'idle';
  const sentKey = actionStatus === 'error' ? 'panel.composeSent.notCommitted'
    : `panel.composeSent.${sentState === 'not-sent' ? 'notSent' : sentState}`;
  // C @18: turn carries projectId. A turn that does not belong to the current
  // selection is rendered as "no result for this work" - never as this work s body.
  const turnForSelection = turn !== null && turn.projectId === selectedProjectId ? turn : null;
  const turnState = turnForSelection !== null && turnForSelection.status === 'ok' && turnForSelection.text !== null ? 'body'
    : turnForSelection !== null && turnForSelection.status === 'unavailable' ? 'failed'
      : turnForSelection !== null && turnForSelection.status === 'absent' ? 'absent'
        : 'none';
  const turnText = turnForSelection !== null && turnForSelection.status === 'ok' ? turnForSelection.text : null;
  const turnDisplay = turnForSelection !== null && turnForSelection.status === 'ok' && turnForSelection.display !== null ? turnForSelection.display.text : null;
  const traceParts: string[] = [];
  if (action !== null && action.requestId !== null) traceParts.push(`request:${action.requestId.slice(-6)}`);
  if (action !== null && action.replayed === true) traceParts.push('replayed');
  if (action !== null && Number.isSafeInteger(action.version)) traceParts.push(`version:${String(action.version)}`);
  if (turnState === 'none') traceParts.push('no-result');
  return {
    reason,
    reasonKey,
    disabled: reason !== 'ready',
    editable,
    busy,
    actionStatus,
    instanceId,
    staleOrigin: stale ? 'retained' : 'live',
    sentState,
    sentKey,
    turnState,
    turnText,
    turnDisplay,
    traceParts,
    foreignTurn: turn !== null && turn.projectId !== selectedProjectId
  };
}
/**
 * v3：面板内保存的失败尝试。只属于产生它的 (projectId, instanceId, requestId)，
 * 用原输入重试时逐字段复用；不进入公共 state/remote/store，也不跨作品/实例/会话。
 */
export interface CreatorPanelComposeAttempt {
  projectId: string;
  instanceId: string;
  requestId: string;
  text: string;
  commit: 'none' | 'unknown';
}

export type ComposeRecoveryMode = 'none' | 'retry' | 'read' | 'absent-retry' | 'recovered';

export interface ComposeRecoveryView {
  mode: ComposeRecoveryMode;
  /** 仅 mode=retry/absent-retry 时是可原样重试的原请求身份与原文。 */
  requestId: string | null;
  text: string | null;
  /** 与该尝试同一 request 的权威读取结果；只有 ok/absent 是决定性的。 */
  readState: 'ok' | 'absent' | null;
}

/** Retry input builder: the retried identities and text are the ORIGINAL failed attempt's. */
export function sameRequestRetryInput(
  view: ComposeRecoveryView,
  attempt: CreatorPanelComposeAttempt | null
): { projectId: string; instanceId: string; requestId: string; text: string } | null {
  if (attempt === null) return null;
  if (view.mode !== 'retry' && view.mode !== 'absent-retry') return null;
  if (view.requestId === null || view.text === null) return null;
  // The retried identities and text are the ORIGINAL failed attempt's, never the current draft.
  return { projectId: attempt.projectId, instanceId: attempt.instanceId, requestId: attempt.requestId, text: attempt.text };
}

/**
 * 纯决策：固定“确定零提交才可同request重试，unknown 只能先读，读回 absent 才可重试”。
 * 身份/连接/忙碌任一不符就不显示任何恢复动作（不重试别人的回合）。
 */
export function composeRecovery(input: {
  action: CreatorPanelAction | null;
  turn: CreatorPanelTurn | null;
  attempt: CreatorPanelComposeAttempt | null;
  selectedProjectId: string | null;
  instanceId: string | null;
  playStatus: CreatorPanelPlay['status'] | null;
  connected: boolean;
  stale: boolean;
  busy: boolean;
}): ComposeRecoveryView {
  const none: ComposeRecoveryView = Object.freeze({ mode: 'none', requestId: null, text: null, readState: null });
  const { action, turn, attempt, selectedProjectId, instanceId, playStatus, connected, stale, busy } = input;
  if (attempt === null) return none;
  if (!connected || stale || busy) return none;
  if (playStatus !== 'ok') return none;
  if (selectedProjectId === null || selectedProjectId !== attempt.projectId) return none;
  if (instanceId === null || instanceId !== attempt.instanceId) return none;
  const turnMatches = turn !== null && turn.projectId === attempt.projectId
    && turn.instanceId === attempt.instanceId && turn.requestId === attempt.requestId;
  const readState: 'ok' | 'absent' | null = turnMatches
    ? (turn.status === 'ok' ? 'ok' : turn.status === 'absent' ? 'absent' : null) : null;
  const base = { requestId: attempt.requestId, text: attempt.text, readState };
  // After close/reopen the controller starts a fresh play lifecycle (action=null), but the
  // original failed attempt belongs to this same work/instance and must not be lost: offer
  // the read-first path so a reopened session can prove absent and reuse the exact request.
  if (action === null) {
    if (readState === 'ok') return Object.freeze({ ...base, mode: 'recovered' });
    return Object.freeze({ ...base, mode: readState === 'absent' ? 'absent-retry' : 'read' });
  }
  if (action.projectId !== attempt.projectId || action.instanceId !== attempt.instanceId
    || action.requestId !== attempt.requestId) return none;
  // A committed read always wins: never offer/perform a resend after the body is visible.
  if (readState === 'ok') {
    const rejected = action.status === 'error' || action.status === 'unknown';
    return rejected ? Object.freeze({ ...base, mode: 'recovered' }) : none;
  }
  if (action.status === 'error' && action.diagnostic !== undefined && action.diagnostic !== null
    && action.diagnostic.commit === 'none') {
    return Object.freeze({ ...base, mode: 'retry' });
  }
  if (action.status === 'unknown') {
    return Object.freeze({ ...base, mode: readState === 'absent' ? 'absent-retry' : 'read' });
  }
  return none;
}

export function ComposeFacts(props: {
  memoryRepairBusy?: boolean;
  failedRecovery?: CreatorPanelFailedRecovery | null;
  compose: CreatorPanelCompose | null;
  action: CreatorPanelAction | null;
  turn: CreatorPanelTurn | null;
  play: CreatorPanelPlay | null;
  selectedProjectId: string | null;
  /** 本次“主打开”目标：没有生成版本时为同源 handoff versionId；有生成版本时只可能是本次生成的可运行版本。 */
  openVersionId: string | null;
  /** 已有可运行、但不是主目标的旧版本；仅用于显式按钮，绝不作为通用打开隐式 fallback。 */
  openVersionOptions?: ReadonlyArray<{ versionId: string; status: string }>;
  /** 本次生成版本与公开目录事实；null=本次没有已生成 versionId。 */
  openGeneration?: { versionId: string; status: string | null } | null;
  connected: boolean;
  stale: boolean;
  controller: ControllerLike;
  t: Translate;
  /** 仅测试注入的初始失败尝试；产品路径从不传入（真实尝试只来自本组件内的一次提交）。 */
  attemptSeed?: CreatorPanelComposeAttempt | null;
}) {
  const { compose, action, turn, play, selectedProjectId, openVersionId, connected, stale, controller, t } = props;
  const openVersionOptions = props.openVersionOptions ?? [];
  const openGeneration = props.openGeneration ?? null;
  const generatedOpenBlocked = openGeneration !== null && openVersionId === null;
  const failedRecovery = props.failedRecovery ?? null;
  // CL-UI-CONSUMER-INTEGRATION-1609：草稿以 controller 为唯一权威；本地 state 只是镜像。
  const [draft, setDraft] = useState<string>(() => (typeof controller.getDraft === 'function' ? controller.getDraft() : ''));
  useEffect(() => {
    if (typeof controller.subscribeDraft !== 'function') return undefined;
    return controller.subscribeDraft((next: string) => setDraft(next));
  }, [controller]);
  const [handlerError, setHandlerError] = useState<'open' | 'submit' | 'turn' | 'close' | 'recovery' | null>(null);
  // v3：失败尝试只保存在本组件内，绑定 (projectId, instanceId, requestId, 原文)。
  // 它不是公共 state、不进 remote/store；任何身份不再匹配就整体丢弃，绝不重试别人的回合。
  const [attempt, setAttempt] = useState<CreatorPanelComposeAttempt | null>(() => props.attemptSeed ?? null);
  const attemptRef = useRef<CreatorPanelComposeAttempt | null>(props.attemptSeed ?? null);
  const rememberAttempt = (next: CreatorPanelComposeAttempt | null): void => {
    attemptRef.current = next;
    setAttempt(next);
  };
  const currentInstanceId = play !== null && play.status === 'ok' && typeof play.instanceId === 'string' ? play.instanceId : null;
  // R4：关闭后的同一实例仍保留失败尝试身份（数据不丢）；关闭期间不显示也不执行，
  // 重新打开同一实例后可再读取该 request；换实例/换作品才丢弃。
  const attemptInstanceId = play !== null && typeof play.instanceId === 'string' && play.instanceId !== ''
    ? play.instanceId : null;
  // R3-A：恢复状态只属于当前作品/实例；换上下文后不显示也不执行旧状态。
  const [recoveryRequestId, setRecoveryRequestId] = useState<string>('');
  const recoveryView = failedRecovery !== null && failedRecovery.projectId === selectedProjectId
    && failedRecovery.instanceId === currentInstanceId ? failedRecovery : null;
  useEffect(() => {
    const saved = attemptRef.current;
    if (saved === null) return;
    // 换作品/换实例（或关闭后查看别的上下文）时旧尝试不再属于当前上下文：不显示也不执行。
    // 同一实例的显式关闭不再销毁失败身份，重新打开后仍可沿原 request 读取/恢复。
    if (saved.projectId !== selectedProjectId) rememberAttempt(null);
    else if (attemptInstanceId !== null && saved.instanceId !== attemptInstanceId) rememberAttempt(null);
    // play=null / opening / closing are transient lifecycle states of the SAME carrier context:
    // they must not destroy the failed-attempt identity before the instance is identified again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedProjectId, attemptInstanceId]);
  const vm = composeViewModel({ compose, action, turn, play, selectedProjectId, connected, stale, draftNonEmpty: draft.trim() !== '', memoryRepairBusy: props.memoryRepairBusy });
  const { reason, sentState, turnState, turnText, turnDisplay, foreignTurn, actionStatus, instanceId, staleOrigin, busy, disabled, editable } = vm;
  const recovery = composeRecovery({
    action, turn, attempt, selectedProjectId, instanceId: currentInstanceId,
    playStatus: play?.status ?? null, connected, stale, busy
  });

  const newRequestId = (): string => {
    const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
    if (c !== undefined && typeof c.randomUUID === 'function') return c.randomUUID();
    return `p-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  };

  const startPlayVersion = (versionId: string | null): void => {
    if (selectedProjectId === null || versionId === null || typeof controller.openPlay !== 'function') return;
    setHandlerError(null);
    void controller.openPlay({ projectId: selectedProjectId, versionId, requestId: newRequestId() }).catch(() => setHandlerError('open'));
  };
  const startPlay = (): void => {
    // 已关闭的同一实例优先按 play.versionId 恢复（保留旧实例恢复身份）；否则只打开显式主目标。
    const versionId = play?.projectId === selectedProjectId && ['closed', 'close-unconfirmed'].includes(play.status)
      ? play.versionId : openVersionId;
    startPlayVersion(versionId);
  };

  const closePlay = (): void => {
    if (selectedProjectId === null || instanceId === null || typeof controller.closePlay !== 'function') return;
    setHandlerError(null);
    void controller.closePlay({ projectId: selectedProjectId, instanceId, requestId: newRequestId() }).catch(() => setHandlerError('close'));
  };

  /**
   * 把一次 submit 的结果归入本组件的失败尝试记录：
   * - ok：清空（replay 也清空——正文由 normal read 给出）；
   * - error+commit:none：保存为“可原样重试”；
   * - unknown：保存为“必须先读”；
   * - 其它（rejected/unavailable/无 action）：清空，不提供重试。
   */
  const consumeAction = (after: CreatorPanelState, request: { projectId: string; instanceId: string; requestId: string; text: string }, clearDraftOnOk: boolean): void => {
    const result = after.action ?? null;
    if (result === null) { rememberAttempt(null); return; }
    if (result.status === 'ok') {
      if (clearDraftOnOk) {
        if (typeof controller.applyDraftSet === 'function') {
          if (typeof controller.getDraft !== 'function' || controller.getDraft() === request.text) controller.applyDraftSet('');
        } else setDraft('');
      }
      rememberAttempt(null);
      return;
    }
    if (result.status === 'error' && result.diagnostic !== undefined && result.diagnostic !== null
      && result.diagnostic.commit === 'none') {
      rememberAttempt({ ...request, commit: 'none' });
      return;
    }
    if (result.status === 'unknown') { rememberAttempt({ ...request, commit: 'unknown' }); return; }
    rememberAttempt(null);
  };

  const submit = (): void => {
    // BEHAVIOR §3.3：结果 unknown 时唯一下一步是读取确认；读取返回前不允许用新 request 再发（避免绕过先读）。
    // R3-A：显式恢复得到 unknown 时同样先读；读取/确认返回前锁定普通新提交。
    if (recovery.mode === 'read' || recoveryView?.status === 'unknown') return;
    if (disabled || draft.trim() === '' || selectedProjectId === null || instanceId === null) return;
    if (typeof controller.submitText !== 'function') return;
    const request = { projectId: selectedProjectId, instanceId, requestId: newRequestId(), text: draft };
    setHandlerError(null);
    rememberAttempt({ ...request, commit: 'unknown' });
    void (async () => {
      const afterSubmit = await controller.submitText!(request).catch(() => null);
      if (afterSubmit === null) { setHandlerError('submit'); rememberAttempt(null); return; }
      consumeAction(afterSubmit, request, true);
      const turnId = afterSubmit.action !== null && typeof afterSubmit.action.turnId === 'string' ? afterSubmit.action.turnId : undefined;
      // null 以外只有成功/不确定才读同回合；确定失败有诊断，不自动覆盖。
      if (afterSubmit.action === null || (afterSubmit.action.status !== 'ok' && afterSubmit.action.status !== 'unknown')) return;
      if (typeof controller.readTurn !== 'function') return;
      await controller.readTurn({ projectId: request.projectId, instanceId: request.instanceId, requestId: request.requestId, turnId }).catch(() => setHandlerError('turn'));
    })();
  };

  /** 确定零提交（error+commit:none）或读回 absent 后：用**原请求身份与原输入**重试。 */
  const retrySameRequest = (): void => {
    const request = sameRequestRetryInput(recovery, attempt);
    if (request === null) return;
    if (typeof controller.submitText !== 'function' || selectedProjectId === null || currentInstanceId === null) return;
    setHandlerError(null);
    void (async () => {
      const afterRetry = await controller.submitText!(request).catch(() => null);
      if (afterRetry === null) { setHandlerError('submit'); return; }
      consumeAction(afterRetry, request, true);
      const action = afterRetry.action ?? null;
      const turnId = action !== null && typeof action.turnId === 'string' ? action.turnId : undefined;
      // Success/unknown only read the same turn; a definite failure never auto-reads over its diagnostic.
      if (action === null || (action.status !== 'ok' && action.status !== 'unknown')) return;
      if (typeof controller.readTurn !== 'function') return;
      await controller.readTurn({ projectId: request.projectId, instanceId: request.instanceId, requestId: request.requestId, turnId }).catch(() => setHandlerError('turn'));
    })();
  };

  /** unknown 的唯一合法下一步：先读同一 request 的权威结果（ok/absent/unavailable）。 */
  const readUnknownFirst = (): void => {
    if (recovery.requestId === null || attempt === null) return;
    if (selectedProjectId === null || currentInstanceId === null || typeof controller.readTurn !== 'function') return;
    setHandlerError(null);
    void controller.readTurn({ projectId: attempt.projectId, instanceId: attempt.instanceId, requestId: attempt.requestId }).catch(() => setHandlerError('turn'));
  };

  const requestRecovery = (): void => {
    const requestId = recoveryRequestId.trim();
    if (requestId === '' || selectedProjectId === null || currentInstanceId === null
      || typeof controller.recoverFailedRequest !== 'function') return;
    setHandlerError(null);
    void controller.recoverFailedRequest({ projectId: selectedProjectId, instanceId: currentInstanceId, requestId })
      .then((after) => {
        const view = after.failedRecovery ?? null;
        if (view === null || view.status !== 'committed' || typeof controller.readTurn !== 'function') return;
        void controller.readTurn({ projectId: view.projectId, instanceId: view.instanceId, requestId: view.requestId })
          .catch(() => setHandlerError('turn'));
      })
      .catch(() => setHandlerError('recovery'));
  };

  /** none（封存 attempt 证明零提交）：只复用该 requestId + 封存原文，不生成新请求。 */
  const retryRecoveredRequest = (): void => {
    const view = recoveryView;
    if (view === null || view.status !== 'none' || typeof view.input !== 'string' || view.input.trim() === '') return;
    if (selectedProjectId === null || currentInstanceId === null || typeof controller.submitText !== 'function') return;
    const request = { projectId: view.projectId, instanceId: view.instanceId, requestId: view.requestId, text: view.input };
    setHandlerError(null);
    rememberAttempt({ ...request, commit: 'none' });
    void (async () => {
      const afterRetry = await controller.submitText!(request).catch(() => null);
      if (afterRetry === null) { setHandlerError('submit'); return; }
      consumeAction(afterRetry, request, false);
      const action = afterRetry.action ?? null;
      const turnId = action !== null && typeof action.turnId === 'string' ? action.turnId : undefined;
      if (action === null || (action.status !== 'ok' && action.status !== 'unknown')) return;
      if (typeof controller.readTurn !== 'function') return;
      await controller.readTurn({ projectId: request.projectId, instanceId: request.instanceId, requestId: request.requestId, turnId }).catch(() => setHandlerError('turn'));
    })();
  };

  /** unknown 的唯一下一步：读同一 request；读回 absent 后再取一次封存原文供重试。 */
  const readRecoveredRequest = (): void => {
    const view = recoveryView;
    if (view === null || typeof controller.readTurn !== 'function') return;
    setHandlerError(null);
    void (async () => {
      const after = await controller.readTurn!({ projectId: view.projectId, instanceId: view.instanceId, requestId: view.requestId })
        .catch(() => null);
      if (after === null || typeof controller.recoverFailedRequest !== 'function') return;
      // Read-back body or authoritative absence both resolve the unknown state: re-read the
      // fixed recovery DTO so the panel converges to committed or to the sealed-input retry.
      if (after.turn?.status !== 'ok' && after.turn?.status !== 'absent') return;
      await controller.recoverFailedRequest({ projectId: view.projectId, instanceId: view.instanceId, requestId: view.requestId })
        .catch(() => setHandlerError('recovery'));
    })();
  };

  const reloadTurn = (): void => {
    if (selectedProjectId === null || instanceId === null || typeof controller.readTurn !== 'function') return;
    const requestId = action !== null && typeof action.requestId === 'string' ? action.requestId : newRequestId();
    setHandlerError(null);
    void controller.readTurn({ projectId: selectedProjectId, instanceId, requestId }).catch(() => setHandlerError('turn'));
  };

  const traceParts: string[] = [];
  if (action !== null && action.requestId !== null) traceParts.push(t('panel.composeRequest', { id: action.requestId.slice(-6) }));
  if (action !== null && action.replayed === true) traceParts.push(t('panel.composeReplayed'));
  if (action !== null && Number.isSafeInteger(action.version)) traceParts.push(t('panel.composeVersion', { version: String(action.version) }));
  if (turnState === 'none') traceParts.push(t('panel.composeNoResult'));
  const retryable = recovery.mode === 'retry' || recovery.mode === 'absent-retry';
  const lifecyclePending = play?.status === 'opening' || play?.status === 'closing';
  const describedById = disabled && reason === 'busy' && lifecyclePending ? 'creator-panel-play-lifecycle-pending'
    : disabled ? 'creator-panel-compose-reason'
    : retryable ? 'creator-panel-compose-not-committed'
      : recovery.mode === 'read' ? 'creator-panel-compose-recover-read-first'
        : actionStatus === 'unknown' ? 'creator-panel-compose-recover-reload'
          : actionStatus === 'rejected' ? 'creator-panel-compose-recover-input'
            : actionStatus === 'unavailable' ? 'creator-panel-compose-recover-upstream'
              : 'creator-panel-compose-action-note';
  const showDiagnostic = action !== null && action.diagnostic !== undefined && action.diagnostic !== null
    && (actionStatus === 'unavailable' || actionStatus === 'error' || actionStatus === 'unknown');
  return (
    <div
      data-region="creator-panel-compose"
      data-compose={compose?.status ?? 'unsupported'}
      data-disabled-reason={reason}
      data-stale={stale ? 'true' : 'false'}
      data-stale-origin={staleOrigin}
      aria-busy={busy ? 'true' : 'false'}
    >
      <p>{t('panel.compose')}</p>
      <label htmlFor="creator-panel-compose-input">{t('panel.composeDraft')}</label>
      <textarea
        id="creator-panel-compose-input"
        aria-describedby={describedById}
        aria-invalid={actionStatus === 'rejected' ? 'true' : undefined}
        rows={3}
        disabled={!editable}
        value={draft}
        onChange={(event) => {
          const next = event.target.value;
          if (typeof controller.applyDraftSet === 'function') controller.applyDraftSet(next); else setDraft(next);
        }}
        style={{ width: '100%', overflowWrap: 'anywhere' }}
      />
      <button type="button" disabled={disabled || draft.trim() === '' || recovery.mode === 'read' || recoveryView?.status === 'unknown'} data-action="submit-turn" aria-describedby={describedById} onClick={submit}>
        {t('panel.composeSubmit')}
      </button>
      {instanceId === null && reason === 'no-instance' && typeof controller.openPlay === 'function' && (
        <>
          <button type="button" data-action="open-play" data-open-version-id={openVersionId ?? ''}
            disabled={busy || selectedProjectId === null || openVersionId === null} onClick={startPlay}>
            {t('panel.composeStartPlay')}
          </button>
          {openGeneration !== null && openVersionId !== null && (
            <p data-hint="open-generated-version">{t('panel.openGeneratedVersionHint', { id: openGeneration.versionId })}</p>
          )}
          {generatedOpenBlocked && (
            <p data-hint={openGeneration.status === 'unapproved' ? 'open-generated-unapproved' : 'open-generated-unknown'}>
              {t(openGeneration.status === 'unapproved' ? 'panel.openGeneratedUnapproved' : 'panel.openGeneratedUnknown')}
            </p>
          )}
          {openVersionId === null && openVersionOptions.length > 0 && (
            <p data-hint="open-version-boundary">{t('panel.openVersionBoundary')}</p>
          )}
          {openVersionOptions.length > 0 && (
            <div data-region="explicit-open-versions">
              <p>{t('panel.openOtherVersions')}</p>
              <ul>
                {openVersionOptions.map((version) => (
                  <li key={version.versionId} data-open-version-id={version.versionId}>
                    <button type="button" data-action="open-version" data-version-id={version.versionId}
                      disabled={busy || stale || !connected}
                      onClick={() => startPlayVersion(version.versionId)}>
                      {t('panel.openVersion', { id: version.versionId })}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
      {instanceId !== null && (play?.status === 'ok' || play?.status === 'close-unconfirmed') && typeof controller.closePlay === 'function' && (
        <button type="button" data-action="close-play" disabled={busy || stale || !connected} onClick={closePlay}>
          {t(play.status === 'close-unconfirmed' ? 'panel.composeRetryClose' : 'panel.composeClosePlay')}
        </button>
      )}
      {instanceId !== null && (play?.status === 'closed' || play?.status === 'close-unconfirmed') && typeof controller.openPlay === 'function' && (
        <button type="button" data-action="restore-play" disabled={busy || stale || !connected} onClick={startPlay}>
          {t('panel.composeRestorePlay')}
        </button>
      )}
      {lifecyclePending && <p id="creator-panel-play-lifecycle-pending" data-hint="play-lifecycle-pending">{t(play.status === 'closing' ? 'panel.composeClosing' : 'panel.composeOpening')}</p>}
      {disabled && !(reason === 'busy' && lifecyclePending) && <p id="creator-panel-compose-reason" data-hint="compose-reason">{t(vm.reasonKey)}</p>}
      {staleOrigin === 'retained' && disabled && <p data-hint="compose-retained">{t('panel.composeStaleRetained')}</p>}
      {retryable && (
        <>
          <p id="creator-panel-compose-not-committed" data-hint="compose-not-committed" data-commit="none">
            {recovery.mode === 'absent-retry' ? t('panel.composeReadAbsent') : t('panel.composeNotCommitted')}
          </p>
          <button
            type="button"
            data-action="retry-same-request"
            data-request-id={recovery.requestId ?? ''}
            disabled={busy}
            aria-describedby="creator-panel-compose-not-committed"
            onClick={retrySameRequest}
          >
            {t('panel.composeRetrySameRequest')}
          </button>
          <p data-hint="compose-retry-hint">
            {t('panel.composeRetrySameRequestHint', { id: (recovery.requestId ?? '').slice(-6) })}
          </p>
        </>
      )}
      {recovery.mode === 'read' && (
        <>
          <p id="creator-panel-compose-recover-read-first" data-hint="compose-recover-read-first">
            {t('panel.composeReadFirstHint')}
          </p>
          <button type="button" data-action="read-turn-first" disabled={busy} onClick={readUnknownFirst}>
            {t('panel.composeReadFirst')}
          </button>
        </>
      )}
      {recovery.mode === 'recovered' && (
        <p data-hint="compose-read-committed">{t('panel.composeReadCommitted')}</p>
      )}
      {actionStatus === 'unknown' && <p id="creator-panel-compose-recover-reload" data-hint="compose-recover-reload">{t('panel.composeRecoverReload')}</p>}
      {actionStatus === 'rejected' && <p id="creator-panel-compose-recover-input" data-hint="compose-recover-input">{t('panel.composeRecoverInput')}</p>}
      {actionStatus === 'unavailable' && <p id="creator-panel-compose-recover-upstream" data-hint="compose-recover-upstream">{t('panel.composeRecoverUpstream')}</p>}
      {(retryable || showDiagnostic) && action !== null && (
        <p
          data-hint="compose-failure-identity"
          data-project-id={action.projectId}
          data-instance-id={action.instanceId ?? ''}
          data-request-id={action.requestId ?? ''}
        >
          {t('panel.composeFailureIdentity', {
            project: action.projectId.slice(-6),
            instance: (action.instanceId ?? '').slice(-6) || '—',
            request: (action.requestId ?? '').slice(-6)
          })}
        </p>
      )}
      {showDiagnostic && (
        <p id="creator-panel-compose-diagnostic" data-hint="compose-diagnostic" data-commit={action!.diagnostic!.commit}>
          {action!.diagnostic!.stage} · {action!.diagnostic!.code}{action!.diagnostic!.at === undefined ? "" : ` · ${action!.diagnostic!.at}`}
        </p>
      )}
      {actionStatus !== null && <p data-sent-state={sentState}>{t(vm.sentKey)}</p>}
      {handlerError !== null && <p data-hint="compose-handler-error">{t(`panel.composeHandlerError.${handlerError}`)}</p>}
      {vm.traceParts.length > 0 && (
        <p data-hint="compose-trace" data-request-id={action === null ? '' : action.requestId ?? ''}>
          {vm.traceParts.join(' · ')}
        </p>
      )}
      <div data-region="creator-panel-turn" data-turn-state={turnState}>
        <p>{t('panel.composeResult')}</p>
        {turnState === 'body' && (turnDisplay ?? turnText) !== null && (
          <p data-hint="compose-display" style={{ overflowWrap: 'anywhere', whiteSpace: 'pre-wrap' }}>{turnDisplay ?? turnText}</p>
        )}
        {turnState === 'failed' && <p>{t('panel.turnUnavailable')}</p>}
        {turnState === 'absent' && <p data-hint="compose-turn-absent">{t('panel.turnAbsent')}</p>}
        {foreignTurn && <p data-hint="compose-foreign-turn">{t('panel.turnForeignIgnored')}</p>}
        {turnState === 'body' && <p data-hint="compose-not-saved">{t('panel.composeNotSaved')}</p>}
      </div>
      {instanceId !== null && (
        <button type="button" data-action="reload-turn" onClick={reloadTurn}>
          {t('panel.composeReloadTurn')}
        </button>
      )}
      {instanceId !== null && (
        <div data-region="creator-panel-recovery" data-recovery-status={recoveryView?.status ?? 'idle'}>
          <p>{t('panel.recoveryTitle')}</p>
          <label htmlFor="creator-panel-recovery-request-id">{t('panel.recoveryRequestId')}</label>
          <input
            id="creator-panel-recovery-request-id"
            data-input="failed-request-id"
            type="text"
            value={recoveryRequestId}
            placeholder={t('panel.recoveryRequestPlaceholder')}
            disabled={!editable}
            onChange={(event) => setRecoveryRequestId(event.target.value)}
            style={{ width: '100%' }}
          />
          <button
            type="button"
            data-action="recover-failed-request"
            disabled={busy || recoveryRequestId.trim() === '' || recoveryView?.status === 'loading'
              || typeof controller.recoverFailedRequest !== 'function'}
            onClick={requestRecovery}
          >
            {t('panel.recoveryRun')}
          </button>
          {recoveryView?.status === 'loading' && <p data-hint="recovery-loading">{t('panel.recoveryBusy')}</p>}
          {recoveryView?.status === 'rejected' && (
            <p data-hint="recovery-rejected" data-code={recoveryView.code ?? ''}>
              {t('panel.recoveryRejected', { code: recoveryView.code ?? '' })}
            </p>
          )}
          {recoveryView?.status === 'unavailable' && <p data-hint="recovery-unavailable">{t('panel.recoveryUnavailable')}</p>}
          {recoveryView?.status === 'none' && (
            <>
              <p data-hint="recovery-none">{t('panel.recoveryNone')}</p>
              <p data-hint="recovery-original-label">{t('panel.recoveryOriginalInput')}</p>
              <p data-hint="recovery-original-input" style={{ overflowWrap: 'anywhere', whiteSpace: 'pre-wrap' }}>{recoveryView.input}</p>
              <p data-hint="recovery-identity" data-project-id={recoveryView.projectId}
                data-instance-id={recoveryView.instanceId} data-request-id={recoveryView.requestId}>
                {t('panel.recoveryHint', {
                  project: recoveryView.projectId.slice(-6),
                  instance: recoveryView.instanceId.slice(-6),
                  request: recoveryView.requestId.slice(-6)
                })}
              </p>
              <button type="button" data-action="retry-recovered-request" data-request-id={recoveryView.requestId}
                disabled={busy} onClick={retryRecoveredRequest}>
                {t('panel.recoveryRetry')}
              </button>
            </>
          )}
          {recoveryView?.status === 'committed' && <p data-hint="recovery-committed">{t('panel.recoveryCommitted')}</p>}
          {recoveryView?.status === 'unknown' && (
            <>
              <p data-hint="recovery-unknown">{t('panel.recoveryUnknown')}</p>
              <button type="button" data-action="read-recovered-request" disabled={busy} onClick={readRecoveredRequest}>
                {t('panel.recoveryRead')}
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
function HandoffFacts(props: {
  handoff: CreatorPanelHandoff | null;
  code: string | null;
  stale: boolean;
  t: Translate;
}) {
  const { handoff, code, stale, t } = props;
  if (handoff === null && code === null) return null;
  if (handoff === null) {
    return (
      <div data-region="creator-panel-handoff" data-handoff="unavailable" data-stale={stale ? 'true' : 'false'}>
        <p>{t('panel.handoffUnavailable')}</p>
      </div>
    );
  }
  const statusKey = HANDOFF_STATUS_KEY[handoff.status] ?? 'panel.handoffStatus.invalid';
  return (
    <div
      data-region="creator-panel-handoff"
      data-handoff={handoff.status}
      data-handoff-reason={handoff.reason}
      data-runtime-verified={handoff.runtimeVerified ? 'true' : 'false'}
      data-storage-verified={handoff.storageVerified ? 'true' : 'false'}
      data-stale={stale ? 'true' : 'false'}
    >
      <p>{t('panel.handoff')}</p>
      <p data-handoff-status={handoff.status}>{t(statusKey)}</p>
      {handoff.status === 'unconfirmed' && (
        <p data-hint="handoff-reason">
          {t(handoff.reason === 'NO_VERSION_DIRECTORY' ? 'panel.handoffReason.noVersionDirectory'
            : handoff.reason === 'NO_CONFIRMED_CANDIDATE' ? 'panel.handoffReason.noConfirmedCandidate'
              : handoff.reason === 'VERSION_SOURCE_UNKNOWN' ? 'panel.handoffReason.versionSourceUnknown'
                : 'panel.handoffReason.other')}
        </p>
      )}
      {handoff.status === 'version-runnable' && <p data-hint="handoff-runnable-note">{t('panel.handoffVersionRunnableNote')}</p>}
      <p data-hint="handoff-unverified">{t('panel.handoffUnverified')}</p>
      {handoff.status !== 'unconfirmed' && handoff.currentMatchesConfirmed === false && handoff.confirmedCandidateSha256 === null && (
        <p data-hint="handoff-never-confirmed">{t('panel.handoffNeverConfirmed')}</p>
      )}
      {handoff.status !== 'unconfirmed' && handoff.currentMatchesConfirmed === false && handoff.confirmedCandidateSha256 !== null && (
        <p data-hint="handoff-current-unconfirmed">{t('panel.handoffCurrentUnconfirmed')}</p>
      )}
      {handoff.versions.length > 0 && (
        <div data-handoff-versions="true">
          <p>{t('panel.handoffVersions')}</p>
          <ul>
            {handoff.versions.map((version) => (
              <li key={version.versionId} data-handoff-version-id={version.versionId} style={{ overflowWrap: 'anywhere' }}>
                {t('panel.versionId', { id: version.versionId })}
                {' · '}
                {t(VERSION_STATUS_KEY[version.status] ?? 'panel.versionStatusUnknown')}
                {version.immutable ? ` · ${t('panel.handoffImmutable')}` : ''}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function boundStateText(value: unknown): string {
  if (typeof value === 'string') return value;
  try {
    const text = JSON.stringify(value);
    return text === undefined ? String(value) : text;
  } catch { return String(value); }
}

function BoundStateSection({ state, t }: { state: CreatorPanelBoundState; t: Translate }) {
  const [query, setQuery] = useState('');
  if (state.status !== 'ready') {
    return (
      <p data-bound-state-unavailable={state.code ?? 'STATE_READ_FAILED'}>
        {t('panel.boundStateUnavailable', { code: state.code ?? 'STATE_READ_FAILED' })}
      </p>
    );
  }
  const fields = state.fields ?? [];
  const needle = query.trim().toLocaleLowerCase();
  const visible = needle === '' ? fields : fields.filter((field) =>
    field.path.toLocaleLowerCase().includes(needle) || boundStateText(field.value).toLocaleLowerCase().includes(needle));
  return (
    <details data-bound-state="true" data-bound-state-fingerprint={state.stateFingerprint ?? ''}>
      <summary>{t('panel.boundState')}</summary>
      <p data-bound-state-hint="true">{t('panel.boundStateHint', { count: String(state.fieldCount) })}</p>
      <p data-bound-state-identity="true">{t('panel.boundStateIdentity', {
        requestId: state.requestId, turnId: state.turnId ?? '—', version: String(state.version),
        templateId: state.templateId ?? '—', fingerprint: (state.stateFingerprint ?? '').slice(0, 12)
      })}</p>
      <label>
        {t('panel.boundStateSearch')}
        <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} />
      </label>
      {visible.length === 0 ? <p role="status">{t('panel.boundStateEmptySearch')}</p> : (
        <table data-bound-state-fields={String(state.fieldCount)}>
          <thead><tr><th scope="col">{t('panel.boundStatePath')}</th><th scope="col">{t('panel.boundStateType')}</th><th scope="col">{t('panel.boundStateValue')}</th></tr></thead>
          <tbody>
            {visible.map((field) => (
              <tr key={field.path} data-bound-state-path={field.path}>
                <th scope="row"><code>{field.path}</code></th>
                <td><code>{field.type}</code></td>
                <td><code>{boundStateText(field.value)}</code></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </details>
  );
}

/** 同会话玩家状态：只渲染窄投影；不可用时不降级为初态。 */
function PlayerStateSection({ state, t }: { state: CreatorPanelPlayerState; t: Translate }) {
  if (state.status !== 'ready' || state.projection === null || state.visibleKeys.length === 0) {
    return (
      <section data-region="creator-panel-player-state" data-player-status="unavailable" data-player-code={state.code ?? 'STATE_UNAVAILABLE'}>
        <h4>{t('panel.playerState')}</h4>
        <p role="status">{t('panel.playerStateUnavailable', { code: state.code ?? 'STATE_UNAVAILABLE' })}</p>
      </section>
    );
  }
  const rows = state.visibleKeys.map((key) => ({ key, value: state.projection?.[key] })).filter((row) => row.value !== undefined);
  return (
    <section data-region="creator-panel-player-state" data-player-status="ready" data-player-mode={state.mode}
      data-player-source={state.source} data-player-version={state.version === null ? '' : String(state.version)}
      data-player-store-version={state.storeVersion === null ? '' : String(state.storeVersion)}>
      <h4>{t('panel.playerState')}</h4>
      <p>{t('panel.playerStateReady', { mode: state.mode, source: state.source })}</p>
      <table data-player-projection="true" style={{ borderCollapse: 'collapse', fontSize: '0.9em', minWidth: 0, maxWidth: '100%' }}>
        <thead><tr><th style={{ textAlign: 'left', paddingRight: '0.75em' }}>{t('panel.playerStateField')}</th><th style={{ textAlign: 'left' }}>{t('panel.playerStateValue')}</th></tr></thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key} data-player-key={row.key}>
              <td style={{ verticalAlign: 'top', paddingRight: '0.75em', wordBreak: 'break-word' }}>{row.key}</td>
              <td style={{ wordBreak: 'break-word', overflowWrap: 'anywhere', whiteSpace: 'pre-wrap' }}>{renderPlayerStateValue(row.value)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p data-player-visible-keys={state.visibleKeys.join(',')}>{t('panel.playerStateKeys', { keys: state.visibleKeys.join(', ') })}</p>
    </section>
  );
}
function renderPlayerStateValue(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value === null || typeof value === 'number' || typeof value === 'boolean') return String(value);
  try { return JSON.stringify(value); } catch { return '[unrenderable]'; }
}

/** 已绑定产品会话的只读块：只渲染服务已返回的窄 DTO，不提供路径/审批/发送入口。 */
function BoundSessionSection({ bound, onSelect, onRepair, memoryRepair, connected, busy, t }: {
  bound: CreatorPanelBoundSession;
  onSelect?: (requestId: string) => void;
  onRepair?: (instanceId: string, requestId: string) => void;
  memoryRepair?: CreatorPanelState['memoryRepair'];
  connected: boolean;
  busy: boolean;
  t: Translate;
}) {
  const selectedRequestId = bound.status === 'ready' && bound.selected !== null ? bound.selected.requestId : null;
  const selectionDisabled = onSelect === undefined || !connected || busy;
  const longTextStyle = { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', wordBreak: 'break-word', minWidth: 0, maxWidth: '100%' } as const;
  const identityStyle = { minWidth: 0, maxWidth: '100%', overflowWrap: 'anywhere' } as const;
  const selectButtonStyle = { minWidth: 0, maxWidth: '100%', overflowWrap: 'anywhere', textAlign: 'left' } as const;
  const requestList = bound.requests.map((item) => {
    const current = item.requestId === selectedRequestId;
    return (
      <li key={item.requestId}>
        <button type="button" data-bound-request-id={item.requestId} aria-current={current ? 'true' : undefined}
          disabled={selectionDisabled} style={selectButtonStyle} onClick={() => onSelect?.(item.requestId)}>
          {t('panel.boundSelect', { id: item.requestId })}
        </button>
      </li>
    );
  });
  if (bound.status !== 'ready') {
    const key = bound.status === 'closed' ? 'panel.boundClosed'
      : bound.status === 'empty' ? 'panel.boundEmpty' : 'panel.boundUnavailable';
    return (
      <div data-region="creator-panel-bound-session" data-bound-status={bound.status} style={identityStyle}>
        <p role="status">{t(key)}</p>
        {bound.status === 'empty' && bound.requests.length > 0 && (
          <ul data-bound-requests="true">{requestList}</ul>
        )}
        {bound.playerState !== undefined && <PlayerStateSection state={bound.playerState} t={t} />}
      </div>
    );
  }
  const selected = bound.selected;
  return (
    <div data-region="creator-panel-bound-session" data-bound-status="ready" style={identityStyle}>
      <h3>{t('panel.boundTitle')}</h3>
      {bound.instanceId !== null && <p data-bound-instance={bound.instanceId} style={identityStyle}>{t('panel.boundInstance', { id: bound.instanceId })}</p>}
      {bound.packageDigest !== null && <p data-bound-package={bound.packageDigest} style={identityStyle}>{t('panel.boundPackage', { digest: bound.packageDigest })}</p>}
      {bound.version !== null && <p data-bound-version={String(bound.version)}>{t('panel.boundVersion', { version: String(bound.version) })}</p>}
      <p data-bound-request-count={String(bound.requestCount)}>{t('panel.boundRequests', { count: String(bound.requestCount) })}</p>
      <ul data-bound-requests="true">{requestList}</ul>
      {selected === null ? <p>{t('panel.boundNoSelection')}</p> : (
        <div data-bound-selected={selected.requestId} style={identityStyle}>
          <h4>{t('panel.boundRaw')}</h4>
          <pre data-bound-raw="true" style={longTextStyle}>{selected.rawText}</pre>
          <details data-bound-derived-section="display">
            <summary>{t('panel.boundDisplay')}</summary>
            <pre data-bound-display="true" style={longTextStyle}>{JSON.stringify(selected.display, null, 2)}</pre>
          </details>
          <details data-bound-derived-section="variable">
            <summary>{t('panel.boundVariable')}</summary>
            <pre data-bound-variable="true" style={longTextStyle}>{JSON.stringify(selected.variable, null, 2)}</pre>
          </details>
          <p data-bound-derived="true">{t('panel.boundDerived')}</p>
          {selected.stateView !== undefined && <BoundStateSection state={selected.stateView} t={t} />}
        </div>
      )}
      {bound.playerState !== undefined && <PlayerStateSection state={bound.playerState} t={t} />}
      {selected !== null && bound.instanceId !== null && onRepair !== undefined && (
        <div data-region="creator-panel-memory-repair">
          <p>记忆修复会为本回合整理并保存公共记忆，可能调用模型；人物行动不会重复提交。</p>
          <button type="button" data-action="repair-bound-memory" disabled={!connected || busy || selected.version !== bound.version || memoryRepair?.status === 'busy'}
            onClick={() => onRepair(bound.instanceId!, selected.requestId)}>修复本回合记忆</button>
          {memoryRepair?.instanceId === bound.instanceId && memoryRepair?.requestId === selected.requestId && (
            <p role="status" data-memory-repair-status={memoryRepair.status}>{memoryRepair.status === 'saved' ? '本回合记忆已保存。'
              : memoryRepair.status === 'busy' ? '正在修复本回合记忆…'
              : memoryRepair.status === 'failed' ? '本回合记忆修复失败；已提交的世界结果仍保留。'
              : '记忆修复结果未确认；已提交的世界结果仍保留。'}</p>
          )}
        </div>
      )}
    </div>
  );
}

/** 主面板体：全部事实来自 controller 快照，组件自身不发起任何调用。 */
/** 观察快照序号：同一页面内单调递增，便于观察方去重与排序。 */
let observationSequence = 0;


/** 作者工作台只读条件预览：仅十 key/状态/原因；不显示私有 projection/evidence。 */
function ConditionPreviewSection(props: { preview: any }) {
  const preview = props.preview;
  if (preview === null || preview === undefined) return null;
  if (preview.status === 'unavailable') {
    return (
      <section data-region="author-condition-preview" data-condition-status="unavailable" data-condition-code={String(preview.code ?? '')}>
        <h5>条件预览（只读）</h5>
        <p role="status">未获条件输入 / 预览不可用（{String(preview.code ?? 'unknown')}）</p>
      </section>
    );
  }
  if (preview.status !== 'ready' || !Array.isArray(preview.fields)) return null;
  const counts = preview.counts ?? { visible: 0, hidden: 0, unknown: 0 };
  const label = (value: string): string => value === 'visible' ? '可见' : value === 'hidden' ? '隐藏' : '未知';
  return (
    <section data-region="author-condition-preview" data-condition-status="ready" data-condition-input={String(preview.inputOutcome ?? '')}>
      <h5>条件预览（只读）</h5>
      <p data-condition-counts>可见 {String(counts.visible)} / 隐藏 {String(counts.hidden)} / 未知 {String(counts.unknown)}</p>
      <table data-condition-table style={{ borderCollapse: 'collapse', fontSize: '0.85em' }}>
        <thead><tr><th style={{ textAlign: 'left', paddingRight: '0.75em' }}>字段</th><th style={{ textAlign: 'left', paddingRight: '0.75em' }}>状态</th><th style={{ textAlign: 'left' }}>原因</th></tr></thead>
        <tbody>
          {preview.fields.map((field: any) => (
            <tr key={field.key} data-condition-key={field.key} data-condition-state={field.state}>
              <td>{field.key}</td><td>{label(field.state)}</td><td>{field.reason}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {preview.inputOutcome === 'unknown' && <p data-hint="condition-unknown">未获可信条件输入，保持未知</p>}
    </section>
  );
}

function AuthorWorkbenchSection(props: { workbench: any; checkpoint: any; connected: boolean; busy: boolean; controller: ControllerLike; t: Translate; handoff?: CreatorPanelHandoff | null; detail?: CreatorPanelProjectRow | null }) {
  const { workbench, checkpoint, connected, busy, controller, t, handoff, detail } = props;
  const [mode, setMode] = useState<'author' | 'preserve'>('author');
  const [authorInput, setAuthorInput] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [values, setValues] = useState<Record<string, any>>({});
  const [reason, setReason] = useState('');
  const [dirty, setDirty] = useState(true);
  const [localBusy, setLocalBusy] = useState(false);
  const [invalid, setInvalid] = useState<string | null>(null);
  // R9: one explicit request identity for the prepare -> build pair; never auto-generated per render.
  const [generationRequestId, setGenerationRequestId] = useState<string | null>(null);
  const ready = workbench !== null && workbench !== undefined && workbench.status === 'ready' && workbench.data?.state;
  const state = ready ? workbench.data.state : null;
  const conditionPreview = ready ? (workbench.data.conditionPreview ?? null) : null;
  const proposal = state?.proposal ?? null;
  const registry = state?.registry ?? [];
  const receipt = workbench?.receipt ?? null;
  const locked = workbench?.writeLocked === true;
  // R9: generation is offered only after the current authoritative state carries a
  // confirmed candidate for the current checkpoint. Panels send only projectId +
  // that exact five-field checkpoint + a local requestId; the workflow stays host-side.
  const generationCheckpoint = ready ? (workbench?.data?.checkpoint ?? null) : null;
  const confirmedRecords = ready && Array.isArray(state.authorRecords?.confirmed) ? state.authorRecords.confirmed : [];
  const lastConfirmed = confirmedRecords.length === 0 ? null : confirmedRecords[confirmedRecords.length - 1];
  const confirmed = lastConfirmed !== null && lastConfirmed?.candidate?.sha256 !== undefined
    && generationCheckpoint !== null
    && lastConfirmed.candidate.sha256 === generationCheckpoint.candidateSha256;
  const generation = ready ? (workbench?.generation ?? null) : null;
  const generationBusy = generation !== null && generation.phase === 'busy';
  const generationPrepared = generation !== null && generation.phase === 'prepared';
  const generationBuilt = generation !== null && generation.phase === 'built';
  // 只是按同一公开 query 的版本目录事实协调显示：优先 handoff 的同 versionId 行（含 immutable），
  // 其次详情 versions；不从 runnable 推断作者确认，也不改工作台 generation 原始事实。
  const generatedPublicVersion = generationBuilt && typeof generation?.versionId === 'string'
    ? ((handoff?.versions ?? []).find((row) => row.versionId === generation.versionId)
      ?? (detail?.versions ?? []).find((row) => row.versionId === generation.versionId)
      ?? null)
    : null;
  const requestId = (): string => {
    const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
    return c !== undefined && typeof c.randomUUID === 'function' ? c.randomUUID() : 'aw-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  };
  const run = async (fn: (() => Promise<CreatorPanelState>) | undefined): Promise<void> => {
    if (fn === undefined || localBusy || busy) return;
    setLocalBusy(true);
    try { await fn(); } finally { setLocalBusy(false); }
  };
  const toggle = (fieldId: string, checked: boolean): void => {
    if (locked) return;
    setDirty(true);
    setSelected((prev) => checked ? [...new Set([...prev, fieldId])] : prev.filter((id) => id !== fieldId));
  };
  const setField = (fieldId: string, value: any): void => {
    if (locked) return;
    setDirty(true);
    setValues((prev) => ({ ...prev, [fieldId]: value }));
  };
  const parseField = (field: any): { ok: boolean; value?: any } => {
    const raw = values[field.fieldId];
    if (field.type === 'boolean') return { ok: true, value: raw === true };
    if (field.type === 'number') {
      if (raw === '' || raw === undefined || !Number.isFinite(Number(raw))) return { ok: false };
      return { ok: true, value: Number(raw) };
    }
    if (field.type === 'string') return { ok: true, value: typeof raw === 'string' ? raw : '' };
    if (field.type === 'null') return { ok: true, value: null };
    if (field.type === 'array' || field.type === 'object') {
      if (typeof raw !== 'string' || raw.trim() === '') return { ok: false };
      try {
        const parsed = JSON.parse(raw);
        if (field.type === 'array' && !Array.isArray(parsed)) return { ok: false };
        if (field.type === 'object' && (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed))) return { ok: false };
        return { ok: true, value: parsed };
      } catch { return { ok: false }; }
    }
    return { ok: false };
  };
  const buildChanges = (): { ok: boolean; changes: any[] } => {
    const changes: any[] = [];
    for (const field of registry) {
      if (!selected.includes(field.fieldId)) continue;
      const parsed = parseField(field);
      if (!parsed.ok) return { ok: false, changes: [] };
      changes.push({ op: 'set-value', fieldId: field.fieldId, value: parsed.value });
    }
    if (mode === 'author' && (changes.length === 0 || changes.length !== selected.length)) return { ok: false, changes: [] };
    return { ok: true, changes: mode === 'preserve' ? [] : changes };
  };
  const submitProposal = (): void => {
    if (state === null || !connected || locked || authorInput === '') return;
    const built = buildChanges();
    if (!built.ok) { setInvalid(t('panel.authorInvalid')); return; }
    setInvalid(null);
    if (proposal !== null) {
      void run(controller.authorRevise === undefined ? undefined : () => controller.authorRevise!({ binding: proposal.binding, changes: built.changes }));
    } else {
      const input = { projectId: state.projectId, mode, authorInput, targetSelection: mode === 'author' ? selected : [], changes: built.changes };
      void run(controller.authorPropose === undefined ? undefined : () => controller.authorPropose!(input));
    }
    setDirty(false);
  };
  const confirm = (): void => {
    if (proposal === null || dirty || locked || localBusy || busy) return;
    void (async () => {
      await run(controller.authorConfirm === undefined ? undefined : () => controller.authorConfirm!(requestId()));
      await run(controller.authorWorkbenchGetState === undefined ? undefined : () => controller.authorWorkbenchGetState!());
    })();
  };
  const enter = (): void => {
    if (checkpoint === null || checkpoint === undefined) return;
    void run(controller.enterAuthorWorkbench === undefined ? undefined : () => controller.enterAuthorWorkbench!(checkpoint));
  };
  const prepareGeneration = (): void => {
    if (!confirmed || generationCheckpoint === null || localBusy || busy || locked || generationBusy) return;
    if (typeof controller.prepareNativeGeneration !== 'function') return;
    const id = requestId();
    setGenerationRequestId(id);
    void run(() => controller.prepareNativeGeneration!({ projectId: state.projectId, checkpoint: generationCheckpoint, requestId: id }));
  };
  const buildGeneration = (): void => {
    if (!generationPrepared || generationRequestId === null || generationCheckpoint === null
      || localBusy || busy || locked || generationBusy) return;
    if (typeof controller.buildNativeGeneration !== 'function') return;
    void run(() => controller.buildNativeGeneration!({ projectId: state.projectId, checkpoint: generationCheckpoint, requestId: generationRequestId }));
  };
  if (!connected) return null;
  if (workbench === null || workbench === undefined || workbench.status === 'closed') {
    return (
      <section data-region="creator-panel-author" data-author-status="idle">
        <h4>{t('panel.authorWorkbench')}</h4>
        <button type="button" data-action="enter-author" disabled={busy || checkpoint === null || checkpoint === undefined} onClick={enter}>
          {t('panel.authorEnter')}
        </button>
        <p data-hint="author-enter-hint">{t('panel.authorEnterHint')}</p>
      </section>
    );
  }
  if (workbench.status === 'busy') return <section data-region="creator-panel-author" data-author-status="busy"><p>{t('panel.authorBusy')}</p></section>;
  if (workbench.status === 'error' || workbench.status === 'unavailable') {
    const errorReceipt = workbench.receipt ?? null;
    return (
      <section data-region="creator-panel-author" data-author-status="error" data-author-code={workbench.code ?? ''}>
        <p>{t('panel.authorFailed')}</p>
        {errorReceipt !== null && (
          <div data-region="author-receipt" data-receipt-status={errorReceipt.status}>
            <p>{errorReceipt.status === 'committed' ? t('panel.authorReceiptCommitted') : t('panel.authorReceiptUnknown')}</p>
            <button type="button" data-action="reload-author" disabled={busy || localBusy}
              onClick={() => { void run(controller.authorWorkbenchGetState); }}>{t('panel.authorReload')}</button>
            <button type="button" data-action="reconcile-author" disabled={busy || localBusy}
              onClick={() => { void run(controller.authorReconcile); }}>{t('panel.authorReconcile')}</button>
          </div>
        )}
        <button type="button" data-action="enter-author" disabled={busy} onClick={enter}>{t('panel.authorEnter')}</button>
      </section>
    );
  }
  if (!ready) return null;
  return (
    <section data-region="creator-panel-author" data-author-status="ready" data-author-project={state.projectId}>
      <h4>{t('panel.authorWorkbench')}</h4>
      <p data-fact="author-checkpoint">sequence:{String(state.checkpoint.sequence)} version:{String(state.version)}</p>
      <ConditionPreviewSection preview={conditionPreview} />
      {locked && <p role="alert" data-hint="author-write-locked">{t('panel.authorLocked')}</p>}
      <label>{t('panel.authorMode')}
        <select value={mode} disabled={locked || proposal !== null} onChange={(event) => { setMode(event.target.value as 'author' | 'preserve'); setDirty(true); }}>
          <option value="author">{t('panel.authorModeAuthor')}</option>
          <option value="preserve">{t('panel.authorModePreserve')}</option>
        </select>
      </label>
      <label>{t('panel.authorInput')}
        <textarea value={authorInput} disabled={locked || proposal !== null} onChange={(event) => { setAuthorInput(event.target.value); setDirty(true); }} rows={3} />
      </label>
      {mode === 'author' && (
        <div data-region="author-fields">
          {registry.map((field: any) => {
            const editable = !locked && field.consumer?.status === 'verified' && Array.isArray(field.operations) && field.operations.includes('set-value');
            return (
              <label key={field.fieldId} data-field-id={field.fieldId} data-field-type={field.type}>
                <input type="checkbox" disabled={!editable || proposal !== null} checked={selected.includes(field.fieldId)} onChange={(event) => toggle(field.fieldId, event.target.checked)} />
                {field.fieldId} [{field.type}] {field.consumer?.status}
                {selected.includes(field.fieldId) && field.type === 'boolean' && (
                  <input type="checkbox" disabled={!editable} checked={values[field.fieldId] === true} onChange={(event) => setField(field.fieldId, event.target.checked)} />
                )}
                {selected.includes(field.fieldId) && field.type === 'number' && (
                  <input type="number" disabled={!editable} value={values[field.fieldId] ?? ''} onChange={(event) => setField(field.fieldId, event.target.value)} />
                )}
                {selected.includes(field.fieldId) && field.type === 'string' && (
                  <textarea disabled={!editable} value={values[field.fieldId] ?? ''} onChange={(event) => setField(field.fieldId, event.target.value)} rows={2} />
                )}
                {selected.includes(field.fieldId) && (field.type === 'array' || field.type === 'object') && (
                  <textarea disabled={!editable} value={values[field.fieldId] ?? ''} placeholder="JSON" onChange={(event) => setField(field.fieldId, event.target.value)} rows={3} />
                )}
                {selected.includes(field.fieldId) && field.type === 'null' && <span>null</span>}
              </label>
            );
          })}
        </div>
      )}
      {mode === 'preserve' && <p data-hint="author-preserve-hint">{t('panel.authorPreserveHint')}</p>}
      <button type="button" data-action="propose-author" disabled={locked || busy || localBusy || authorInput === '' || (mode === 'author' && selected.length === 0)} onClick={submitProposal}>
        {proposal === null ? t('panel.authorPropose') : t('panel.authorRevise')}
      </button>
      {invalid !== null && <p role="alert" data-hint="author-invalid">{invalid}</p>}
      {proposal !== null && (
        <div data-region="author-proposal" data-binding-digest={proposal.binding.digest}>
          <p data-fact="author-binding">binding:{proposal.binding.digest.slice(0, 12)} changed:{String(proposal.changed)}</p>
          <ul>{proposal.differences.map((diff: any) => <li key={diff.fieldId} data-diff-field={diff.fieldId}>{diff.fieldId}: {String(diff.before)} → {String(diff.after)}</li>)}</ul>
          <button type="button" data-action="confirm-author" disabled={dirty || locked || busy || localBusy} onClick={confirm}>{t('panel.authorConfirm')}</button>
          <label>{t('panel.authorRejectReason')}<input value={reason} disabled={locked} onChange={(event) => setReason(event.target.value)} /></label>
          <button type="button" data-action="reject-author" disabled={locked || dirty || reason.trim() === '' || busy || localBusy}
            onClick={() => { void run(controller.authorReject === undefined ? undefined : () => controller.authorReject!(reason)); }}>{t('panel.authorReject')}</button>
          {dirty && <p data-hint="author-dirty">{t('panel.authorDirty')}</p>}
        </div>
      )}
      {receipt !== null && (
        <p data-region="author-receipt" data-receipt-status={receipt.status}>
          {receipt.status === 'committed' ? t('panel.authorReceiptCommitted') : t('panel.authorReceiptUnknown')}
        </p>
      )}
      {confirmed && (
        <div data-region="author-native-generation" data-generation-phase={generation?.phase ?? 'idle'}>
          <h5>{t('panel.authorGeneration')}</h5>
          <button
            type="button"
            data-action="prepare-native-generation"
            disabled={busy || localBusy || locked || generationBusy}
            onClick={prepareGeneration}
          >
            {t('panel.authorGenerationPrepare')}
          </button>
          <button
            type="button"
            data-action="build-native-generation"
            disabled={busy || localBusy || locked || generationBusy || !generationPrepared
              || generationBuilt || generationRequestId === null}
            onClick={buildGeneration}
          >
            {t('panel.authorGenerationBuild')}
          </button>
          {generationBusy && <p role="status" data-hint="author-generation-busy">{t('panel.authorGenerationBusy')}</p>}
          {generationPrepared && <p role="status" data-generation-status="unapproved">{t('panel.authorGenerationPrepared')}</p>}
          {generationBuilt && (generatedPublicVersion !== null
            ? (
              <p role="status"
                data-generation-status={generatedPublicVersion.status === 'runnable' ? 'generated-public-runnable' : 'generated-public-status'}
                data-public-version-id={generation.versionId ?? ''}
                data-public-version-status={generatedPublicVersion.status}>
                {generatedPublicVersion.status === 'runnable'
                  ? t('panel.authorGenerationBuiltPublicRunnable')
                  : t('panel.authorGenerationBuiltPublicStatus', {
                    status: t(VERSION_STATUS_KEY[generatedPublicVersion.status] ?? 'panel.versionStatusUnknown')
                  })}
              </p>
            )
            : <p role="status" data-generation-status="generated-unapproved">{t('panel.authorGenerationBuilt')}</p>)}
          {generation !== null && generation.phase === 'error' && (
            <p role="alert" data-hint="author-generation-error">
              {t('panel.authorGenerationFailed')}
              {typeof generation.error?.code === 'string' ? ' (' + generation.error.code + ')' : ''}
            </p>
          )}
          {generation !== null && generation.phase === 'error' && generation.error?.code === 'creatorPanel.nativeGenerationUnavailable' && (
            <p data-hint="author-generation-unavailable">{t('panel.authorGenerationUnavailable')}</p>
          )}
        </div>
      )}
      <div data-region="author-actions">
        <button type="button" data-action="reload-author" disabled={busy || localBusy} onClick={() => { void run(controller.authorWorkbenchGetState); }}>{t('panel.authorReload')}</button>
        <button type="button" data-action="reconcile-author" disabled={busy || localBusy || receipt === null} onClick={() => { void run(controller.authorReconcile); }}>{t('panel.authorReconcile')}</button>
        <button type="button" data-action="close-author" disabled={busy || localBusy || locked} onClick={() => { void run(controller.authorClose); }}>{t('panel.authorClose')}</button>
      </div>
    </section>
  );
}

export function CreatorPanel(props: PanelInjected & { t?: Translate; onPanelObservation?: (snapshot: CreatorPanelObservation) => void; onRequestCompatibility?: (request: CreatorPanelCompatibilityRequest) => void }) {
  const t: Translate = props.t ?? defaultText;
  const controller = props.controller;
  // 提交前订阅外部 store：不会漏掉首帧之后、effect 之前的一次 publish。
  const state = useSyncExternalStore(controller.subscribe, controller.getState, controller.getState);

  const busy = state.status === 'loading';
  // 连接事实以 controller.isConnected() 为准：撤销/重供会 publish 新快照，
  // 因此渲染时读取即可，不额外建立本地连接状态。旧 status 可能是 error，
  // 不能再用 status 猜“是否连上”。
  const connected = typeof controller.isConnected === 'function'
    ? controller.isConnected()
    : state.status !== 'disconnected';
  // 失联/失败时 controller 会保留旧 projects/detail；这些内容只能标为“上次读取”，
  // 不能继续表现为当前成功的结果。
  const stale = (!connected || state.status === 'error')
    && (state.projects.length > 0 || state.detail !== null);
  // 重连契约：保留 selected、清空 detail；用户必须显式重新读取详情。
  const selectionKept = state.selected !== null && state.detail === null;
  const canReloadDetail = selectionKept && connected && !busy;
  // 层级：保留选择时恢复块是唯一主线，重复的 stale 文案与“读取失败”告警
  // 不再并列抢注意力（错误本身仍然可见，只是改述为“下一步是重新读取详情”）。
  const resumeLeads = selectionKept && connected;
  const showStaleNotice = stale && !selectionKept;
  // 摘要读取失败：单独一条告警 + 一句可执行的下一步，且不再与通用错误告警重复播报。
  const selectFailed = state.code === 'creatorPanel.selectFailed';
  // 刷新会保留上次内容：忙时要说清“下方是上次结果、不必重复点击”，
  // 而不是让旧列表看起来像最新读取。
  // CL-IMPORT-RPC-034：来源导入的本地输入与一次操作内稳定的 requestId。
  const [importSourceId, setImportSourceId] = useState('');
  const [importRequestId, setImportRequestId] = useState<string | null>(null);
  const importState = state.importSource ?? null;
  const importBusy = importState !== null && importState.status === 'busy';
  const canImport = typeof controller.importSource === 'function'
    && connected && !busy && !importBusy && importSourceId.trim() !== '';
  const newImportRequestId = (): string => {
    const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
    if (c !== undefined && typeof c.randomUUID === 'function') return c.randomUUID();
    return `imp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  };
  const submitImport = (): void => {
    if (!canImport || typeof controller.importSource !== 'function') return;
    const requestId = importRequestId ?? newImportRequestId();
    setImportRequestId(requestId);
    void controller.importSource({ sourceId: importSourceId.trim(), requestId }).catch(() => undefined);
  };  const hasContent = state.projects.length > 0 || state.detail !== null;
  const reloadingWithContent = busy && hasContent;
  // 兼容说明：复用现有详情区动作，不新建页面/第二请求通道。
  // 默认（无 controller.readCompatibility 且未传回调）整块只保留禁用说明，旧路径行为不变。
  const onRequestCompatibility = props.onRequestCompatibility;
  // 只读观察：在 React 提交之后，用**本次渲染同一份快照**报告，而不是 controller 的最新发布值。
  // 默认（未传回调）不改变任何呈现与行为；观察方抛错只吞掉它自己，不影响面板。
  const onPanelObservation = props.onPanelObservation;
  useEffect(() => {
    if (typeof onPanelObservation !== 'function') return;
    const snapshot: CreatorPanelObservation = {
      sequence: observationSequence += 1,
      connected,
      stale,
      loading: busy,
      error: state.status === 'error',
      status: state.status,
      code: state.code ?? null,
      catalogProjectIds: state.projects.map((row) => row.projectId),
      selectedProjectId: state.selected === null ? null : state.selected.projectId,
      detail: state.detail === null
        ? null
        : {
          projectId: state.detail.projectId,
          authorRevision: state.detail.authorRevision,
          authorConfirmationStatus: state.detail.authorConfirmation.status
        },
      handoffStatus: state.handoff === undefined || state.handoff === null ? null : state.handoff.status,
      actionStatus: state.action === undefined || state.action === null ? null : state.action.status,
      turnStatus: state.turn === undefined || state.turn === null ? null : state.turn.status
    };
    // 观察回调的同步原错不做包装、不吞掉：让它沿 React 既有的错误路径传播，
    // 由接收方（C 的受控同步边界）先保留原 Error 并使该 scope 不可成功。
    onPanelObservation(snapshot);
  }, [onPanelObservation, state, connected, stale, busy]);
  // R1 唯一活跃游玩：carrier 活动时渲染既有 ComposeFacts（同一组件/同一 controller）。
  // 合成 idle compose 只用于复用既有 submit/read/recovery 状态机，不新增 composeViewModel 逻辑；
  // 身份（projectId/versionId/instanceId）仍以 canonical controller 的 state.play/action/turn 为准。
  const carrier = state.carrier ?? null;
  const carrierCompose: CreatorPanelCompose | null = carrier === null ? null : Object.freeze({
    contract: 'creator-panel-compose@1' as const,
    projectId: carrier.projectId,
    status: 'idle' as const,
    draft: '',
    result: null,
    code: null
  });
  const carrierPlayKey = carrier === null ? 'none'
    : `${carrier.projectId}:${carrier.versionId}:${carrier.instanceId ?? ''}`;
  // R2：Section 的开始/继续按钮必须订阅 canonical controller 的真实 pending——
  // 提交/开关在途、记忆修复、失败恢复读取，以及尚未经既有 readTurn 读取确认的 unknown
  // 结果，都不得换作品。controller 公开方法本身同样拒绝；按钮禁用只是同一事实的呈现。
  const carrierUnknownAwaitingRead = state.action?.status === 'unknown'
    && (state.play?.status === 'ok')
    && !isUnknownActionReadConfirmed(state.action, state.turn ?? null);
  const carrierPlayBusy = state.action?.status === 'busy'
    || state.play?.status === 'opening' || state.play?.status === 'closing'
    || state.memoryRepair?.status === 'busy'
    || state.failedRecovery?.status === 'loading'
    || carrierUnknownAwaitingRead;
  const detailConfirmation = state.detail === null ? null : deriveAuthorConfirmation({
    detail: state.detail,
    handoff: state.handoff ?? null,
    handoffCode: state.handoffCode ?? null,
    workbench: state.authorWorkbench ?? null
  });
  // 本次生成与公开版本目录的边界：生成 versionId 与同源 handoff/详情版本事实分开消费。
  // 只把生成版本是否 runnable 作为“本次主打开”是否可用的依据；非主目标旧 runnable 只走显式按钮。
  const generation = state.authorWorkbench?.generation ?? null;
  const generatedVersionId = generation !== null && generation?.phase === 'built'
    && typeof generation.versionId === 'string' && generation.versionId !== ''
    ? generation.versionId : null;
  const publicVersionRows = (() => {
    const rows = new Map<string, { versionId: string; status: string }>();
    for (const row of state.handoff?.versions ?? []) {
      if (row !== null && typeof row === 'object' && typeof row.versionId === 'string'
        && typeof row.status === 'string' && !rows.has(row.versionId)) {
        rows.set(row.versionId, { versionId: row.versionId, status: row.status });
      }
    }
    for (const row of state.detail?.versions ?? []) {
      if (row !== null && typeof row === 'object' && typeof row.versionId === 'string'
        && typeof row.status === 'string' && !rows.has(row.versionId)) {
        rows.set(row.versionId, { versionId: row.versionId, status: row.status });
      }
    }
    return [...rows.values()];
  })();
  const generatedVersionStatus = generatedVersionId === null ? null
    : (publicVersionRows.find((row) => row.versionId === generatedVersionId)?.status ?? null);
  const handoffRunnableVersionId = state.handoff !== null && state.handoff !== undefined
    && state.handoff.status === 'version-runnable'
    && (state.handoffCode === null || state.handoffCode === undefined)
    && typeof state.handoff.versionId === 'string' && state.handoff.versionId !== ''
    ? state.handoff.versionId : null;
  const openVersionId = generatedVersionId !== null
    ? (generatedVersionStatus === 'runnable' ? generatedVersionId : null)
    : handoffRunnableVersionId;
  const openVersionOptions = (generatedVersionId !== null || openVersionId === null)
    ? publicVersionRows.filter((row) => row.status === 'runnable' && row.versionId !== openVersionId)
    : [];
  const openGeneration = generatedVersionId === null
    ? null : Object.freeze({ versionId: generatedVersionId, status: generatedVersionStatus });
  return (
    <section
      aria-label={t('panel.aria')}
      aria-busy={busy ? 'true' : 'false'}
      data-region="creator-panel"
      data-status={state.status}
      data-connection={connected ? 'connected' : 'disconnected'}
      data-content-state={stale ? 'stale' : 'current'}
    >
      <header>
        <h2>{t('panel.title')}</h2>
        <button
          type="button"
          disabled={busy || !connected}
          aria-describedby={busy ? 'creator-panel-status-loading' : (connected ? undefined : 'creator-panel-status-disconnected')}
          data-disabled-reason={busy ? 'busy' : (connected ? 'none' : 'disconnected')}
          onClick={() => { void controller.refresh(); }}
        >
          {t('panel.refresh')}
        </button>
      </header>

      {!connected && <p role="status" id="creator-panel-status-disconnected">{t('panel.disconnected')}</p>}
      {busy && (
        <p role="status" id="creator-panel-status-loading">
          {reloadingWithContent ? t('panel.reloading') : t('panel.loading')}
        </p>
      )}
      {state.bound !== undefined && state.bound !== null && (
        <BoundSessionSection
          bound={state.bound}
          memoryRepair={state.memoryRepair}
          onRepair={typeof controller.repairMemory === 'function' ? (instanceId, requestId) => {
            const repairId = 'repair-' + globalThis.crypto.randomUUID();
            void controller.repairMemory?.({ instanceId, requestId, repairId });
          } : undefined}
          onSelect={typeof controller.selectBoundRequest === 'function'
            ? (requestId) => { void controller.selectBoundRequest?.(requestId); }
            : undefined}
          connected={connected}
          busy={busy || state.action?.status === 'busy' || state.play?.status === 'opening' || state.play?.status === 'closing' || state.memoryRepair?.status === 'busy'}
          t={t}
        />
      )}
      {props.iframeRpc && <IframeHostSection controller={controller} state={state} connected={connected} rpc={props.iframeRpc} panelsRpc={props.carrierPanelsRpc} cumulativeRpc={props.cumulativeRpc} />}
      {props.carrierJourney && (
        <WorkCarrierJourneySection journey={props.carrierJourney} t={t} playBusy={carrierPlayBusy} />
      )}
      {carrier !== null && carrierCompose !== null && (
        <section
          aria-label={t('panel.carrierActiveAria')}
          aria-live="polite"
          data-region="creator-panel-carrier-active"
          data-carrier-project-id={carrier.projectId}
          data-carrier-version-id={carrier.versionId}
          data-carrier-instance-id={carrier.instanceId ?? ''}
        >
          <h3>{t('panel.carrierActiveTitle')}</h3>
          <p data-hint="carrier-active-hint">{t('panel.carrierActiveHint')}</p>
          <button
            type="button"
            data-action="carrier-read-latest"
            disabled={carrier.instanceId === null || busy || state.action?.status === 'busy'
              || typeof controller.readLatestCarrierTurn !== 'function'}
            aria-describedby="creator-panel-carrier-read-latest-hint"
            onClick={() => { void controller.readLatestCarrierTurn?.(); }}
          >
            {t('panel.carrierReadLatest')}
          </button>
          <p id="creator-panel-carrier-read-latest-hint" data-hint="carrier-read-latest-hint">
            {t('panel.carrierReadLatestHint')}
          </p>
          {/* 唯一游玩面：与作品详情使用同一个 ComposeFacts 组件与同一 controller。 */}
          <ComposeFacts
            key={`carrier:${carrierPlayKey}`}
            memoryRepairBusy={state.memoryRepair?.status === 'busy'}
            failedRecovery={state.failedRecovery ?? null}
            compose={carrierCompose}
            action={state.action ?? null}
            turn={state.turn ?? null}
            play={state.play ?? null}
            selectedProjectId={carrier.projectId}
            openVersionId={carrier.versionId}
            connected={connected}
            stale={stale}
            controller={controller}
            t={t}
          />
        </section>
      )}
      {state.status === 'empty' && (
        <div data-region="creator-panel-empty">
          <p role="status" id="creator-panel-status-empty">{t('panel.empty')}</p>
          <p data-hint="empty-next-step">{t('panel.emptyHint')}</p>
          <button
            type="button"
            data-action="refresh-empty"
            disabled={busy || !connected}
            aria-describedby={busy ? 'creator-panel-status-loading' : (connected ? undefined : 'creator-panel-status-disconnected')}
            data-disabled-reason={busy ? 'busy' : (connected ? 'none' : 'disconnected')}
            onClick={() => { void controller.refresh(); }}
          >
            {t('panel.retry')}
          </button>
        </div>
      )}
      {state.status === 'error' && !selectFailed && connected && (
        <div data-region="creator-panel-error" data-tier={resumeLeads ? 'superseded' : 'current'}>
          <p role="alert" id="creator-panel-status-error">
            {resumeLeads ? t('panel.failedBeforeResume') : t('panel.unavailable')}
          </p>
          {!resumeLeads && (
            <button
              type="button"
              data-action="retry"
              disabled={busy}
              aria-describedby={busy ? 'creator-panel-status-loading' : undefined}
              data-disabled-reason={busy ? 'busy' : 'none'}
              onClick={() => { void controller.refresh(); }}
            >
              {t('panel.retry')}
            </button>
          )}
        </div>
      )}
      {selectFailed && (
        <div data-region="creator-panel-select-failed" data-tier={selectionKept && connected ? 'resume' : 'action'}>
          <p role="alert">{t('panel.selectFailed')}</p>
          <p data-hint="select-failed-next-step">
            {selectionKept && connected ? t('panel.selectFailedResumeHint') : t('panel.selectFailedRetry')}
          </p>
        </div>
      )}
      {showStaleNotice && <p role="status" data-stale-notice="true">{t('panel.staleContent')}</p>}

      {selectionKept && (
        <div
          data-region="creator-panel-resume"
          data-selection-kept="true"
          data-primary="true"
          data-resume-state={selectFailed ? 'failed' : 'ready'}
        >
          <p role="status">
            {t('panel.selectionKept', { title: state.selected.title })}
            {' '}
            {connected ? t('panel.detailReloadHint') : t('panel.detailReloadHintOffline')}
          </p>
          <button
            type="button"
            data-action="reload-detail"
            data-primary={resumeLeads ? 'true' : 'false'}
            disabled={!canReloadDetail}
            onClick={() => { void controller.select(state.selected.projectId); }}
          >
            {t('panel.detailReload')}
          </button>
        </div>
      )}

      <section
        data-region="creator-panel-import"
        data-import-state={importState === null ? 'idle' : importState.status}
        data-import-listed={importState !== null && importState.status === 'ok' ? (importState.listed ? 'true' : 'false') : 'false'}
      >
        <h3>{t('panel.import.title')}</h3>
        <label htmlFor="creator-panel-import-source">{t('panel.import.label')}</label>
        <input
          id="creator-panel-import-source"
          type="text"
          autoComplete="off"
          spellCheck={false}
          value={importSourceId}
          disabled={busy || importBusy}
          placeholder={t('panel.import.placeholder')}
          aria-describedby="creator-panel-import-hint"
          onChange={(event) => { setImportSourceId(event.target.value); setImportRequestId(null); }}
          style={{ width: '100%', overflowWrap: 'anywhere' }}
        />
        <button
          type="button"
          data-action="import-source"
          data-enabled={canImport ? 'true' : 'false'}
          disabled={!canImport}
          aria-describedby="creator-panel-import-hint"
          onClick={submitImport}
        >
          {t('panel.import.submit')}
        </button>
        {!canImport && !importBusy && (
          <p id="creator-panel-import-hint" data-hint="import-disabled">{t('panel.import.disabled')}</p>
        )}
        {importBusy && <p data-hint="import-busy">{t('panel.import.busy')}</p>}
        {importState !== null && importState.status === 'unavailable' && (
          <p role="alert" data-hint="import-unavailable">{t('panel.import.unavailable')}</p>
        )}
        {importState !== null && importState.status === 'rejected' && (
          <p role="alert" data-hint="import-rejected">{t('panel.import.rejected')}</p>
        )}
        {importState !== null && importState.status === 'ok' && (
          <div data-region="creator-panel-import-result" data-project-id={importState.projectId ?? ''}>
            <p data-hint="import-result">
              {importState.listed ? t('panel.import.okListed') : t('panel.import.okUnlisted')}
            </p>
            <p data-hint="import-not-confirmed">{t('panel.import.notConfirmed')}</p>
          </div>
        )}
      </section>
      {state.projects.length > 0 && (
        <ul
          data-region="creator-panel-projects"
          data-stale={stale ? 'true' : 'false'}
          aria-busy={busy ? 'true' : 'false'}
        >
          {state.projects.map((row) => (
            <li key={row.projectId} data-project-id={row.projectId} style={{ overflowWrap: 'anywhere' }}>
              <button
                type="button"
                aria-pressed={state.selected?.projectId === row.projectId}
                aria-current={state.selected?.projectId === row.projectId ? 'true' : undefined}
                aria-controls="creator-panel-detail-region"
                aria-expanded={state.selected?.projectId === row.projectId && state.detail !== null ? 'true' : 'false'}
                data-selected={state.selected?.projectId === row.projectId ? 'true' : 'false'}
                onClick={() => { void controller.select(row.projectId); }}
              >
                {row.title}
              </button>
              <ProjectFacts row={row} t={t} />
            </li>
          ))}
        </ul>
      )}

      {state.detail !== null && (
        <section
          id="creator-panel-detail-region"
          tabIndex={-1}
          aria-label={t('panel.selected', { title: state.detail.title })}
          aria-live="polite"
          data-region="creator-panel-detail"
          data-stale={stale ? 'true' : 'false'}
        >
          <h3 style={{ overflowWrap: 'anywhere' }}>{state.detail.title}</h3>
          <ProjectFacts row={state.detail} t={t} confirmation={detailConfirmation} />
          <CompatibilityFacts
            compatibility={state.compatibility ?? null}
            detail={state.detail}
            connected={connected}
            busy={busy}
            error={state.status === 'error'}
            stale={stale}
            controller={controller}
            {...(onRequestCompatibility === undefined ? {} : { onRequestCompatibility })}
            t={t}
          />
          <AvailabilityFacts availability={state.availability ?? null} code={state.availabilityCode ?? null} connected={connected} stale={stale} t={t} />
          <HandoffFacts handoff={state.handoff ?? null} code={state.handoffCode ?? null} stale={stale} t={t} />
          <ComposeFacts
            key={state.selected === null ? 'none' : state.selected.projectId}
            memoryRepairBusy={state.memoryRepair?.status === 'busy'}
            failedRecovery={state.failedRecovery ?? null}
            compose={state.compose ?? null}
            action={state.action ?? null}
            turn={state.turn ?? null}
            play={state.play ?? null}
            selectedProjectId={state.selected === null ? null : state.selected.projectId}
            openVersionId={openVersionId}
            openVersionOptions={openVersionOptions}
            openGeneration={openGeneration}
            connected={connected}
            stale={stale}
            controller={controller}
            t={t}
          />
          <TemplateEditorWorkspace
            key={"template-editor:" + (state.detail?.projectId ?? "none")}
            rpc={props.templateEditorRpc}
            projectId={state.detail?.projectId ?? null}
            checkpoint={state.handoff?.checkpoint ?? null}
            connected={connected}
            busy={busy}
            onClosed={() => state.detail?.projectId ? controller.select(state.detail.projectId) : undefined}
          >
          <AuthorWorkbenchSection
            key={state.detail !== null && state.detail !== undefined ? state.detail.projectId : "none"}
            workbench={state.authorWorkbench ?? null}
            checkpoint={state.handoff !== null && state.handoff !== undefined ? state.handoff.checkpoint : null}
            handoff={state.handoff ?? null}
            detail={state.detail ?? null}
            connected={connected}
            busy={busy}
            controller={controller}
            t={t}
          />
          </TemplateEditorWorkspace>
        </section>
      )}
    </section>
  );
}






