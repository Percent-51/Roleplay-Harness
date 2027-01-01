/**
 * 作品面板「导入 / 分发 / 作品库 / 关开旅程」区（本域新增）。
 *
 * 约束（见本域 CONTRACT.md/UX.md）：
 *   - 只 import 'react' 的 hooks 与本域 controller；不引入 CSS/组件库，沿用 DSH 主题与语义 HTML；
 *   - 组件只发送**文件字节 + 公开 ID**，从不接触 trust/批准/路径/session；只读 DTO 展示；
 *   - 控制器自建、自订、自毁（useState 初始化 + useSyncExternalStore 订阅 + unmount dispose）；
 *   - 所有动作都实际接线（无可用的假按钮）：文件/封面选择、预览、保存、保存并开始、库/来源刷新、
 *     开始/继续/关闭、提交、读取确认、选择分发来源/版本、导出 PNG/完整归档、下载。
 *
 * DOM 合同（data-region / data-action / data-field）记录在 staged/client/PATCH-NOTES.md，
 * 供真实 ReactDOM(domino) 挂载测试按稳定选择器驱动。
 */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  CARRIER_OPERATIONS,
  TRANSPORT_ERROR_CODES,
  createCarrierJourneyController
} from './work-carrier-journey-controller.mjs';

/* ------------------------------- 宿主导入类型 ------------------------------- */

export type CarrierRemoteEnvelope = { ok: true; value: any } | { ok: false; error: { code: string; message?: string } };

/** 宿主注入的旅程远端钩子（wiring.mjs 的 carrierJourney 对象）；全部可选以便缺能力时诚实不可用。
 *  R1：Section 不再拥有任何 play/提交/正文/关闭 UI；「开始/继续」只调用下面两个共同游玩入口，
 *  真正的 active play 由 canonical controller 的既有 ComposeFacts/iframe 呈现。 */
export interface CarrierJourneyHooks {
  importPreview?: (input: { requestId: string; fileName: string; bytesBase64: string }) => Promise<CarrierRemoteEnvelope>;
  importSave?: (input: { requestId: string; previewToken: string }) => Promise<CarrierRemoteEnvelope>;
  works?: () => Promise<CarrierRemoteEnvelope>;
  /** R1：进入同一个活跃游玩区（wiring 以 canonical controller.openCarrierPlay 实现）。 */
  openCarrierPlay?: (input: { projectId: string; versionId: string }) => Promise<CarrierRemoteEnvelope>;
  /** R1：继续（重开）同一个活跃游玩区的既有实例。 */
  continueCarrierPlay?: (input: { projectId: string; versionId: string; instanceId: string }) => Promise<CarrierRemoteEnvelope>;
  sources?: () => Promise<CarrierRemoteEnvelope>;
  exportWork?: (input: {
    requestId: string;
    kind: 'png' | 'archive';
    sourceId: string | null;
    versionId: string | null;
    coverBase64: string | null;
  }) => Promise<CarrierRemoteEnvelope>;
}

/** 下载 sink：允许 throw 或返回 {ok:false} 表示“下载未发起”；同步/异步都接受。 */
export type CarrierDownloadSink = (payload: { fileName: string; mediaType: string; base64: string }) =>
  void | { ok?: boolean } | Promise<void | { ok?: boolean }>;

export interface CarrierSectionProps {
  journey?: CarrierJourneyHooks;
  t?: (key: string, params?: Record<string, string>) => string;
  download?: CarrierDownloadSink;
  /** R2：canonical controller 的真实 pending（提交/开关在途、记忆修复、失败恢复读取、
   *  以及尚未经既有 readTurn 读取确认的 unknown 结果）。任何 true 时开始/继续都必须禁用；
   *  缺省 false 保持旧调用方兼容。真正的拒绝仍由 controller 公开方法承担，按钮禁用只是呈现。 */
  playBusy?: boolean;
}

/* ------------------------------- 缺宿主 t 的默认词 ------------------------------- */

