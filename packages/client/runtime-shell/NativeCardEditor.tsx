import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { NativeCardOperations } from './NativeCardOperations.tsx';
import { NativeCardCollectionEditor } from './NativeCardCollectionEditor.tsx';
import { NativeAlternateGreetingsEditor } from './NativeAlternateGreetingsEditor.tsx';
import { editAlternateGreetings } from './native-alternate-greetings-model.mjs';
import { editNativeCardCollection, removeNativeCardCollectionEntry, addNativeCardCollectionEntry, editNativeCardCollectionRule, moveNativeCardCollectionEntry } from './native-card-collection-model.mjs';
import { OriginalWorkbenchDiff, OriginalWorkbenchDiffField } from './OriginalWorkbenchDiff.tsx';
import { CollectionDiff } from './CollectionDiff.tsx';
import { WorkbenchTextDiff } from './WorkbenchTextDiff.tsx';
import { ImportFieldDiagnostics, type FieldDiagnostics } from './ImportFieldDiagnostics.tsx';
import { StateKeyDriftDiagnostics } from './StateKeyDriftDiagnostics.tsx';
import { createNativeCardEditorView, nativeEditingScopeKey, nativeCardFields, nativeCardInputValue,
  nativeCardChanges, nativeCardDiffs, nativeCardReadDiffs } from './native-card-editor-view.mjs';

type CardScope = { instanceId: string; runtimeId: 'rph' | 'sillytavern' | 'agent-tavern'; kind: 'card'; workId: string; sessionId: string | null };
type CardField = { id: string; present: boolean; value?: unknown; writable: boolean };
type CardDTO = { contract: 'native-editing@1'; scope: CardScope; revision: string; fields: CardField[];
  fieldDiagnostics?: FieldDiagnostics;
  worldbookDiagnostics?: any;
  stateKeyDriftDiagnostics?: any;
  capabilities: { operations: { reloadPreview: boolean } } };
export type NativeCardEditorProps = {
  scope: CardScope;
  service: { read(scope: CardScope): Promise<CardDTO>; save(input: { scope: CardScope; revision: string; changes: unknown[] }): Promise<CardDTO> } | null;
  operationsService?: { readOperations(scope: CardScope): Promise<any>; operate(input: any): Promise<any> } | null;
  onSaved?: (result: { dto: CardDTO; previous: CardDTO; changes: unknown[]; diffs: unknown[] }) => void | Promise<void>;
  onError?: (error: unknown) => void;
  onPreview?: (input: { dto: CardDTO }) => boolean | Promise<boolean>;
  disabled?: boolean;
  isWriteBlocked?: () => boolean;
  onAgentDraftPort?: (port: any) => void;
  visibleFieldIds?: string[];
};

