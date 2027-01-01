import type { ComponentProps, ReactNode, Ref } from 'react';
import { NativeCardEditor } from './NativeCardEditor.tsx';
import { NativeManager } from './RuntimeShell.tsx';
import { WorkshopAssistant } from './WorkshopAssistant.tsx';
import { CooperativeAuthorWorkshop } from './CooperativeAuthorWorkshop.tsx';
import { OriginalWorkshopFields } from './OriginalWorkshopFields.tsx';
import { OriginalWorkshopConvert, OriginalWorkshopTab } from './OriginalWorkshopPages.tsx';
import { OriginalWorkshopCard, OriginalWorkshopCoverPreview, OriginalWorkshopHead, OriginalWorkshopList } from './OriginalWorkshopPresentation.tsx';

type WorkshopViewProps = {
  slots: { subtabs: Ref<HTMLDivElement>; rail: Ref<HTMLDivElement>; content: Ref<HTMLDivElement> };
  tabs: Array<ComponentProps<typeof OriginalWorkshopTab>>;
  rail: {
    head: ComponentProps<typeof OriginalWorkshopHead>;
    cards: Array<ComponentProps<typeof OriginalWorkshopCard>>;
    empty: boolean;
    cover: ComponentProps<typeof OriginalWorkshopCoverPreview> | null;
  };
  context: {
    text: string; assistant: boolean; hidden: boolean; notice: string; error: ReactNode;
    nativeEdit: { title: string; disabled: boolean; label: string; onClick: (button: HTMLButtonElement) => void } | null;
    returnOrigin: { title: string; disabled: boolean; onClick: () => void } | null;
    returnPlay: (() => void) | null;
    storyCapture?: {disabled:boolean;onClick:()=>void;label:string}|null;
    assets?: {disabled:boolean;onClick:()=>void;card?:{disabled:boolean;onClick:()=>void};compatibility?:{disabled:boolean;onClick:()=>void}}|null;
  };
  editor: {
    nativeCard?: ComponentProps<typeof NativeCardEditor> | null;
    nativeCardHidden?: boolean;
    nativeCardNotice?: string;
    conversion: ComponentProps<typeof OriginalWorkshopConvert> | null;
    fields: { key: string; props: ComponentProps<typeof OriginalWorkshopFields> } | null;
    assistantHidden: boolean;
  };
  authors: {
    cooperative: ComponentProps<typeof CooperativeAuthorWorkshop> | null;
    native: ComponentProps<typeof WorkshopAssistant> | null;
  };
  manager: ComponentProps<typeof NativeManager> | null;
  storyCapture?: ReactNode;
  assetWorkbench?: ReactNode;assetError?: ReactNode;
  conversation?: ReactNode;
  originalCard?: ReactNode;
  home?: ReactNode;
};

/** 三个常驻工坊槽；Root决定业务值、条件与回调，原作者/管理组件继续持有各自生命周期。 */
export function OpenDesignWorkshopView({ slots, tabs, rail, context, editor, authors, manager, storyCapture, assetWorkbench, assetError, conversation, originalCard, home }: WorkshopViewProps) {
  return <>
    <div ref={slots.subtabs} hidden={Boolean(assetWorkbench)} className="rph-slot-contents">
      {tabs.map(tab => <OriginalWorkshopTab key={tab.tab.key} {...tab} />)}
    </div>
    <div ref={slots.rail} hidden={Boolean(assetWorkbench)} className="rph-slot-contents">
      <OriginalWorkshopHead {...rail.head} />
      <OriginalWorkshopList>
        {rail.empty && <div className="ws-rail-empty">当前运行系统下暂无已加载作品。</div>}
        {rail.cards.map(card => <OriginalWorkshopCard key={card.cardKey} {...card} />)}
      </OriginalWorkshopList>
      {rail.cover && <OriginalWorkshopCoverPreview {...rail.cover} />}
    </div>
    <div ref={slots.content} className="rph-slot-contents">
      {home}
      {manager && <div className="multi-runtime-shell rph-original-native-manager" data-region="od-native-manager" data-runtime-id={manager.manager.runtimeId}>
        <NativeManager {...manager} />
      </div>}
      <div className="od-player-slice od-standalone-client rph-scoped-feature rph-workshop-pane" hidden={context.hidden || Boolean(home)} data-workshop-assistant={context.assistant ? '' : undefined}>
        {(context.storyCapture || context.assets || context.nativeEdit || context.returnOrigin || context.returnPlay) && <div className="od-workshop-context-actions" data-region="od-workshop-context-bar">
            {context.storyCapture&&<button type="button" className="btn-secondary" data-workshop-action="story-capture" disabled={context.storyCapture.disabled} onClick={context.storyCapture.onClick}>{context.storyCapture.label}</button>}
            {context.assets&&<button type="button" className="btn-secondary" data-workshop-action="open-assets" disabled={context.assets.disabled} onClick={context.assets.onClick}>素材与音频</button>}
            {context.assets?.card&&<button type="button" className="btn-secondary" data-workshop-action="open-card-assets" disabled={context.assets.card.disabled} onClick={context.assets.card.onClick}>本卡素材与绑定</button>}
            {context.assets?.compatibility&&<button type="button" className="btn-secondary" data-workshop-action="open-card-assets-compatibility" disabled={context.assets.compatibility.disabled} onClick={context.assets.compatibility.onClick}>高级本卡素材管理（兼容）</button>}
            {context.nativeEdit && <button type="button" className="btn-secondary" data-workshop-action="open-native-manager"
              title={context.nativeEdit.title} disabled={context.nativeEdit.disabled} onClick={event => context.nativeEdit!.onClick(event.currentTarget)}>
              {context.nativeEdit.label}
            </button>}
            {context.returnOrigin && <button type="button" className="mrs-primary" data-workshop-action="return-origin"
              disabled={context.returnOrigin.disabled} onClick={context.returnOrigin.onClick}>
              返回原档《{context.returnOrigin.title}》
            </button>}
            {context.returnPlay && <button type="button" className="mrs-quiet" onClick={context.returnPlay}>返回游玩</button>}
        </div>}
        {context.notice && <p className="rph-notice-line" data-region="od-workshop-loop-notice" role="status">{context.notice}</p>}
        {context.error}
        {originalCard}
        {!assetWorkbench && conversation}
        {assetError}
        {assetWorkbench}
        {!assetWorkbench&&storyCapture}
        {!assetWorkbench && editor.conversion && <OriginalWorkshopConvert {...editor.conversion} />}
        {!assetWorkbench && editor.nativeCard && <div data-region="od-native-card-slot" hidden={editor.nativeCardHidden || Boolean(conversation)}>
          {editor.nativeCardNotice && <p role="status">{editor.nativeCardNotice}</p>}
          <NativeCardEditor {...editor.nativeCard} />
        </div>}
        {!assetWorkbench && !editor.nativeCard && editor.fields && <OriginalWorkshopFields key={editor.fields.key} {...editor.fields.props} />}
        {(authors.cooperative || authors.native) && <details className="rph-workshop-assistant-slot" data-region="workshop-author-compatibility" open={!conversation} hidden={editor.assistantHidden||Boolean(assetWorkbench)}>
          <summary>原作者兼容操作</summary>
          {authors.cooperative && <CooperativeAuthorWorkshop {...authors.cooperative} />}
          {authors.native && <WorkshopAssistant {...authors.native} />}
        </details>}
      </div>
    </div>
  </>;
}