const DEFAULT_CARRIER_TEXT: Readonly<Record<string, string>> = Object.freeze({
  'panel.carrier.title': '导入与分发',
  'panel.carrier.aria': '作品导入与分发',
  'panel.carrier.importTitle': '导入作品',
  'panel.carrier.fileLabel': '选择作品文件（.rpw、旧 .rphwork 或原 PNG）',
  'panel.carrier.fileHint': '原图或完整归档均可；普通图片不能成为作品。',
  'panel.carrier.fileReadFailed': '读取所选文件失败，请重新选择。',
  'panel.carrier.reading': '正在读取文件…',
  'panel.carrier.previewRetry': '重试读取',
  'panel.carrier.clearPreview': '清除预览',
  'panel.carrier.previewReady': '已读取作品预览，尚未保存。',
  'panel.carrier.plainImage': '这是普通图片，请选择包含作品数据的原图或完整归档',
  'panel.carrier.invalid': '文件损坏或不完整，未创建作品记录。',
  'panel.carrier.previewError': '预览读取失败，可重试。',
  'panel.carrier.workTitle': '作品：{title}',
  'panel.carrier.workAuthor': '作者：{author}',
  'panel.carrier.template': '模板：{id} {version}',
  'panel.carrier.carrierKind': '载体：{kind}（{bytes} 字节）',
  'panel.carrier.cover': '封面',
  'panel.carrier.missingTitle': '缺少的依赖（逐类）',
  'panel.carrier.missingNone': '依赖齐全；保存后由宿主重新核准确准入。',
  'panel.carrier.missingSome': '保存不受影响；开始前必须逐类满足这些缺项。',
  'panel.carrier.missingTemplate': '缺模板',
  'panel.carrier.missingResource': '缺资源',
  'panel.carrier.missingCodeTrust': '缺代码信任',
  'panel.carrier.missingUiGrant': '缺UI授权',
  'panel.carrier.missingUnknown': '缺未知依赖',
  'panel.carrier.missingCount': '{label} ×{count}',
  'panel.carrier.save': '保存作品',
  'panel.carrier.saveStart': '保存并开始',
  'panel.carrier.saving': '正在保存…',
  'panel.carrier.saved': '作品版本已保存：{versionId}。',
  'panel.carrier.savedPending': '依赖未满足：该版本已在作品库中标为待满足，暂不可开始。',
  'panel.carrier.savedRunnable': '宿主准入已满足；开始前仍会重新核准确准入。',
  'panel.carrier.startNew': '开始新游戏',
  'panel.carrier.saveRetry': '重试保存',
  'panel.carrier.saveConflict': '该预览已保存为其它内容，请重新选择文件。',
  'panel.carrier.saveExpired': '预览已过期（宿主可能已重启），请重新读取文件。',
  'panel.carrier.saveRefused': '保存被拒绝。',
  'panel.carrier.saveFailed': '保存失败，可重试。',
  'panel.carrier.libraryTitle': '作品库',
  'panel.carrier.libraryRefresh': '刷新作品库',
  'panel.carrier.libraryLoading': '正在读取作品库…',
  'panel.carrier.libraryEmpty': '作品库暂无已保存版本。',
  'panel.carrier.libraryStale': '作品库读取失败：以下为上次读取，不表示当前成功。',
  'panel.carrier.libraryError': '作品库读取失败，可重试。',
  'panel.carrier.version': '版本',
  'panel.carrier.versionIdentity': '版本：{versionId}',
  'panel.carrier.instanceIdentity': '存档：{instanceId}',
  'panel.carrier.instanceStateVersion': '状态版本：{version}',
  'panel.carrier.versionPending': '待满足依赖',
  'panel.carrier.versionRunnable': '依赖齐全',
  'panel.carrier.versionStatusUnknown': '状态未知',
  'panel.carrier.instances': '实例',
  'panel.carrier.instanceOpen': '打开中',
  'panel.carrier.instanceClosed': '已关闭',
  'panel.carrier.instanceContinue': '继续（恢复实例）',
  'panel.carrier.noInstances': '该版本还没有实例。',
  // R1：Section 不再有 play/submit/read/close 面；开始/继续只进入同一活跃游玩区。
  'panel.carrier.openedInPlayArea': '已在共同的游玩区打开；输入/提交/读取都在上方唯一游玩区。',
  'panel.carrier.openPlayFailed': '打开共同的游玩区失败，可重试。',
  'panel.carrier.openPlayBusy': '正在进入共同的游玩区…',
  'panel.carrier.distributionTitle': '分发作品',
  'panel.carrier.sourcesTitle': '可分发来源',
  'panel.carrier.sourcesRefresh': '刷新来源',
  'panel.carrier.sourcesLoading': '正在读取来源…',
  'panel.carrier.sourcesEmpty': '没有可分发来源。',
  'panel.carrier.sourcesStale': '来源读取失败：以下为上次读取。',
  'panel.carrier.selectSource': '选择“{title}”',
  'panel.carrier.selectedSource': '已选来源：{title} / {author}',
  'panel.carrier.selectVersion': '选择此版本分发',
  'panel.carrier.selectedVersion': '已选作品版本：{title}（{versionId}）',
  'panel.carrier.targetNone': '尚未选择分发目标。',
  'panel.carrier.coverLabel': '封面（PNG）',
  'panel.carrier.coverHint': '封面只留在载体保留区，不进入分发包，也不改变包摘要。',
  'panel.carrier.coverAlt': '封面预览',
  'panel.carrier.coverSelected': '已选择封面：{name}',
  'panel.carrier.coverReused': '将复用所选已保存版本的原始封面。',
  'panel.carrier.coverInvalid': '封面文件读取失败或超出上限，请重新选择 PNG。',
  'panel.carrier.exportPng': '导出PNG',
  'panel.carrier.exportArchive': '导出完整归档',
  'panel.carrier.exporting': '正在导出…',
  'panel.carrier.exportOk': '导出已完成：{fileName}',
  'panel.carrier.exportRefused': '导出被拒绝：{code}',
  'panel.carrier.exportFailed': '导出失败，可重试。',
  'panel.carrier.exportRetry': '重试导出',
  'panel.carrier.downloading': '正在发起下载…',
  'panel.carrier.downloadStarted': '下载已发起（由浏览器落盘）。',
  'panel.carrier.downloadFailed': '下载未发起，可重试同一导出字节。',
  'panel.carrier.downloadRetry': '重试下载',
  'panel.carrier.exportNeedsTarget': '先选择分发来源或作品版本。',
  'panel.carrier.exportSame': '下载内容与所选来源/版本一致，不暴露主机路径。',
  'panel.carrier.progressSeparate': '个人进度单独保存，不进入分发作品。',
  'panel.carrier.trustNote': '代码信任与UI授权只能由宿主配置，浏览器不能自行授予。',
  'panel.carrier.disconnected': '宿主未连接：作品导入与分发暂不可用。',
  'panel.carrier.hostUnavailable': '宿主未提供导入/分发能力，暂不可用。',
  'panel.carrier.busy': '正在{operation}…',
  'panel.carrier.statusSaved': '作品版本已保存。',
  'panel.carrier.failed': '操作失败（{code}）。',
  'panel.carrier.invalidResult': '宿主返回了无法校验的结果。',
  'panel.carrier.inputInvalid': '输入不合法，未发出请求。',
  'panel.carrier.internalFailed': '宿主内部错误。',
  'panel.carrier.refused': '宿主拒绝了该操作。',
  'panel.carrier.retry': '重试',
  'panel.carrier.op.preview': '读取预览',
  'panel.carrier.op.save': '保存',
  'panel.carrier.op.works': '读取作品库',
  'panel.carrier.op.sources': '读取来源',
  'panel.carrier.op.play': '实例操作',
  'panel.carrier.op.submit': '提交',
  'panel.carrier.op.readTurn': '读取回合',
  'panel.carrier.op.export': '导出'
});

const MISSING_LABEL_KEY: Readonly<Record<string, string>> = Object.freeze({
  template: 'panel.carrier.missingTemplate',
  resource: 'panel.carrier.missingResource',
  'code-trust': 'panel.carrier.missingCodeTrust',
  'ui-grant': 'panel.carrier.missingUiGrant'
});

const VERSION_STATUS_KEY: Readonly<Record<string, string>> = Object.freeze({
  pending: 'panel.carrier.versionPending',
  runnable: 'panel.carrier.versionRunnable'
});

/** 固定失败码 → 固定文案键；未列出的码只说“操作失败（code）”，不透宿主文本。 */
const FAILURE_TEXT_KEY: Readonly<Record<string, string>> = Object.freeze({
  PLAIN_IMAGE: 'panel.carrier.plainImage',
  CARRIER_INVALID: 'panel.carrier.invalid',
  SAVE_CONFLICT: 'panel.carrier.saveConflict',
  PREVIEW_EXPIRED: 'panel.carrier.saveExpired',
  SAVE_REFUSED: 'panel.carrier.saveRefused',
  VERSION_NOT_RUNNABLE: 'panel.carrier.openPlayFailed',
  ADMISSION_CHANGED: 'panel.carrier.openPlayFailed',
  INSTANCE_MISMATCH: 'panel.carrier.openPlayFailed',
  INSTANCE_CLOSED: 'panel.carrier.openPlayFailed',
  INSTANCE_BUSY: 'panel.carrier.openPlayFailed',
  PLAY_REFUSED: 'panel.carrier.openPlayFailed',
  EXPORT_SOURCE_INVALID: 'panel.carrier.exportNeedsTarget',
  EXPORT_COVER_INVALID: 'panel.carrier.coverInvalid',
  EXPORT_CLOSURE_MISSING: 'panel.carrier.exportRefused',
  EXPORT_REFUSED: 'panel.carrier.exportRefused',
  EXPORT_UNAVAILABLE: 'panel.carrier.exportFailed',
  DOWNLOAD_FAILED: 'panel.carrier.downloadFailed',
  [TRANSPORT_ERROR_CODES.HOST_UNAVAILABLE]: 'panel.carrier.hostUnavailable',
  [TRANSPORT_ERROR_CODES.INVALID_RESULT]: 'panel.carrier.invalidResult',
  [TRANSPORT_ERROR_CODES.INPUT_INVALID]: 'panel.carrier.inputInvalid',
  [TRANSPORT_ERROR_CODES.INTERNAL]: 'panel.carrier.internalFailed',
  [TRANSPORT_ERROR_CODES.REFUSED]: 'panel.carrier.refused'
});

