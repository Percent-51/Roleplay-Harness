import { useMemo, useSyncExternalStore } from 'react';
import { getCooperativeAuthorController } from './cooperative-author-controller.mjs';
import { cooperativeAuthorTemplate } from './cooperative-author-template.mjs';
import { OriginalWorkbenchComposer } from './OriginalWorkbenchComposer.tsx';
import { OriginalWorkbenchDiff } from './OriginalWorkbenchDiff.tsx';
import { OriginalWorkbenchShell, OriginalWorkbenchResult } from './OriginalWorkbenchStream.tsx';

function PreviewValue({ value }: any): any {
  if (value === null || value === undefined) return <span>—</span>;
  if (typeof value !== 'object') return <span>{typeof value === 'boolean' ? value ? '是' : '否' : String(value)}</span>;
  if (Array.isArray(value)) return <ul className="od-stack">{value.map((item, index) => <li key={index}><PreviewValue value={item} /></li>)}</ul>;
  if (Object.hasOwn(value, '修改前') && Object.hasOwn(value, '修改后')) return <div className="od-stack">
    {Object.entries(value).filter(([key]) => !['修改前', '修改后'].includes(key)).map(([key, item]) => <div key={key}><strong>{key}：</strong><PreviewValue value={item} /></div>)}
    <div className="ws-diff-line is-del"><strong>原版：</strong><PreviewValue value={value.修改前} /></div>
    <div className="ws-diff-line is-add"><strong>新版：</strong><PreviewValue value={value.修改后} /></div>
  </div>;
  return <dl className="od-stack">{Object.entries(value).map(([key, item]) => <div className="od-field" key={key}>
    <dt><strong>{key}</strong></dt><dd style={{ margin: 0, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}><PreviewValue value={item} /></dd>
  </div>)}</dl>;
}

function EnabledAuthorWorkshop({ service, chosenWork, busy, onPublished, onStartTrialPlay, originalLayout = false }: any) {
  const controller = useMemo(() => getCooperativeAuthorController(service, { workId: chosenWork?.workId ?? '', onPublished }),
    [service, chosenWork?.workId, onPublished]);
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  const draft = state.draft;
  const queryAvailable = service.capabilities?.publicationOutcomeQuery === true && typeof service.publicationOutcome === 'function';
  const locked = busy || state.operation === 'publish' || state.operation === 'trial' || state.publicationUnknown;
  const canPreview = Boolean(draft.workId.trim() && draft.version.trim() && draft.source.trim()
    && (draft.purpose === 'new' || draft.baseVersion.trim()));
  const edit = (field: string) => (event: any) => controller.setDraft(field, event.target.value);
  if (originalLayout) {
    const confirmationAction = (<button type="button" className="btn-primary" data-native-author-action="publish" disabled={busy || Boolean(state.operation) || !state.confirmation || state.publicationUnknown && !queryAvailable}
        onClick={() => void (state.publicationUnknown ? controller.recoverPublication() : controller.publishConfirmed())}>{state.operation === 'publication-outcome' ? '正在核对此次发布…' : state.operation === 'publish' ? '正在读取发布回执…' : state.publicationUnknown ? '核对此次发布' : '确认预览并发布'}</button>);
    return <OriginalWorkbenchShell state="ready" region="od-cooperative-author" resultRevision={state.confirmation?.confirmationId ?? 0}
      composer={<OriginalWorkbenchComposer inputId="ws-edit-author-source" inputLabel="中文稿" submitOnEnter={false} nativeAuthorAction="preview"
        value={draft.source} disabled={locked} onChange={value => controller.setDraft('source', value)}
        placeholder="粘贴中文卡稿；局部稿可修改文风、玩家首次正文、人物写法等已支持内容。"
        submitDisabled={locked || Boolean(state.operation) || !canPreview} submitLabel={state.operation === 'preview' ? '正在预览…' : '预览这份稿件'}
        onSubmit={() => void controller.preview()} context={draft.purpose === 'revise' && chosenWork ? `当前作品：${chosenWork.title}` : '独立新稿 · 中文稿预览与发布'} />}>
      <OriginalWorkbenchResult>
    <div className="od-field"><strong>中文卡稿 · 预览与发布</strong>
      <span>确认后另建新版试玩档，原作品版本和原档不换绑。制作助手模型尚未接入本端。</span></div>
    <div className="form-field"><label className="form-label" htmlFor="ws-author-purpose">制作目标</label>
      <select id="ws-author-purpose" className="form-select" value={draft.purpose} disabled={locked} onChange={edit('purpose')}>
        {chosenWork && <option value="revise">修订当前作品《{chosenWork.title}》</option>}<option value="new">新建自己的作品</option>
      </select></div>
    <div className="form-field"><label className="form-label" htmlFor="ws-author-work-id">作品 ID</label>
      <input id="ws-author-work-id" className="form-input" value={draft.workId} readOnly={draft.purpose === 'revise'} disabled={locked} onChange={edit('workId')} /></div>
    <div className="od-grid" style={{ '--od-cols': 2, '--od-gap': '16px' } as any}>
      {draft.purpose === 'revise' && <div className="form-field"><label className="form-label" htmlFor="ws-author-base-version">准确旧版</label>
        <input id="ws-author-base-version" className="form-input" value={draft.baseVersion} disabled={locked} onChange={edit('baseVersion')} /></div>}
      <div className="form-field"><label className="form-label" htmlFor="ws-author-version">新版号</label>
        <input id="ws-author-version" className="form-input" value={draft.version} disabled={locked} onChange={edit('version')} /></div>
    </div>
    <div className="form-field"><label className="form-label" htmlFor="ws-author-mode">稿件方式</label>
      <select id="ws-author-mode" className="form-select" value={draft.mode} disabled={locked || draft.purpose === 'new'} onChange={edit('mode')}>
        <option value="full">完整中文卡稿</option><option value="patch">局部修改稿</option>
      </select></div>
        <div className="form-field"><label className="form-label" htmlFor="ws-edit-author-source">中文稿</label>
      {draft.purpose === 'new' && <div className="od-field"><button type="button" className="btn-secondary" data-native-author-action="template" disabled={locked || Boolean(state.operation) || Boolean(draft.source)}
        onClick={() => { controller.setDraft('source', cooperativeAuthorTemplate); if (!draft.version) controller.setDraft('version', '0.1.0'); }}>使用中文模板</button>
        <span>载入项目原「值班站」模板，修改后填写自己的作品 ID。已有稿件不覆盖；载入不会预览、发布或调用模型。</span></div>}
          <span className="rph-session-status">原稿读取接口尚未提供；此处不自动填充。内置作品和无权版本由宿主拒绝修订。</span>
        </div>
    {state.error && <div className="rph-banner is-error" role="alert"><span>{state.error.message}</span><code>{state.error.code}</code>
      {state.error.line !== undefined && <span>稿件行：{state.error.line}</span>}{state.error.field && <span>字段：{state.error.field}</span>}</div>}
    {state.notice && <p className="rph-notice-line" role="status">{state.notice}</p>}
        {!state.confirmation && confirmationAction}
      </OriginalWorkbenchResult>
      {state.confirmation && <OriginalWorkbenchResult><div data-region="od-author-preview" data-confirmation-id={state.confirmation.confirmationId}>
        <OriginalWorkbenchDiff key={state.confirmation.confirmationId} summary="本次确认的预览" actions={confirmationAction}>
          <PreviewValue value={state.confirmation.preview} />
        </OriginalWorkbenchDiff>
      </div></OriginalWorkbenchResult>}
    {state.publicationUnknown && <p className="rph-notice-line" role="status">{queryAvailable ? '这次发布回执未确认，稿件与确认标识保留。请只读核对此次发布，不再次发布、重做预览或另建档。' : '原只读发布查询尚未接入；稿件与确认标识保留，不再次发布。'}</p>}
      {state.published && <OriginalWorkbenchResult>
        <div className="od-workshop-post-edit" data-region="od-author-published"><div className="od-field">
      <strong>已发布《{state.published.title}》</strong><span>这份已确认稿的试玩档：{state.published.target.sessionId}。当前新编辑须重新预览，不能替换此档。</span></div>
      <button type="button" className="btn-primary" data-native-author-action="trial" disabled={locked || Boolean(state.operation)}
        onClick={() => void controller.startTrial(onStartTrialPlay)}>{state.operation === 'trial' ? '正在打开已发布档…' : '试玩已发布版本'}</button></div>
      </OriginalWorkbenchResult>}
    </OriginalWorkbenchShell>;
  }
  return <section className="clean-panel od-stack" style={{ '--od-gap': '16px' } as any} data-region="od-cooperative-author">
    <div className="od-field"><strong>中文卡稿 · 预览与发布</strong>
      <span>确认后另建新版试玩档，原作品版本和原档不换绑。制作助手模型尚未接入本端。</span></div>
    <div className="form-field"><label className="form-label" htmlFor="ws-author-purpose">制作目标</label>
      <select id="ws-author-purpose" className="form-select" value={draft.purpose} disabled={locked} onChange={edit('purpose')}>
        {chosenWork && <option value="revise">修订当前作品《{chosenWork.title}》</option>}<option value="new">新建自己的作品</option>
      </select></div>
    <div className="form-field"><label className="form-label" htmlFor="ws-author-work-id">作品 ID</label>
      <input id="ws-author-work-id" className="form-input" value={draft.workId} readOnly={draft.purpose === 'revise'} disabled={locked} onChange={edit('workId')} /></div>
    <div className="od-grid" style={{ '--od-cols': 2, '--od-gap': '16px' } as any}>
      {draft.purpose === 'revise' && <div className="form-field"><label className="form-label" htmlFor="ws-author-base-version">准确旧版</label>
        <input id="ws-author-base-version" className="form-input" value={draft.baseVersion} disabled={locked} onChange={edit('baseVersion')} /></div>}
      <div className="form-field"><label className="form-label" htmlFor="ws-author-version">新版号</label>
        <input id="ws-author-version" className="form-input" value={draft.version} disabled={locked} onChange={edit('version')} /></div>
    </div>
    <div className="form-field"><label className="form-label" htmlFor="ws-author-mode">稿件方式</label>
      <select id="ws-author-mode" className="form-select" value={draft.mode} disabled={locked || draft.purpose === 'new'} onChange={edit('mode')}>
        <option value="full">完整中文卡稿</option><option value="patch">局部修改稿</option>
      </select></div>
    <div className="form-field"><label className="form-label" htmlFor="ws-edit-author-source">中文稿</label>
      {draft.purpose === 'new' && <div className="od-field"><button type="button" className="btn-secondary" data-native-author-action="template" disabled={locked || Boolean(state.operation) || Boolean(draft.source)}
        onClick={() => { controller.setDraft('source', cooperativeAuthorTemplate); if (!draft.version) controller.setDraft('version', '0.1.0'); }}>使用中文模板</button>
        <span>载入项目原「值班站」模板，修改后填写自己的作品 ID。已有稿件不覆盖；载入不会预览、发布或调用模型。</span></div>}
      <textarea id="ws-edit-author-source" className="form-textarea" rows={14} value={draft.source} disabled={locked}
        placeholder="粘贴中文卡稿；局部稿可修改文风、玩家首次正文、人物写法等已支持内容。" onChange={edit('source')} />
      <span className="rph-session-status">原稿读取接口尚未提供；此处不自动填充。内置作品和无权版本由宿主拒绝修订。</span>
    </div>
    {state.error && <div className="rph-banner is-error" role="alert"><span>{state.error.message}</span><code>{state.error.code}</code>
      {state.error.line !== undefined && <span>稿件行：{state.error.line}</span>}{state.error.field && <span>字段：{state.error.field}</span>}</div>}
    {state.notice && <p className="rph-notice-line" role="status">{state.notice}</p>}
    {state.confirmation && <details className="fold-box" open data-region="od-author-preview"><summary className="fold-trigger">本次确认的预览</summary>
      <div className="fold-content"><PreviewValue value={state.confirmation.preview} /></div></details>}
    <div className="od-row" style={{ '--od-gap': '10px' } as any}>
      <button type="button" className="btn-secondary" data-native-author-action="preview" disabled={locked || Boolean(state.operation) || !canPreview} onClick={() => void controller.preview()}>
        {state.operation === 'preview' ? '正在预览…' : '预览这份稿件'}</button>
      <button type="button" className="btn-primary" data-native-author-action="publish" disabled={busy || Boolean(state.operation) || !state.confirmation || state.publicationUnknown && !queryAvailable}
        onClick={() => void (state.publicationUnknown ? controller.recoverPublication() : controller.publishConfirmed())}>{state.operation === 'publication-outcome' ? '正在核对此次发布…' : state.operation === 'publish' ? '正在读取发布回执…' : state.publicationUnknown ? '核对此次发布' : '确认预览并发布'}</button>
    </div>
    {state.publicationUnknown && <p className="rph-notice-line" role="status">{queryAvailable ? '这次发布回执未确认，稿件与确认标识保留。请只读核对此次发布，不再次发布、重做预览或另建档。' : '原只读发布查询尚未接入；稿件与确认标识保留，不再次发布。'}</p>}
    {state.published && <div className="od-workshop-post-edit" data-region="od-author-published"><div className="od-field">
      <strong>已发布《{state.published.title}》</strong><span>这份已确认稿的试玩档：{state.published.target.sessionId}。当前新编辑须重新预览，不能替换此档。</span></div>
      <button type="button" className="btn-primary" data-native-author-action="trial" disabled={locked || Boolean(state.operation)}
        onClick={() => void controller.startTrial(onStartTrialPlay)}>{state.operation === 'trial' ? '正在打开已发布档…' : '试玩已发布版本'}</button></div>}
  </section>;
}

export function CooperativeAuthorWorkshop(props: any) {
  if (!props.service && props.originalLayout) return <OriginalWorkbenchShell state="unavailable" region="od-cooperative-author-unavailable"
    composer={<OriginalWorkbenchComposer inputId="ws-edit-author-source" inputLabel="中文稿" submitOnEnter={false} disabled
      placeholder="当前宿主未声明中文稿预览与发布能力" submitLabel="预览这份稿件" />}>
    <OriginalWorkbenchResult><strong>中文稿预览与发布尚未接入</strong><p>当前未连接 Living-World 作者工坊。原档游玩与保存仍可使用。</p></OriginalWorkbenchResult>
  </OriginalWorkbenchShell>;
  if (!props.service) return <section className="clean-panel od-field" data-region="od-cooperative-author-unavailable">
    <strong>中文稿预览与发布尚未接入</strong><span>当前未连接 Living-World 作者工坊。原档游玩与保存仍可使用。</span></section>;
  return <EnabledAuthorWorkshop {...props} />;
}