/** Embedded in the existing workshop. Preview and host authority remain with its parent. */
export function NativeCardEditor({ scope, service, operationsService, onSaved, onError, onPreview, disabled = false, isWriteBlocked, onAgentDraftPort, visibleFieldIds }: NativeCardEditorProps) {
  const callbacks = useRef({ onSaved, onError, disabled, isWriteBlocked }); callbacks.current = { onSaved, onError, disabled, isWriteBlocked };
  const previewTask = useRef(false), [previewRunning, setPreviewRunning] = useState(false), [previewFailure, setPreviewFailure] = useState<unknown>(null), [previewFailurePresent, setPreviewFailurePresent] = useState(false);
  const scopeKey = nativeEditingScopeKey(scope), formId = useId();
  const view = useMemo(() => createNativeCardEditorView({ service, operationsService, scope,
    onSaved: result => callbacks.current.onSaved?.(result), onError: error => callbacks.current.onError?.(error), isWriteBlocked: () => previewTask.current || callbacks.current.disabled || callbacks.current.isWriteBlocked?.() === true }), [service, operationsService, scopeKey]);
  const state = useSyncExternalStore(view.subscribe, view.getSnapshot, view.getSnapshot);
  const previewVisibleOwner = useRef<object | null>(null), [previewFailureOwner, setPreviewFailureOwner] = useState<object | null>(null);
  useEffect(() => { previewVisibleOwner.current = view; return () => { if (previewVisibleOwner.current === view) previewVisibleOwner.current = null; }; }, [view]);
  useEffect(() => { view.activate(); void view.load(); return () => view.dispose(); }, [view]);
  useEffect(() => { onAgentDraftPort?.(view); return () => onAgentDraftPort?.(null); }, [view, onAgentDraftPort]);
  const busy = previewRunning || ['loading', 'saving', 'reading', 'operations-reading', 'operating'].includes(state.phase);
  const writeDisabled = busy || disabled;
  let changes: any[] = [], inputError: any = null;
  if (state.dto) { try { changes = nativeCardChanges(state.dto, state.drafts); } catch (error) { inputError = error; } }
  const diffs = state.dto ? nativeCardDiffs(state.dto, changes) : [];
  const readDiffs = state.currentDto ? nativeCardReadDiffs(state.dto, state.currentDto) : [];
  const canPreview = Boolean(onPreview && state.dto && state.dto.fields.some((field: CardField) => field.writable)
    && !busy && !disabled && !Object.keys(state.drafts).length && !state.recoveryRequired && !state.operationNeedsReview && !state.operationDraft);
  const preview = async () => {
    if (!canPreview || previewTask.current || callbacks.current.disabled || callbacks.current.isWriteBlocked?.() === true || !onPreview) return;
    const current = view.getSnapshot();
    if (!current.dto || current.phase !== 'ready' || Object.keys(current.drafts).length || current.recoveryRequired || current.operationNeedsReview || current.operationDraft) return;
    previewTask.current = true; setPreviewRunning(true); setPreviewFailure(null); setPreviewFailurePresent(false);
    const acceptedOwner = view, acceptedOnError = callbacks.current.onError;
    try { await onPreview({ dto: current.dto }); }
    catch (error) {
      try { acceptedOnError?.(error); } catch { /* Private error reporting cannot replace the preview failure. */ }
      if (previewVisibleOwner.current === acceptedOwner) { setPreviewFailureOwner(acceptedOwner); setPreviewFailure(error); setPreviewFailurePresent(true); }
    }
    finally { previewTask.current = false; if (previewVisibleOwner.current) setPreviewRunning(false); }
  };
  const renderDiff = (diff: any, beforeDTO: any, afterField: any) => {
    const beforeField = beforeDTO.fields.find((item: CardField) => item.id === diff.id) ?? { present: false };
    return diff.id === 'worldbook' || diff.id === 'regex'
    ? <CollectionDiff key={diff.id} runtimeId={scope.runtimeId} fieldId={diff.id} label={diff.label}
      before={beforeField} after={afterField}
      beforeText={diff.before} afterText={diff.after} />
    : !nativeCardFields[diff.id].json && beforeField.present && afterField?.present
      && typeof beforeField.value === 'string' && typeof afterField.value === 'string'
      ? <div key={diff.id} data-diff-field={diff.id} className="od-stack" style={{ gap: 8 }}>
        <strong style={{ fontSize: 14 }}>{diff.label}</strong>
        <WorkbenchTextDiff before={beforeField.value} after={afterField.value} beforeText={diff.before} afterText={diff.after} />
      </div>
    : <OriginalWorkbenchDiffField key={diff.id} fieldId={diff.id} label={diff.label} before={diff.before} after={diff.after} />;
  };
  const errorText = (error: any) => `${error?.code ? `${error.code}：` : ''}${error?.message ?? (error === '' ? '操作失败（原拒绝值为空字符串）。' : String(error))}`;
  return <section className="od-stack" data-region="native-card-editor" data-work-id={scope.workId} aria-label="原生卡字段编辑" style={{ gap: 20, minWidth: 0 }}>
    <header className="od-stack" style={{ gap: 8 }}>
      <h3 style={{ margin: 0 }}>卡字段编辑</h3>
      <p style={{ margin: 0, color: 'var(--text-secondary)' }}>保存前核对差额。世界书与正则保留完整原对象。</p>
      {scope.runtimeId === 'agent-tavern' && <p className="od-ws-field-hint">变量初值在 schema 的 initial 中。保存后新局生效，旧局保留原作品版本。脚本、iframe 与原平台 UI 引擎仅原生。</p>}
      {view.isCreationDraft() && <p role="status">独立新建工作草稿 · 不可用此处保存覆写原卡，发布入口待连接。</p>}
    </header>
    {busy && !['operations-reading','operating'].includes(state.phase) && <p role="status" aria-live="polite">{state.phase === 'saving' ? '正在保存并核对原卡…' : '正在读取原卡…'}</p>}
    {state.errorPresent && <div role="alert" className="od-stack" style={{ gap: 8 }}>
      <p style={{ margin: 0 }}>{errorText(state.error)}</p>
      {state.error?.committed && <p style={{ margin: 0 }}>原保存已提交。请先重读核对实存，输入仍保留；不要再次提交同次保存。</p>}
    </div>}
    {!state.dto && !busy && <button type="button" className="mrs-quiet" onClick={() => void view.reread()}>重新读取原卡</button>}
    {state.dto && <>
      {scope.runtimeId === 'agent-tavern' && <ImportFieldDiagnostics value={state.dto.fieldDiagnostics} />}
      {scope.runtimeId === 'agent-tavern' && (!visibleFieldIds || visibleFieldIds.includes('stateSchema'))
        && <StateKeyDriftDiagnostics value={state.dto.stateKeyDriftDiagnostics} />}
      <div className="od-ws-fields" style={{ gap: 20 }}>
        {state.dto.fields.filter((field: CardField) => nativeCardFields[field.id] && (!visibleFieldIds || visibleFieldIds.includes(field.id))).map((field: CardField) => {
          const definition = nativeCardFields[field.id], draft = state.drafts[field.id], id = `${formId}-${field.id}`;
          const collection = field.id === 'worldbook' || field.id === 'regex';
          const alternate = scope.runtimeId === 'sillytavern' && field.id === 'alternateGreetings';
          const fieldInput = <textarea id={id} aria-label={definition.label} rows={definition.json ? 8 : field.id === 'name' ? 2 : 5}
            readOnly={!field.writable} disabled={writeDisabled || draft?.deleted === true}
            value={draft?.text ?? nativeCardInputValue(field)}
            placeholder={!field.present ? definition.json ? '输入完整 JSON 以新增此字段' : '输入内容以新增此字段' : undefined}
            spellCheck={!definition.json} style={{ width: '100%', boxSizing: 'border-box', resize: 'vertical', fontSize: 14, lineHeight: 1.6, minHeight: definition.json ? 160 : 64 }}
            onChange={event => view.edit(field.id, event.target.value)} />;
          return <div key={field.id} className="od-ws-field-row" data-field-id={field.id}>
            <label htmlFor={id} className="od-ws-field-check" style={{ fontSize: 14 }}><strong>{definition.label}</strong></label>
            <p className="od-ws-field-hint" style={{ fontSize: 14, color: 'var(--text-secondary)' }}>{!field.present ? '原卡未设置' : field.value === '' ? '原卡为空文本' : definition.json ? '完整 JSON 对象／数组' : '原卡已有值'}{!field.writable ? ' · 当前只读' : ''}</p>
            {collection || alternate ? <details style={{ marginBottom: 16 }}><summary style={{ cursor: 'pointer', paddingBlock: 8 }}>完整 JSON 编辑</summary>{fieldInput}</details> : fieldInput}
            {alternate && <NativeAlternateGreetingsEditor key={`${scopeKey}-${field.id}`} owner={view}
              text={draft?.text ?? nativeCardInputValue(field)} present={field.present || !!draft} deleted={draft?.deleted === true}
              writable={field.writable} disabled={writeDisabled || state.recoveryRequired || state.operationNeedsReview}
              onChange={({ sourceText, present, action, index, value }) => {
                const current = view.getSnapshot(), currentField = current.dto?.fields.find((item: CardField) => item.id === field.id);
                if (!currentField || current.drafts[field.id]?.deleted || !currentField.writable || writeDisabled
                  || current.recoveryRequired || current.operationNeedsReview || callbacks.current.disabled
                  || callbacks.current.isWriteBlocked?.() === true
                  || ['loading', 'saving', 'reading', 'operations-reading', 'operating'].includes(current.phase)) return null;
                const currentText = current.drafts[field.id]?.text ?? nativeCardInputValue(currentField);
                const currentPresent = currentField.present || !!current.drafts[field.id];
                if (currentText !== sourceText || currentPresent !== present) return null;
                const next = editAlternateGreetings({ text: currentText, present: currentPresent, action, index, value });
                view.edit(field.id, next.text); return { index: next.index };
              }} />}
            {collection && <NativeCardCollectionEditor key={`${scopeKey}-${field.id}`} owner={view} runtimeId={scope.runtimeId} fieldId={field.id as 'worldbook' | 'regex'}
              worldbookDiagnostics={field.id === 'worldbook' ? state.dto.worldbookDiagnostics : undefined}
              text={draft?.text ?? nativeCardInputValue(field)} present={field.present || !!draft} deleted={draft?.deleted === true}
              writable={field.writable} disabled={writeDisabled}
              addDisabled={state.recoveryRequired || state.operationNeedsReview}
              ruleDisabled={state.recoveryRequired || state.operationNeedsReview}
              moveDisabled={state.recoveryRequired || state.operationNeedsReview}
              onMove={scope.runtimeId === 'sillytavern' && field.id === 'regex' ? ({ sourceText, index, delta }) => {
                const current = view.getSnapshot(), currentField = current.dto?.fields.find((item: CardField) => item.id === field.id);
                if (!currentField || current.drafts[field.id]?.deleted || !currentField.writable || writeDisabled
                  || current.recoveryRequired || current.operationNeedsReview || callbacks.current.disabled
                  || callbacks.current.isWriteBlocked?.() === true
                  || ['loading', 'saving', 'reading', 'operations-reading', 'operating'].includes(current.phase)) return null;
                const currentText = current.drafts[field.id]?.text ?? nativeCardInputValue(currentField);
                if (currentText !== sourceText) return null;
                try {
                  const next = moveNativeCardCollectionEntry({ runtimeId: scope.runtimeId, fieldId: field.id, text: currentText, index, delta });
                  view.edit(field.id, next.text);
                  return view.getSnapshot().drafts[field.id]?.text === next.text ? { index: next.index } : null;
                } catch (error) {
                  try { callbacks.current.onError?.(error); } catch { /* Preserve the native order Error. */ }
                  throw error;
                }
              } : undefined}
              onRule={({ sourceText, index, key, value }) => {
                const current = view.getSnapshot(), currentField = current.dto?.fields.find((item: CardField) => item.id === field.id);
                if (!currentField || current.drafts[field.id]?.deleted || !currentField.writable || writeDisabled
                  || current.recoveryRequired || current.operationNeedsReview || callbacks.current.disabled
                  || callbacks.current.isWriteBlocked?.() === true
                  || ['loading', 'saving', 'reading', 'operations-reading', 'operating'].includes(current.phase)) return false;
                const currentText = current.drafts[field.id]?.text ?? nativeCardInputValue(currentField);
                if (currentText !== sourceText) return false;
                try {
                  view.edit(field.id, editNativeCardCollectionRule({ runtimeId: scope.runtimeId, fieldId: field.id, text: currentText, index, key, value }));
                  return true;
                } catch (error) {
                  try { callbacks.current.onError?.(error); } catch { /* Preserve the native rule Error. */ }
                  throw error;
                }
              }}
              onEdit={({ sourceText, index, key, value }) => {
                const current = view.getSnapshot(), currentField = current.dto?.fields.find((item: CardField) => item.id === field.id);
                if (!currentField || current.drafts[field.id]?.deleted || !currentField.writable || writeDisabled
                  || callbacks.current.disabled || callbacks.current.isWriteBlocked?.() === true
                  || ['loading', 'saving', 'reading', 'operations-reading', 'operating'].includes(current.phase)) return false;
                const currentText = current.drafts[field.id]?.text ?? nativeCardInputValue(currentField);
                if (currentText !== sourceText) return false;
                view.edit(field.id, editNativeCardCollection({ runtimeId: scope.runtimeId, fieldId: field.id, text: currentText, index, key, value }));
                return true;
              }} onRemove={({ sourceText, index }) => {
                const current = view.getSnapshot(), currentField = current.dto?.fields.find((item: CardField) => item.id === field.id);
                if (!currentField || current.drafts[field.id]?.deleted || !currentField.writable || writeDisabled
                  || callbacks.current.disabled || callbacks.current.isWriteBlocked?.() === true
                  || ['loading', 'saving', 'reading', 'operations-reading', 'operating'].includes(current.phase)) return false;
                const currentText = current.drafts[field.id]?.text ?? nativeCardInputValue(currentField);
                if (currentText !== sourceText) return false;
                view.edit(field.id, removeNativeCardCollectionEntry({ runtimeId: scope.runtimeId, fieldId: field.id, text: currentText, index }));
                return true;
              }} onAdd={({ sourceText, present }) => {
                const current = view.getSnapshot(), currentField = current.dto?.fields.find((item: CardField) => item.id === field.id);
                if (!currentField || current.drafts[field.id]?.deleted || !currentField.writable || writeDisabled
                  || current.recoveryRequired || current.operationNeedsReview || callbacks.current.disabled
                  || callbacks.current.isWriteBlocked?.() === true
                  || ['loading', 'saving', 'reading', 'operations-reading', 'operating'].includes(current.phase)) return null;
                const currentText = current.drafts[field.id]?.text ?? nativeCardInputValue(currentField);
                const currentPresent = currentField.present || !!current.drafts[field.id];
                if (currentText !== sourceText || currentPresent !== present) return null;
                try {
                  const next = addNativeCardCollectionEntry({ runtimeId: scope.runtimeId, fieldId: field.id, text: currentText, present: currentPresent });
                  view.edit(field.id, next.text);
                  return { index: next.index };
                } catch (error) {
                  try { callbacks.current.onError?.(error); } catch { /* Preserve the constructor Error. */ }
                  throw error;
                }
              }} />}
            {field.writable && <label className="od-ws-field-check" style={{ marginTop: 8 }}>
              <input type="checkbox" checked={draft?.deleted === true} disabled={writeDisabled} onChange={event => view.remove(field.id, event.target.checked)} />移除此字段
            </label>}
          </div>;
        })}
      </div>
      {view.hasOperations() && <NativeCardOperations key={scopeKey} view={view} state={state} disabled={disabled} hasWorkshopPreview={Boolean(onPreview)} />}
      {inputError && <p role="alert">{errorText(inputError)}</p>}
      {diffs.length > 0 && <OriginalWorkbenchDiff summary={`待保存差额 · ${diffs.length} 个字段`}>
        {diffs.map(diff => { const change = changes.find(item => item.id === diff.id); return renderDiff(diff, state.dto,
          change.delete ? { present: false } : { present: true, value: change.value }); })}
      </OriginalWorkbenchDiff>}
      {state.recoveryRequired && <div className="od-stack" style={{ gap: 12 }} data-region="native-card-recovery">
        <p style={{ margin: 0 }}>输入已保留。先重读当前卡，核对后再选择是否继续编辑。</p>
        <button type="button" className="mrs-quiet" disabled={busy} onClick={() => void view.reread()}>重读当前卡并保留输入</button>
        {state.currentDto && <>
          <OriginalWorkbenchDiff summary={readDiffs.length ? `原基线 → 当前实存 · ${readDiffs.length} 个字段` : '当前实存与原基线字段相同'}>
            {readDiffs.map(diff => renderDiff(diff, state.dto, state.currentDto.fields.find((item: CardField) => item.id === diff.id) ?? { present: false }))}
          </OriginalWorkbenchDiff>
          <button type="button" className="mrs-quiet" disabled={writeDisabled} onClick={() => view.adoptCurrent()}>以当前版本继续编辑</button>
        </>}
      </div>}
      <div className="ws-diff-actions" style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
        <button type="button" className="mrs-primary" disabled={writeDisabled || !!inputError || !changes.length || state.recoveryRequired || state.operationNeedsReview} onClick={() => void view.save()}>保存字段差额</button>
        <button type="button" className="mrs-quiet" disabled={writeDisabled || !Object.keys(state.drafts).length} onClick={() => view.discard()}>舍弃输入</button>
        {!state.recoveryRequired && <button type="button" className="mrs-quiet" disabled={busy} onClick={() => void view.reread()}>重读当前卡并保留输入</button>}
        {onPreview && <button type="button" className="mrs-quiet" data-native-card-action="preview" disabled={!canPreview}
          title={canPreview ? '明确打开所选作品的独立试玩档，不修改原档' : '请先保存或舍弃输入并完成核对，再试玩已选作品'}
          onClick={() => void preview()}>{previewRunning ? '正在打开试玩…' : '试玩所选作品'}</button>}
      </div>
      {previewFailurePresent && previewFailureOwner === view && <p role="alert">试玩未完成：{errorText(previewFailure)}</p>}
      {state.saved && state.savedResult && <OriginalWorkbenchDiff summary="已保存并核对的字段差额">
        {state.savedResult.diffs.map(diff => renderDiff(diff, state.savedResult.previous,
          state.savedResult.dto.fields.find((item: CardField) => item.id === diff.id) ?? { present: false }))}
      </OriginalWorkbenchDiff>}
      {state.saved && <p role="status" aria-live="polite">已保存并读回原卡。{state.dto.capabilities.operations.reloadPreview === false ? onPreview ? '当前底座不支持直接刷新预览，可使用上方“试玩所选作品”入口。' : '当前底座不支持直接刷新预览，工坊试玩入口尚未连接。' : ''}</p>}
      {state.previewErrorPresent && <p role="alert">卡已保存，预览消费失败：{errorText(state.previewError)}</p>}
    </>}
  </section>;
}