type Translate = (key: string, params?: Record<string, string>) => string;

function fillParams(template: string, params?: Record<string, string>): string {
  if (!params) return template;
  return template.replace(/\{([a-zA-Z][a-zA-Z0-9]*)\}/g, (placeholder, name) => (
    Object.prototype.hasOwnProperty.call(params, name) ? params[name] : placeholder
  ));
}

/** 缺宿主词典（或词典缺键）时用同键默认词；宿主 t 抛错不改变界面。 */
function makeText(t: CarrierSectionProps['t']): Translate {
  return (key: string, params?: Record<string, string>): string => {
    if (typeof t === 'function') {
      try {
        const translated = t(key, params);
        if (typeof translated === 'string' && translated !== '' && translated !== key) return translated;
      } catch {
        // 忽略宿主词典异常，退回默认中文。
      }
    }
    const template = DEFAULT_CARRIER_TEXT[key];
    return template === undefined ? key : fillParams(template, params);
  };
}

function failureText(text: Translate, code: string | null | undefined): string {
  if (typeof code !== 'string' || code === '') return text('panel.carrier.failed', { code: 'INTERNAL' });
  const key = FAILURE_TEXT_KEY[code];
  return key === undefined ? text('panel.carrier.failed', { code }) : text(key);
}

function missingLabel(text: Translate, kind: string): string {
  return text(MISSING_LABEL_KEY[kind] ?? 'panel.carrier.missingUnknown');
}

function versionStatusLabel(text: Translate, status: string | null | undefined): string {
  if (typeof status !== 'string') return text('panel.carrier.versionStatusUnknown');
  const key = VERSION_STATUS_KEY[status];
  return key === undefined ? text('panel.carrier.versionStatusUnknown') : text(key);
}

/**
 * R2：按钮禁用原因要如实反映 canonical pending（不是只有一个布尔 disabled）。
 * play-pending = canonical controller 在途/未读取确认；busy = Section 自身操作在途。
 */
function carrierControlReason(input: {
  disabled: boolean;
  busy: boolean;
  playBusy: boolean;
  connected: boolean;
  notRunnable?: boolean;
}): string {
  if (!input.disabled) return 'none';
  if (input.busy) return 'busy';
  if (input.playBusy) return 'play-pending';
  if (!input.connected) return 'disconnected';
  if (input.notRunnable === true) return 'not-runnable';
  return 'unavailable';
}

/* ------------------------------- 纯函数小部件 ------------------------------- */

interface MissingEntry {
  kind: string;
  code: string;
  count: number;
}

function MissingList(props: { missing?: MissingEntry[] | null; text: Translate }) {
  const missing = Array.isArray(props.missing) ? props.missing : [];
  if (missing.length === 0) return null;
  return (
    <ul data-region="carrier-missing" data-missing-count={String(missing.length)}>
      {missing.map((entry) => (
        <li
          key={`${entry.kind}/${entry.code}`}
          data-missing-kind={entry.kind}
          data-missing-code={entry.code}
          data-missing-count={String(entry.count)}
        >
          {props.text('panel.carrier.missingCount', {
            label: missingLabel(props.text, entry.kind),
            count: String(entry.count)
          })}
        </li>
      ))}
    </ul>
  );
}

/** 编码 base64 → 字节；无 atob 或解码失败时返回 null（默认下载 helper 随后明确失败）。 */
function decodeBase64(base64: string): Uint8Array | null {
  const atobFn = (globalThis as { atob?: (value: string) => string }).atob;
  if (typeof atobFn !== 'function') return null;
  try {
    const binary = atobFn(base64);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return bytes;
  } catch {
    return null;
  }
}

/** 缺 API/失败要**可观测**（抛出），不再静默 no-op：Section 会把它变成可见的 download failed。 */
function downloadFailure(reason: string): Error {
  return Object.assign(new Error(`carrier download helper unavailable: ${reason}`), { code: 'DOWNLOAD_FAILED' });
}

/**
 * 默认下载：Blob + object URL + <a download>。
 * 缺 document/Blob/URL.createObjectURL、base64 解码失败或 anchor 不可点 → **抛错**，
 * 由 Section 标记 `download.status=failed`（“下载未发起，可重试同一导出字节”）。
 */
function defaultDownload(payload: { fileName: string; mediaType: string; base64: string }): void {
  const scope = globalThis as {
    document?: Document;
    URL?: { createObjectURL?: (blob: Blob) => string; revokeObjectURL?: (url: string) => void };
    Blob?: typeof Blob;
  };
  const doc = scope.document;
  const urlApi = scope.URL;
  const BlobCtor = scope.Blob;
  if (doc === undefined || doc === null || typeof doc.createElement !== 'function') throw downloadFailure('document');
  if (urlApi === undefined || urlApi === null || typeof urlApi.createObjectURL !== 'function') throw downloadFailure('URL.createObjectURL');
  if (typeof BlobCtor !== 'function') throw downloadFailure('Blob');
  const bytes = decodeBase64(payload.base64);
  if (bytes === null) throw downloadFailure('base64');
  const blob = new BlobCtor([bytes], { type: payload.mediaType });
  const href = urlApi.createObjectURL(blob);
  try {
    const anchor = doc.createElement('a');
    anchor.setAttribute('href', href);
    anchor.setAttribute('download', payload.fileName);
    anchor.setAttribute('rel', 'noopener');
    anchor.style.display = 'none';
    const parent = doc.body;
    if (parent !== null && parent !== undefined && typeof parent.appendChild === 'function') parent.appendChild(anchor);
    if (typeof anchor.click !== 'function') throw downloadFailure('anchor.click');
    anchor.click();
    if (anchor.parentNode !== null && anchor.parentNode !== undefined
      && typeof anchor.parentNode.removeChild === 'function') anchor.parentNode.removeChild(anchor);
  } finally {
    if (typeof urlApi.revokeObjectURL === 'function') {
      try {
        urlApi.revokeObjectURL(href);
      } catch {
        // 回收失败不影响“下载已发起”的事实（已 click）。
      }
    }
  }
}

