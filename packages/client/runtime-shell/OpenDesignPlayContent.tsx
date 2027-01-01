import type { ComponentType, ReactNode, Ref, SyntheticEvent } from 'react';
import { Fragment, useState } from 'react';
import { WorkFrame } from './UnifiedRuntimeShell';
import { WorkLayers } from './WorkLayers';
import { MASCOT_ASSETS } from './mascot-assets.mjs';
import { OriginalReadingChapter, OriginalReadingMessage, OriginalReadingWelcome } from './OriginalReadingPresentation.tsx';
import { MessageActionBar } from './MessageActionBar.tsx';
import { PlayMessageMutation } from './PlayMessageMutation.tsx';
import {MessageRevisionHistory} from './MessageRevisionHistory.tsx';
import { CustomUiPlaySlots } from './custom-ui/CustomUiPlaySlots.tsx';
import { CooperativeVisualUi } from './CooperativeVisualUi.tsx';
import { OriginalCardUi, OriginalHelperScripts } from './OriginalCardUi.tsx';
import { AgentTavernPlayHints } from './AgentTavernPlayHints.tsx';
import { SettlementMemoryNotice } from './SettlementMemoryNotice.tsx';
import { messageActionId } from './saved-play-operation.mjs';
import { TemporaryNarrative } from './TemporaryNarrative.tsx';
import { readTemporaryNarrative } from './temporary-narrative.mjs';
import { messageCopyText } from './message-reading.mjs';
import type { MessageQuote } from './MessageQuotePreview.tsx';
import { MessageReadingProvider } from './MessageReadingState.tsx';
import { MessageMediaAttachments } from './MessageMediaAttachments.tsx';
import { MessageMediaActions } from './MessageMediaActions.tsx';
import { projectMessageDisplay } from './message-display.mjs';
import { displayRulesForFloor } from './display-depth.mjs';
import type { TurnMediaSelection } from './MessageMediaActions.tsx';
import { StaticDisplayContext } from './MessageDisplay.tsx';

type PlayContentProps = {
  customUi?: any;
  cardUiCapabilities?: any;
  visualUi?: any;
  draft?: string;
  cardDisplay?: ReactNode | ((renderMessageActions: (messageId: string) => ReactNode) => ReactNode);
  reading: {
    play: any; title: string; lastTitle: string | null; resumeBlocked: boolean;
    hideReading: boolean; generating: boolean; generationLabel: string;
    editById: Map<string, { actionId: string; label: string }>; editBlocked: boolean;
    trialBanner: ReactNode; statusBanners: ReactNode; failureBanner?: ReactNode; readingEndButton: ReactNode;
  };
  slots: { story: Ref<HTMLDivElement>; overlays: Ref<HTMLDivElement> };
  frames: { author: Ref<HTMLIFrameElement>; execution: Ref<HTMLIFrameElement>;
    stage: any; messages: any; LayerFrame: ComponentType<any> };
  presentation: { visible: boolean; executionTakeover: boolean; playVisible: boolean; actionsBlocked: boolean; cardUi?: boolean };
  actions: { resumeLast: () => void; openWorks: () => void; copyMessage: (text: string) => void;
    quoteMessage?: (quote: MessageQuote) => void;
    editMessage: (id: string, button: HTMLButtonElement) => void; layerAction: (id: string) => unknown;
    messageMutation?: (operation: string, payload: any) => unknown; suggestAction?: (id: string) => unknown; forkMessage?: (id: string) => unknown;
    generateMedia?: (messageId: string, selection: TurnMediaSelection) => Promise<any>;
    mediaConfiguration?: any; novelAiPresets?: any[];
    originalUiCommand?: (payload: any, expectedRevision: number) => unknown; plainText?: () => void };
  surfaceEvents: { authorLoad: (event: SyntheticEvent<HTMLIFrameElement>, play: any) => void;
    authorError: (event: SyntheticEvent<HTMLIFrameElement>) => void; messageError: () => void;
    executionError: () => void; layerError: () => void };
};