/** 读 File 字节：优先 arrayBuffer()，退回 FileReader；都没有则返回 null（不发假请求）。 */
async function readFileBytes(file: unknown): Promise<Uint8Array | null> {
  if (file === null || typeof file !== 'object') return null;
  const candidate = file as { arrayBuffer?: () => Promise<ArrayBuffer> };
  if (typeof candidate.arrayBuffer === 'function') {
    try {
      const buffer = await candidate.arrayBuffer();
      return new Uint8Array(buffer);
    } catch {
      return null;
    }
  }
  const FileReaderCtor = (globalThis as { FileReader?: typeof FileReader }).FileReader;
  if (typeof FileReaderCtor !== 'function') return null;
  try {
    return await new Promise<Uint8Array | null>((resolve) => {
      const reader = new FileReaderCtor();
      reader.onload = () => {
        const result = reader.result;
        resolve(result instanceof ArrayBuffer ? new Uint8Array(result) : null);
      };
      reader.onerror = () => resolve(null);
      reader.readAsArrayBuffer(file as Blob);
    });
  } catch {
    return null;
  }
}

function fileNameOf(file: unknown, fallback: string): string {
  if (file !== null && typeof file === 'object') {
    const name = (file as { name?: unknown }).name;
    if (typeof name === 'string' && name !== '') return name;
  }
  return fallback;
}

/* ------------------------------- 组件 ------------------------------- */

export function WorkCarrierJourneySection(props: CarrierSectionProps) {
  const journey = props.journey;
  const [controller] = useState(() => createCarrierJourneyController({ journey }));
  const state = useSyncExternalStore(controller.subscribe, controller.getState, controller.getState);
  const text = makeText(props.t);
  const download = typeof props.download === 'function' ? props.download : defaultDownload;

  const lastKindRef = useRef<'png' | 'archive'>('archive');
  const retainedFile = useRef<{ fileName: string; bytes: Uint8Array } | null>(null);
  const [fileNotice, setFileNotice] = useState<string | null>(null);
  const [fileReading, setFileReading] = useState(false);
  const fileReadLock = useRef(false);
  const [coverNotice, setCoverNotice] = useState<string | null>(null);
  // R1：开始/继续只回报“是否已进入共同游玩区”，Section 不再持有任何 draft/提交/正文状态。
  const [playOpenNotice, setPlayOpenNotice] = useState<'busy' | 'ok' | 'failed' | null>(null);
  const previewHeadingRef = useRef<HTMLElement | null>(null);

  // 卸载即销毁控制器（订阅、在途状态都不再向外发布）。
  useEffect(() => () => {
    controller.dispose();
  }, [controller]);

  // 首屏只读：作品库与可分发来源各读一次；失败在区块内显式可见，不伪造空成功。
  useEffect(() => {
    void controller.refreshLibrary();
    void controller.refreshSources();
  }, [controller]);

  // 焦点回到结果标题：预览到达终态后让键盘/读屏用户从结果开始。
  const previewStatus = state.preview === null ? 'idle' : state.preview.status;
  useEffect(() => {
    if (previewStatus === 'idle' || previewStatus === 'reading') return;
    const node = previewHeadingRef.current;
    if (node !== null && node !== undefined && typeof node.focus === 'function') node.focus();
  }, [previewStatus]);

  /* --------------------------- 文件选择 --------------------------- */

  async function onSelectFile(event: { target?: { files?: unknown; value?: string } }): Promise<void> {
    const files = event.target?.files as { length?: number; 0?: unknown; item?: (index: number) => unknown } | undefined;
    const file = files === undefined || files === null
      ? null
      : (files[0] ?? (typeof files.item === 'function' ? files.item(0) : null));
    if (file === null || file === undefined) return;
    if (fileReadLock.current || !controller.isConnected() || controller.getState().busy !== null) return;
    fileReadLock.current = true;
    setFileReading(true);
    setFileNotice(null);
    retainedFile.current = null;
    controller.clearPreview();
    try {
      const bytes = await readFileBytes(file);
      if (!controller.isConnected()) return;
      if (bytes === null || bytes.length === 0) {
        setFileNotice('panel.carrier.fileReadFailed');
        return;
      }
      const fileName = fileNameOf(file, 'work.png');
      retainedFile.current = { fileName, bytes };
      setFileReading(false);
      await controller.previewFile({ fileName, bytes });
    } finally {
      fileReadLock.current = false;
      setFileReading(false);
      // 同一文件可重新选择；清空不改变本次已读取的字节。
      try {
        if (event.target !== undefined && event.target !== null) event.target.value = '';
      } catch {
        // 只读 target 不影响本次读取。
      }
    }
  }

  async function onRetryPreview(): Promise<void> {
    const retained = retainedFile.current;
    if (retained === null) return;
    setFileNotice(null);
    await controller.previewFile({ fileName: retained.fileName, bytes: retained.bytes });
  }

  async function onSelectCover(event: { target?: { files?: unknown; value?: string } }): Promise<void> {
    const files = event.target?.files as { length?: number; 0?: unknown; item?: (index: number) => unknown } | undefined;
    const file = files === undefined || files === null
      ? null
      : (files[0] ?? (typeof files.item === 'function' ? files.item(0) : null));
    if (file === null || file === undefined) return;
    setCoverNotice(null);
    const bytes = await readFileBytes(file);
    if (bytes === null || bytes.length === 0) {
      setCoverNotice('panel.carrier.coverInvalid');
      return;
    }
    controller.setCoverFile({ fileName: fileNameOf(file, 'cover.png'), bytes });
    try {
      if (event.target !== undefined && event.target !== null) event.target.value = '';
    } catch {
      // 同上。
    }
  }

  /* --------------------------- 动作包装 --------------------------- */

  const busy = state.busy;
  const anyBusy = busy !== null || fileReading;
  // R2：canonical pending 由 Panel 从 controller 的真实 state 计算（旧调用方缺省 false）。
  const playBusy = props.playBusy === true;
  const connected = state.connected === true;
  const preview = state.preview;
  const save = state.save;
  const library = state.library;
  const sources = state.sources;
  const distribution = state.distribution;
  const canPreview = !anyBusy && connected;
  const canSave = preview !== null && preview.status === 'ok' && preview.saveAllowed === true
    && !anyBusy && connected;
  // R2：保存本身不切换活跃游玩；但“保存并开始/开始已保存版本”会进入共同游玩区，必须同受 pending 门。
  const canSaveStart = canSave && preview !== null && preview.startAllowed === true && !playBusy;
  const canStartSaved = save !== null && save.status === 'saved' && save.startAllowed === true
    && !anyBusy && !playBusy && connected;
  // R1：Section 只通过注入的共同游玩入口开始/继续；没有第二套 play/提交/正文 UI。
  // R2：canonical pending 时开始/继续必须禁用（真实拒绝在 controller 公开方法内）。
  const canOpenPlay = typeof journey?.openCarrierPlay === 'function' && !anyBusy && !playBusy && connected;
  const canContinuePlay = typeof journey?.continueCarrierPlay === 'function' && !anyBusy && !playBusy && connected;
  const continueDisabled = anyBusy || playBusy || !connected || !canContinuePlay;
  const continueDisabledReason = carrierControlReason({
    disabled: continueDisabled, busy: anyBusy, playBusy, connected
  });
  const startSavedDisabled = !canStartSaved;
  const startSavedDisabledReason = carrierControlReason({
    disabled: startSavedDisabled, busy: anyBusy, playBusy, connected
  });
  const saveStartDisabled = !canSaveStart;
  const saveStartDisabledReason = carrierControlReason({
    disabled: saveStartDisabled, busy: anyBusy, playBusy, connected
  });
  const playOpenBusy = playOpenNotice === 'busy';
  const exportTarget = distribution.sourceId !== null ? distribution.sourceId : distribution.versionId;
  const canExport = exportTarget !== null && !anyBusy && connected;
  const exportBusy = distribution.exportStatus === 'busy';
  const downloadState = distribution.download;

  const selectedVersion = distribution.versionId === null
    ? null
    : (() => {
      for (const work of library.works) {
        for (const version of work.versions) {
          if (version.versionId === distribution.versionId) return { work, version };
        }
      }
      return null;
    })();
  const selectedSource = distribution.sourceId === null
    ? null
    : sources.items.find((item: any) => item.sourceId === distribution.sourceId) ?? null;

  const missingPreview = preview !== null && preview.status === 'ok' ? preview.missing : null;
  const missingSave = save !== null && save.status === 'saved' ? save.missing : null;

  const announcement = (() => {
    if (fileReading) return text('panel.carrier.reading');
    if (busy !== null) return text('panel.carrier.busy', { operation: text(`panel.carrier.op.${busy}`) });
    if (playOpenNotice === 'busy') return text('panel.carrier.openPlayBusy');
    // R2：canonical pending（提交/开关/修复/恢复/unknown 未确认）时明确告知共同游玩区正忙。
    if (playBusy) return text('panel.carrier.openPlayBusy');
    if (playOpenNotice === 'ok') return text('panel.carrier.openedInPlayArea');
    if (playOpenNotice === 'failed') return text('panel.carrier.openPlayFailed');
    if (state.error !== null) return failureText(text, state.error.code);
    if (preview !== null && preview.status === 'plain-image') return text('panel.carrier.plainImage');
    if (preview !== null && preview.status === 'invalid') return text('panel.carrier.invalid');
    if (save !== null && save.status === 'saved') return text('panel.carrier.statusSaved');
    if (preview !== null && preview.status === 'ok') return text('panel.carrier.previewReady');
    return '';
  })();

  async function onSave(): Promise<void> {
    await controller.saveImport();
  }

  /** R1：开始 = 进入同一个活跃游玩区；Section 只在区块内回报结果，不渲染输入/正文。 */
  async function openSharedPlay(projectId: string, versionId: string): Promise<void> {
    const hook = journey?.openCarrierPlay;
    if (typeof hook !== 'function' || projectId === '' || versionId === '') return;
    setPlayOpenNotice('busy');
    let envelope: CarrierRemoteEnvelope | null = null;
    try {
      envelope = await hook({ projectId, versionId });
    } catch {
      envelope = null;
    }
    setPlayOpenNotice(envelope !== null && envelope.ok === true ? 'ok' : 'failed');
  }

  /** R1：继续 = 重开同一 active play 的既有实例（权威 latest 正文由 Panel 侧读取）。 */
  async function continueSharedPlay(projectId: string, versionId: string, instanceId: string): Promise<void> {
    const hook = journey?.continueCarrierPlay;
    if (typeof hook !== 'function' || projectId === '' || versionId === '' || instanceId === '') return;
    setPlayOpenNotice('busy');
    let envelope: CarrierRemoteEnvelope | null = null;
    try {
      envelope = await hook({ projectId, versionId, instanceId });
    } catch {
      envelope = null;
    }
    setPlayOpenNotice(envelope !== null && envelope.ok === true ? 'ok' : 'failed');
  }

  async function onSaveAndStart(): Promise<void> {
    await controller.saveImport();
    const next = controller.getState();
    if (next.save === null || next.save.status !== 'saved' || next.save.startAllowed !== true
      || next.save.projectId === null || next.save.versionId === null) return;
    await openSharedPlay(next.save.projectId, next.save.versionId);
  }

  async function onStartSaved(): Promise<void> {
    if (save === null || save.projectId === null || save.versionId === null) return;
    await openSharedPlay(save.projectId, save.versionId);
  }

  async function onStartVersion(projectId: string, versionId: string): Promise<void> {
    await openSharedPlay(projectId, versionId);
  }

  async function onReopen(projectId: string, versionId: string, instanceId: string): Promise<void> {
    await continueSharedPlay(projectId, versionId, instanceId);
  }

  /* --------------------- 下载闭环：导出成功 ≠ 下载已发起 --------------------- */

  /** 跑一次下载 helper 并把结果回写 controller；helper 抛出/返回失败都成为可见失败。 */
  async function runDownload(start: {
    attemptId: string;
    payload: { fileName: string; mediaType: string; base64: string };
  }): Promise<void> {
    try {
      const result = await download(start.payload);
      if (result !== null && typeof result === 'object' && result.ok === false) {
        controller.markDownloadFailed(start.attemptId);
        return;
      }
      // helper 未抛且 API 存在：只能声明“下载已发起”，绝不声明已落盘。
      controller.markDownloadStarted(start.attemptId);
    } catch {
      controller.markDownloadFailed(start.attemptId);
    }
  }

  async function onExport(kind: 'png' | 'archive'): Promise<void> {
    lastKindRef.current = kind;
    const next = await controller.exportAs(kind);
    if (next.distribution.exportStatus !== 'ok' || next.distribution.lastExport === null) return;
    const start = controller.beginDownload(kind);
    if (start.ok !== true) return;
    await runDownload(start);
  }

  /** 同字节重试：复用 lastExport，不重新 RPC 导出。 */
  async function onRetryDownload(): Promise<void> {
    const start = controller.retryDownload();
    if (start.ok !== true) return;
    await runDownload(start);
  }

  return (
    <section
      aria-label={text('panel.carrier.aria')}
      aria-busy={anyBusy || playBusy ? 'true' : 'false'}
      data-region="creator-panel-carrier"
      data-carrier-status={state.status}
      data-carrier-busy={busy ?? ''}
      data-play-busy={playBusy ? 'true' : 'false'}
      data-carrier-connected={connected ? 'true' : 'false'}
    >
      <h3>{text('panel.carrier.title')}</h3>
      <p role="status" aria-live="polite" data-hint="carrier-announce">{announcement}</p>
      {!connected && <p role="alert" data-hint="carrier-disconnected">{text('panel.carrier.disconnected')}</p>}

      {/* ------------------------------ 导入预览 ------------------------------ */}
      <section data-region="carrier-import" data-import-ready={canPreview ? 'true' : 'false'}>
        <h4>{text('panel.carrier.importTitle')}</h4>
        <label htmlFor="creator-panel-carrier-file">{text('panel.carrier.fileLabel')}</label>
        <input
          id="creator-panel-carrier-file"
          type="file"
          accept=".rpw,.rphwork,.png,image/png"
          data-action="carrier-file-input"
          disabled={!canPreview}
          aria-describedby="creator-panel-carrier-file-hint"
          onChange={(event) => { void onSelectFile(event as unknown as { target?: { files?: unknown; value?: string } }); }}
        />
        <p id="creator-panel-carrier-file-hint" data-hint="carrier-file-hint">{text('panel.carrier.fileHint')}</p>
        {fileNotice !== null && <p role="alert" data-hint="carrier-file-error">{text(fileNotice)}</p>}
        {busy === CARRIER_OPERATIONS.PREVIEW && <p role="status" data-hint="carrier-preview-reading">{text('panel.carrier.reading')}</p>}

        <section
          data-region="carrier-preview"
          data-preview-status={preview === null ? 'idle' : preview.status}
          data-preview-code={preview === null || preview.code === null ? '' : preview.code}
          aria-live="polite"
        >
          <h5
            tabIndex={-1}
            ref={previewHeadingRef as unknown as { current: HTMLElement | null }}
            data-field="carrier-preview-heading"
          >
            {preview !== null && preview.status === 'ok' && preview.work !== null
              ? text('panel.carrier.workTitle', { title: String(preview.work.title) })
              : text('panel.carrier.importTitle')}
          </h5>
          {preview !== null && preview.status === 'ok' && preview.work !== null && (
            <>
              {preview.cover !== null && (
                <img
                  alt={text('panel.carrier.coverAlt')}
                  data-field="carrier-preview-cover"
                  src={`data:${String(preview.cover.mediaType)};base64,${String(preview.cover.base64)}`}
                  style={{ maxWidth: '8rem', maxHeight: '8rem' }}
                />
              )}
              <p data-field="carrier-preview-author">{text('panel.carrier.workAuthor', { author: String(preview.work.author) })}</p>
              <p data-field="carrier-preview-template">
                {text('panel.carrier.template', {
                  id: String(preview.template?.id ?? ''),
                  version: String(preview.template?.version ?? '')
                })}
              </p>
              <p data-field="carrier-preview-carrier">
                {text('panel.carrier.carrierKind', {
                  kind: String(preview.carrier?.kind ?? ''),
                  bytes: String(preview.carrier?.bytes ?? '')
                })}
              </p>
              <div data-region="carrier-preview-missing">
                <h6>{text('panel.carrier.missingTitle')}</h6>
                <MissingList missing={missingPreview} text={text} />
                {missingPreview !== null && missingPreview.length === 0 && (
                  <p data-hint="carrier-missing-none">{text('panel.carrier.missingNone')}</p>
                )}
                {missingPreview !== null && missingPreview.length > 0 && (
                  <p data-hint="carrier-missing-some">{text('panel.carrier.missingSome')}</p>
                )}
              </div>
              <div data-region="carrier-preview-actions">
                {preview.saveAllowed === true && (save === null || save.status !== 'saved') && (
                  <button
                    type="button"
                    data-action="carrier-save"
                    data-enabled={canSave ? 'true' : 'false'}
                    disabled={!canSave}
                    onClick={() => { void onSave(); }}
                  >
                    {text('panel.carrier.save')}
                  </button>
                )}
                {preview.startAllowed === true && (save === null || save.status !== 'saved') && (
                  <button
                    type="button"
                    data-action="carrier-save-start"
                    data-enabled={canSaveStart ? 'true' : 'false'}
                    data-disabled-reason={saveStartDisabledReason}
                    disabled={saveStartDisabled}
                    onClick={() => { void onSaveAndStart(); }}
                  >
                    {text('panel.carrier.saveStart')}
                  </button>
                )}
              </div>
            </>
          )}
          {preview !== null && preview.status === 'reading' && <p role="status">{text('panel.carrier.reading')}</p>}
          {preview !== null && preview.status === 'plain-image' && (
            <p role="alert" data-hint="carrier-plain-image">{text('panel.carrier.plainImage')}</p>
          )}
          {preview !== null && preview.status === 'invalid' && (
            <p role="alert" data-hint="carrier-invalid">{text('panel.carrier.invalid')}</p>
          )}
          {preview !== null && preview.status === 'error' && (
            <p role="alert" data-hint="carrier-preview-error" data-error-code={preview.code ?? ''}>
              {failureText(text, preview.code)}
            </p>
          )}
          {(preview === null || preview.status === 'error' || preview.status === 'plain-image' || preview.status === 'invalid')
            && state.error !== null && state.error.operation === CARRIER_OPERATIONS.PREVIEW
            && state.error.retryable === true && retainedFile.current !== null && (
            <button type="button" data-action="carrier-retry-preview" disabled={!canPreview} onClick={() => { void onRetryPreview(); }}>
              {text('panel.carrier.previewRetry')}
            </button>
          )}
          {preview !== null && preview.status === 'ok' && (
            <button
              type="button"
              data-action="carrier-clear-preview"
              disabled={anyBusy}
              onClick={() => { controller.clearPreview(); }}
            >
              {text('panel.carrier.clearPreview')}
            </button>
          )}
        </section>

        {/* ------------------------------ 保存结果 ------------------------------ */}
        {save !== null && (
          <section
            data-region="carrier-save"
            data-save-status={save.status}
            data-version-id={save.versionId ?? ''}
            data-version-status={save.versionStatus ?? ''}
            data-start-allowed={save.startAllowed === true ? 'true' : 'false'}
            aria-live="polite"
          >
            <h5>{text('panel.carrier.save')}</h5>
            {save.status === 'saving' && <p role="status">{text('panel.carrier.saving')}</p>}
            {save.status === 'saved' && (
              <p data-hint="carrier-saved-status" data-version-id={save.versionId ?? ''}>
                {text('panel.carrier.saved', { versionId: String(save.versionId ?? '') })}
                {' '}
                {save.versionStatus === 'pending' ? text('panel.carrier.savedPending') : text('panel.carrier.savedRunnable')}
              </p>
            )}
            {save.status === 'saved' && (
              <div data-region="carrier-save-missing">
                <h6>{text('panel.carrier.missingTitle')}</h6>
                <MissingList missing={missingSave} text={text} />
                {save.missing.length > 0 && <p data-hint="carrier-save-missing-some">{text('panel.carrier.missingSome')}</p>}
                {save.missing.length === 0 && <p data-hint="carrier-save-missing-none">{text('panel.carrier.missingNone')}</p>}
              </div>
            )}
            {save.status === 'saved' && (
              <button
                type="button"
                data-action="carrier-start-saved"
                data-enabled={canStartSaved ? 'true' : 'false'}
                data-disabled-reason={startSavedDisabledReason}
                disabled={startSavedDisabled}
                data-version-status={save.versionStatus ?? ''}
                onClick={() => { void onStartSaved(); }}
              >
                {text('panel.carrier.startNew')}
              </button>
            )}
            {(save.status === 'conflict' || save.status === 'expired' || save.status === 'refused') && (
              <p role="alert" data-hint="carrier-save-error" data-error-code={save.code ?? ''}>
                {failureText(text, save.code)}
              </p>
            )}
            {save.status === 'error' && (
              <p role="alert" data-hint="carrier-save-error" data-error-code={save.code ?? ''}>
                {failureText(text, save.code)}
              </p>
            )}
            {state.error !== null && state.error.operation === CARRIER_OPERATIONS.SAVE
              && state.error.retryable === true && (save.status === 'expired' || save.status === 'refused' || save.status === 'error')
              && <button type="button" data-action="carrier-retry-save" disabled={!canSave} onClick={() => { void onSave(); }}>
                {text('panel.carrier.saveRetry')}
              </button>}
          </section>
        )}
      </section>

      {/* ------------------------------ 作品库 ------------------------------ */}
      <section data-region="carrier-library" data-library-status={library.status} data-stale={library.status === 'stale' ? 'true' : 'false'}>
        <h4>{text('panel.carrier.libraryTitle')}</h4>
        <button
          type="button"
          data-action="carrier-refresh-library"
          disabled={anyBusy}
          onClick={() => { void controller.refreshLibrary(); }}
        >
          {text('panel.carrier.libraryRefresh')}
        </button>
        {library.status === 'loading' && <p role="status" data-hint="carrier-library-loading">{text('panel.carrier.libraryLoading')}</p>}
        {library.status === 'stale' && <p role="status" data-hint="carrier-library-stale">{text('panel.carrier.libraryStale')}</p>}
        {library.status === 'error' && <p role="alert" data-hint="carrier-library-error" data-error-code={library.code ?? ''}>{text('panel.carrier.libraryError')}</p>}
        {library.works.length === 0 && library.status !== 'loading' && (
          <p data-hint="carrier-library-empty">{text('panel.carrier.libraryEmpty')}</p>
        )}
        {library.works.length > 0 && (
          <ul data-region="carrier-works">
            {library.works.map((work: any) => (
              <li key={String(work.projectId)} data-region="carrier-work" data-project-id={String(work.projectId)}>
                <ul>
                  {work.versions.map((version: any) => {
                    // R2：canonical pending 时按钮 disabled，并从 data-disabled-reason 暴露真实原因。
                    const startVersionDisabled = anyBusy || playBusy || !connected || !canOpenPlay
                      || version.versionStatus !== 'runnable';
                    const startVersionDisabledReason = carrierControlReason({
                      disabled: startVersionDisabled,
                      busy: anyBusy,
                      playBusy,
                      connected,
                      notRunnable: version.versionStatus !== 'runnable'
                    });
                    return (
                    <li
                      key={String(version.versionId)}
                      data-region="carrier-version"
                      aria-label={text('panel.carrier.versionIdentity', { versionId: String(version.versionId) })}
                      data-version-id={String(version.versionId)}
                      data-version-status={String(version.versionStatus)}
                      data-package-id={String(version.packageId)}
                      style={{ overflowWrap: 'anywhere' }}
                    >
                      <p data-field="carrier-version-title">{String(version.title)}</p>
                      <p data-field="carrier-version-author">{String(version.author)}</p>
                      <p data-field="carrier-version-identity">{text('panel.carrier.versionIdentity', { versionId: String(version.versionId) })}</p>
                      <p data-field="carrier-version-status">
                        {versionStatusLabel(text, version.versionStatus)}
                      </p>
                      <p data-field="carrier-version-bound">{text('panel.carrier.template', {
                        id: String(version.template?.id ?? ''),
                        version: String(version.template?.version ?? '')
                      })}</p>
                      <MissingList missing={version.missing} text={text} />
                      <div>
                        <button
                          type="button"
                          data-action="carrier-select-version"
                          data-version-id={String(version.versionId)}
                          aria-pressed={distribution.versionId === version.versionId}
                          disabled={anyBusy}
                          onClick={() => { controller.selectVersion(version.versionId); }}
                        >
                          {text('panel.carrier.selectVersion')}
                        </button>
                        <button
                          type="button"
                          data-action="carrier-start-version"
                          data-version-id={String(version.versionId)}
                          data-version-status={String(version.versionStatus)}
                          data-disabled-reason={startVersionDisabledReason}
                          disabled={startVersionDisabled}
                          onClick={() => { void onStartVersion(String(work.projectId), String(version.versionId)); }}
                        >
                          {text('panel.carrier.startNew')}
                        </button>
                      </div>
                      <h5>{text('panel.carrier.instances')}</h5>
                      {version.instances.length === 0 && <p data-hint="carrier-no-instances">{text('panel.carrier.noInstances')}</p>}
                      <ul>
                        {version.instances.map((instance: any) => (
                          <li
                            key={String(instance.instanceId)}
                            data-region="carrier-instance"
                            aria-label={text('panel.carrier.instanceIdentity', { instanceId: String(instance.instanceId) })}
                            data-instance-id={String(instance.instanceId)}
                            data-instance-status={String(instance.status)}
                          >
                            <p data-field="carrier-instance-identity">{text('panel.carrier.instanceIdentity', { instanceId: String(instance.instanceId) })}</p>
                            <p data-field="carrier-instance-state-version">{text('panel.carrier.instanceStateVersion', { version: String(instance.version) })}</p>
                            <span data-field="carrier-instance-status">
                              {instance.status === 'open' ? text('panel.carrier.instanceOpen') : text('panel.carrier.instanceClosed')}
                            </span>
                            <button
                              type="button"
                              data-action="carrier-reopen"
                              data-instance-id={String(instance.instanceId)}
                              data-disabled-reason={continueDisabledReason}
                              disabled={continueDisabled}
                              onClick={() => { void onReopen(String(work.projectId), String(version.versionId), String(instance.instanceId)); }}
                            >
                              {text('panel.carrier.instanceContinue')}
                            </button>
                          </li>
                        ))}
                      </ul>
                    </li>
                    );
                  })}
                </ul>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* R1：Section 不渲染任何游玩 textarea/提交/正文/关开面；游玩只在 Panel 的唯一
          ComposeFacts 区域（canonical controller 的 state.play/action/turn）进行。 */}

      {/* ------------------------------ 分发 ------------------------------ */}
      <section
        data-region="carrier-distribution"
        data-export-status={distribution.exportStatus}
        data-download-status={downloadState.status}
        data-source-id={distribution.sourceId ?? ''}
        data-version-id={distribution.versionId ?? ''}
        data-cover-source={distribution.coverSource}
      >
        <h4>{text('panel.carrier.distributionTitle')}</h4>

        <section data-region="carrier-sources" data-sources-status={sources.status}>
          <h5>{text('panel.carrier.sourcesTitle')}</h5>
          <button
            type="button"
            data-action="carrier-refresh-sources"
            disabled={anyBusy}
            onClick={() => { void controller.refreshSources(); }}
          >
            {text('panel.carrier.sourcesRefresh')}
          </button>
          {sources.status === 'loading' && <p role="status">{text('panel.carrier.sourcesLoading')}</p>}
          {sources.status === 'stale' && <p role="status" data-hint="carrier-sources-stale">{text('panel.carrier.sourcesStale')}</p>}
          {sources.status === 'error' && <p role="alert" data-hint="carrier-sources-error" data-error-code={sources.code ?? ''}>{failureText(text, sources.code)}</p>}
          {sources.items.length === 0 && sources.status !== 'loading' && (
            <p data-hint="carrier-sources-empty">{text('panel.carrier.sourcesEmpty')}</p>
          )}
          {sources.items.length > 0 && (
            <ul>
              {sources.items.map((source: any) => (
                <li key={String(source.sourceId)} data-source-id={String(source.sourceId)}>
                  <button
                    type="button"
                    data-action="carrier-select-source"
                    data-source-id={String(source.sourceId)}
                    aria-pressed={distribution.sourceId === source.sourceId}
                    disabled={anyBusy}
                    onClick={() => { controller.selectSource(source.sourceId); }}
                  >
                    {text('panel.carrier.selectSource', { title: String(source.title) })}
                  </button>
                  <span data-field="carrier-source-author">{String(source.author)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <p data-field="carrier-target" data-source-id={distribution.sourceId ?? ''} data-version-id={distribution.versionId ?? ''}>
          {selectedSource !== null
            ? text('panel.carrier.selectedSource', {
              title: String(selectedSource.title),
              author: String(selectedSource.author)
            })
            : selectedVersion !== null
              ? text('panel.carrier.selectedVersion', {
                title: String(selectedVersion.version.title),
                versionId: String(selectedVersion.version.versionId)
              })
              : text('panel.carrier.targetNone')}
        </p>

        <label htmlFor="creator-panel-carrier-cover">{text('panel.carrier.coverLabel')}</label>
        <input
          id="creator-panel-carrier-cover"
          type="file"
          accept="image/png,.png"
          data-action="carrier-cover-input"
          disabled={!connected}
          aria-describedby="creator-panel-carrier-cover-hint"
          onChange={(event) => { void onSelectCover(event as unknown as { target?: { files?: unknown; value?: string } }); }}
        />
        <p id="creator-panel-carrier-cover-hint" data-hint="carrier-cover-hint">{text('panel.carrier.coverHint')}</p>
        {coverNotice !== null && <p role="alert" data-hint="carrier-cover-error">{text(coverNotice)}</p>}
        {distribution.coverBase64 !== null && (
          <img
            alt={text('panel.carrier.coverAlt')}
            data-field="carrier-cover-preview"
            data-cover-source={distribution.coverSource}
            src={`data:${distribution.coverMediaType};base64,${distribution.coverBase64}`}
            style={{ maxWidth: '6rem', maxHeight: '6rem' }}
          />
        )}
        {distribution.coverSource === 'file' && distribution.coverFileName !== null && (
          <p data-hint="carrier-cover-selected">{text('panel.carrier.coverSelected', { name: distribution.coverFileName })}</p>
        )}
        {distribution.coverSource === 'version' && (
          <p data-hint="carrier-cover-reused">{text('panel.carrier.coverReused')}</p>
        )}
        {distribution.error !== null && (
          <p role="alert" data-hint="carrier-cover-or-export-error" data-error-code={distribution.error.code}>
            {failureText(text, distribution.error.code)}
          </p>
        )}

        <div data-region="carrier-export-actions">
          <button
            type="button"
            data-action="carrier-export-png"
            data-enabled={canExport ? 'true' : 'false'}
            disabled={!canExport}
            onClick={() => { void onExport('png'); }}
          >
            {text('panel.carrier.exportPng')}
          </button>
          <button
            type="button"
            data-action="carrier-export-archive"
            data-enabled={canExport ? 'true' : 'false'}
            disabled={!canExport}
            onClick={() => { void onExport('archive'); }}
          >
            {text('panel.carrier.exportArchive')}
          </button>
        </div>
        {exportTarget === null && <p data-hint="carrier-export-needs-target">{text('panel.carrier.exportNeedsTarget')}</p>}
        {exportBusy && <p role="status" data-hint="carrier-exporting">{text('panel.carrier.exporting')}</p>}
        {distribution.exportStatus === 'ok' && distribution.lastExport !== null && (
          <p role="status" data-hint="carrier-export-ok" data-file-name={distribution.lastExport.fileName}>
            {text('panel.carrier.exportOk', { fileName: distribution.lastExport.fileName })}
          </p>
        )}
        {/* R1 下载闭环：导出成功 ≠ 下载已发起；只有 helper 未抛才声明“下载已发起”。 */}
        <section
          data-region="carrier-download"
          data-download-status={downloadState.status}
          data-download-kind={downloadState.kind ?? ''}
          data-download-code={downloadState.code ?? ''}
          aria-live="polite"
        >
          {downloadState.status === 'pending' && <p role="status" data-hint="carrier-downloading">{text('panel.carrier.downloading')}</p>}
          {downloadState.status === 'started' && (
            <p role="status" data-hint="carrier-download-started">{text('panel.carrier.downloadStarted')}</p>
          )}
          {downloadState.status === 'failed' && (
            <p role="alert" data-hint="carrier-download-failed">{text('panel.carrier.downloadFailed')}</p>
          )}
          {downloadState.status === 'failed' && (
            <button
              type="button"
              data-action="carrier-retry-download"
              data-download-kind={downloadState.kind ?? ''}
              disabled={distribution.lastExport === null}
              onClick={() => { void onRetryDownload(); }}
            >
              {text('panel.carrier.downloadRetry')}
            </button>
          )}
          {downloadState.status === 'failed' && downloadState.code !== null && (
            <p data-hint="carrier-download-code" data-error-code={downloadState.code}>
              {failureText(text, downloadState.code)}
            </p>
          )}
        </section>
        {distribution.exportStatus === 'refused' && (
          <p role="alert" data-hint="carrier-export-refused" data-error-code={distribution.exportCode ?? ''}>
            {text('panel.carrier.exportRefused', { code: distribution.exportCode ?? '' })}
          </p>
        )}
        {distribution.exportStatus === 'error' && (
          <p role="alert" data-hint="carrier-export-error" data-error-code={distribution.exportCode ?? ''}>
            {text('panel.carrier.exportFailed')}
          </p>
        )}
        {distribution.exportStatus === 'error' && (
          <button
            type="button"
            data-action="carrier-retry-export"
            disabled={!canExport}
            onClick={() => { void onExport(lastKindRef.current); }}
          >
            {text('panel.carrier.exportRetry')}
          </button>
        )}
        <p data-hint="carrier-export-same">{text('panel.carrier.exportSame')}</p>
        <p data-hint="carrier-progress-separate">{text('panel.carrier.progressSeparate')}</p>
        <p data-hint="carrier-trust-note">{text('panel.carrier.trustNote')}</p>
      </section>
    </section>
  );
}

export default WorkCarrierJourneySection;