/** 阅读与原卡呈现槽；状态、DOM采用、滚动与文档生命周期均由Root持有。 */
export function OpenDesignPlayContent({ reading, slots, frames, presentation, actions, surfaceEvents, customUi, cardUiCapabilities, visualUi, draft, cardDisplay }: PlayContentProps) {
  const { play } = reading;
  // 输入岛「卡片 UI」总开关：关掉后只留纯文字气泡。
  const cardUiVisible = presentation.playVisible && presentation.cardUi !== false;
  // 阅读层传绝对楼层号；先把卡的「距最新消息」深度窗口映射到该楼层，避免 maxDepth 误杀主笔楼。
  const renderedDisplayRules = play ? displayRulesForFloor(play.displayRules, play.messages.length - 1) : undefined;
  const opening = play?.messages.find((row: any) => row.messageId === 'opening');
  const openingHasMessagePanels = opening && projectMessageDisplay(opening.displayText ?? opening.text,
    { runtimeId: play.runtimeId, rules: play.displayRules, depth: 0 }).authorPanels?.length > 0;
  const originalUiPlay = openingHasMessagePanels && play.originalUi ? { ...play, originalUi: { ...play.originalUi,
    templates: play.originalUi.templates.filter((row: any) => row.id !== 'original-opening') } } : play;
  const originalOpeningVisible = cardUiVisible && !!actions.originalUiCommand &&
    originalUiPlay?.originalUi?.templates.some((row: any) => row.id === 'original-opening' && row.placement === 'top');
  const temporary = readTemporaryNarrative(play);
  const [registeredSurfaceIds, setRegisteredSurfaceIds] = useState<string[]>([]);
  const deterministicUi = ['cooperative-rp-runtime','agent-tavern','agent-tavern-runtime'].includes(play?.runtimeId) ? play.visualUi ?? visualUi : null;
  const activeSurfaceIds = customUi && customUi.state?.getSnapshot().revision !== null && play?.memoryScope &&
    ['workspaceId','runtimeId','workId','sessionId','branchId'].every(key => customUi.scope[key] === play.memoryScope[key]) ? registeredSurfaceIds : [];
  const operationProps = (message: any) => ({
    messageId: message.messageId, isUser: message.role === 'user',
    mediaActions: actions.generateMedia && message.role === 'assistant' && typeof message.text === 'string' && message.text.trim()
      ? <MessageMediaActions blocked={presentation.actionsBlocked || reading.generating}
        mediaConfiguration={actions.mediaConfiguration} novelAiPresets={actions.novelAiPresets}
        onGenerate={selection => actions.generateMedia!(message.messageId, selection)} /> : undefined,
    onCopy: typeof message.text === 'string' ? () => actions.copyMessage(messageCopyText(message.text, { isUser: message.role === 'user' })) : undefined,
    editActionId: reading.editById.get(message.messageId)?.actionId,
    editLabel: reading.editById.get(message.messageId)?.label,
    editBlocked: reading.editBlocked || Boolean(play.messageMutation?.editor || play.messageMutation?.confirmation),
    onEdit: reading.editById.has(message.messageId) ? (button: HTMLButtonElement) => actions.editMessage(message.messageId, button) : undefined,
    onFork: actions.forkMessage ? () => actions.forkMessage!(message.messageId) : undefined,
    forkLabel: play.runtimeId === 'sillytavern' ? '剧情从此楼分支；聊天级变量按SillyTavern原生规则继承当前值。原线保留，不会自动生成。' : undefined,
    forkBlocked: presentation.actionsBlocked || Boolean(play.messageMutation?.editor || play.messageMutation?.confirmation),
    onDelete: actions.messageMutation && messageActionId(play, 'delete') && play.messageMutation?.targets.some((row: any) => row.messageId === message.messageId && row.kinds.includes('delete'))
      ? () => actions.messageMutation!('delete', { messageId: message.messageId }) : undefined,
    onRetry: actions.messageMutation && messageActionId(play, 'regenerate') && play.messageMutation?.targets.some((row: any) => row.messageId === message.messageId && row.kinds.includes('regenerate'))
      ? () => actions.messageMutation!('regenerate', { messageId: message.messageId }) : actions.messageMutation && messageActionId(play, 'retry') && play.messageMutation?.targets.some((row: any) => row.messageId === message.messageId && row.kinds.includes('retry'))
        ? () => actions.messageMutation!('retry', { messageId: message.messageId }) : undefined,
  });
  const mutationTarget = play?.messageMutation?.editor?.messageId ?? play?.messageMutation?.confirmation?.messageId;
  const targetExists = mutationTarget && play.messages.some((message: any) => message.messageId === mutationTarget);
  const mutationPanel = play?.messageMutation && actions.messageMutation ? <PlayMessageMutation control={play.messageMutation}
    busy={reading.editBlocked || play.messageMutation.running} onAction={actions.messageMutation} /> : null;
  const renderMessageActions = (messageId: string) => {
    const message = play?.messages.find((row: any) => row.messageId === messageId);
    return message ? <><MessageMediaAttachments attachments={message.mediaAttachments} /><MessageActionBar {...operationProps(message)} />{mutationTarget === messageId && mutationPanel}
      <MessageRevisionHistory revisions={message.revisions}/></> : null;
  };
  return <StaticDisplayContext.Provider value={{ play, networkAuthorization: cardUiCapabilities }}><MessageReadingProvider scope={JSON.stringify([play?.runtimeId, play?.workId, play?.sessionId, play?.memoryScope?.branchId])}>
    <div ref={slots.story} className="rph-slot-contents">
      <div className="mrp-reading-column">
        {play?.originalUi?.helperScripts?.length > 0 && <OriginalHelperScripts play={play} networkAuthorization={cardUiCapabilities} onCommand={actions.originalUiCommand} />}
        {originalUiPlay?.originalUi?.templates.some((row: any) => row.placement === 'top') && actions.originalUiCommand &&
          <OriginalCardUi play={originalUiPlay} placement="top" visible={cardUiVisible} onCommand={actions.originalUiCommand} networkAuthorization={cardUiCapabilities} />}
        {cardDisplay ? <>{!reading.hideReading && reading.statusBanners}
          {typeof cardDisplay === 'function' ? cardDisplay(renderMessageActions) : cardDisplay}
          <TemporaryNarrative play={play} generating={reading.generating} generationLabel={reading.generationLabel} />
          {typeof cardDisplay !== 'function' && play?.messages.filter((message: any) => message.revisions?.length).map((message: any) =>
            <section key={message.messageId} aria-label={message.role === 'user' ? '玩家消息旧版本' : '助手消息旧版本'}>
              <MessageRevisionHistory revisions={message.revisions}/>
            </section>)}
          {(!targetExists || typeof cardDisplay !== 'function') && mutationPanel}
          {reading.failureBanner && <div className="rph-bubble-failure" data-region="od-generation-failure">{reading.failureBanner}</div>}</> : <>
        {!reading.hideReading && reading.trialBanner}
        {!reading.hideReading && reading.statusBanners}

        {!play && (
          <OriginalReadingWelcome
            art={MASCOT_ASSETS.welcome}
            title="准备开启一段故事"
            description={reading.lastTitle !== null ? '继续上次的故事，或从作品库挑选另一部作品。' : '从作品库挑选一部作品，开启新的故事。'}
            actions={<div className="rph-welcome-actions">
              {reading.lastTitle !== null && (
                <button type="button" className="btn-primary" data-action="resume-last-session" disabled={reading.resumeBlocked} onClick={actions.resumeLast}>
                  继续上次游玩（{reading.lastTitle}）
                </button>
              )}
              <button type="button" className={reading.lastTitle !== null ? 'btn-secondary' : 'btn-primary'} data-action="go-works-library" onClick={actions.openWorks}>
                打开作品库
              </button>
            </div>}
          />
        )}

        {play && (
          <>
            <OriginalReadingChapter title={reading.title} />
            {play.displayDiagnostics?.length > 0 && <section data-region="display-diagnostics" aria-label="显示诊断"
              style={{ margin: '8px 0 12px', fontSize: '14px', color: 'var(--text-secondary)' }}>
              {play.displayDiagnostics.map((row: any, index: number) => <p key={index} style={{ margin: '2px 0' }}>{row.message}</p>)}
            </section>}
            {['agent-tavern','agent-tavern-runtime'].includes(play.runtimeId) && play.agentTavern && !reading.hideReading && <AgentTavernPlayHints play={play}
              draft={draft} blocked={presentation.actionsBlocked} onFill={actions.suggestAction} />}
            {deterministicUi ? <CooperativeVisualUi projection={deterministicUi} play={play}
              visible={cardUiVisible && !reading.hideReading && !presentation.executionTakeover} /> :
              <CustomUiPlaySlots key={`${play.runtimeId}:${play.workId}:${play.sessionId}`} binding={customUi} play={play} onRegistered={setRegisteredSurfaceIds}
                onPlainText={actions.plainText} visible={cardUiVisible && !reading.hideReading && !presentation.executionTakeover} />}
            {!targetExists && mutationPanel}
            {play.surface && (
              <WorkFrame
                key={play.surface.url}
                surface={play.surface}
                frameRef={frames.author}
                onLoad={event => surfaceEvents.authorLoad(event, play)}
                onError={surfaceEvents.authorError}
              />
            )}
            {play.messages.length === 0 && (
              <OriginalReadingWelcome
                art={MASCOT_ASSETS.welcome}
                title={`准备开启《${reading.title}》`}
                description={play.readiness === 'mounting' ? '正在准备故事，请按作品提示完成准备。' : '小堡已为你备好故事笔记本。在下方输入你的第一句行动或对白。'}
              />
            )}
            {play.messages.map((message: any, idx: number) => originalOpeningVisible && message.messageId === 'opening' ? null : (
              <Fragment key={`${play.sessionId}:${message.messageId}`}>
              <OriginalReadingMessage
                {...operationProps(message)}
                floor={idx + 1}
                runtimeId={play.runtimeId}
                text={message.text}
                displayText={message.displayText}
                onQuote={play.quoteReply === true ? actions.quoteMessage : undefined}
                displayRules={renderedDisplayRules}
                panelContext={{ play, title: reading.title, visible: cardUiVisible && !reading.hideReading && !presentation.executionTakeover,
                  networkAuthorization: cardUiCapabilities, onCommand: actions.originalUiCommand }}
                templateProtocol={play.originalUi?.templateProtocol}
                activeSurfaceIds={activeSurfaceIds}
                streaming={!temporary && reading.generating && idx === play.messages.length - 1}
                speaker={play.runtimeId === 'sillytavern' ? message : undefined}
                attachments={play.runtimeId === 'dsh-tavern' && message.role === 'user' ? message.attachments : undefined}
                mediaAttachments={message.mediaAttachments}
                authorContent={message.surface ? (
                  <WorkFrame key={message.surface.url} surface={message.surface} onError={surfaceEvents.messageError} />
                ) : undefined}
              />
              {mutationTarget === message.messageId && mutationPanel}
              <MessageRevisionHistory revisions={message.revisions}/>
              {!reading.hideReading && <SettlementMemoryNotice key={`${play.sessionId}:${message.messageId}`} play={play} messageId={message.messageId} />}
              </Fragment>
            ))}
            <TemporaryNarrative play={play} generating={reading.generating} generationLabel={reading.generationLabel} />
            {reading.failureBanner && <div className="rph-bubble-failure" data-region="od-generation-failure">{reading.failureBanner}</div>}
          </>
        )}
        </>}
        {play?.originalUi?.templates.some((row: any) => row.placement === 'bottom') && actions.originalUiCommand &&
          <OriginalCardUi play={play} placement="bottom" visible={cardUiVisible} onCommand={actions.originalUiCommand} networkAuthorization={cardUiCapabilities} />}
      </div>
    </div>

    <div ref={slots.overlays} className="rph-slot-contents">
      {reading.readingEndButton}
      {play?.execution && (
        <WorkFrame
          key={play.execution.url}
          surface={play.execution}
          execution
          content={presentation.visible}
          takeover={presentation.executionTakeover}
          frameRef={frames.execution}
          onError={surfaceEvents.executionError}
        />
      )}
      {play && (
        <WorkLayers
          layers={play.layers}
          Frame={frames.LayerFrame}
          stageRef={frames.stage}
          messagesRef={frames.messages}
          visible={cardUiVisible}
          occluded={presentation.executionTakeover}
          blocked={presentation.actionsBlocked}
          action={actions.layerAction}
          onError={surfaceEvents.layerError}
        />
      )}
    </div>
  </MessageReadingProvider></StaticDisplayContext.Provider>;
}
