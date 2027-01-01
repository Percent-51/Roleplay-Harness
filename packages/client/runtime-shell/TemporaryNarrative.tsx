import { OriginalReadingProse } from './OriginalReadingPresentation.tsx';
import { StaticMessageDisplay } from './MessageDisplay.tsx';
import { projectMessageDisplay } from './message-display.mjs';
import { displayRulesForFloor } from './display-depth.mjs';
import { readTemporaryNarrative } from './temporary-narrative.mjs';

/** 独立临时回复：不是消息楼层，没有存档与消息操作入口。 */
export function TemporaryNarrative({ play, generating, generationLabel }: {
  play: any; generating: boolean; generationLabel: string;
}) {
  const narrative = readTemporaryNarrative(play);
  if (!narrative && !generating) return null;
  const interrupted = narrative && narrative.state !== 'running';
  const display = narrative && !interrupted ? projectMessageDisplay(narrative.text, {
    streaming: true, runtimeId: play.runtimeId, rules: displayRulesForFloor(play.displayRules, play.messages.length),
    templateProtocol: play.originalUi?.templateProtocol, depth: play.messages.length,
  }) : null;
  return <article className="msg-block is-assistant" data-temporary-narrative={narrative?.state ?? 'waiting'}
    data-stream-sequence={narrative?.sequence} aria-label={interrupted ? '未完成的回复' : '正在生成的回复'}>
    {display && (display.staticHtml
      ? <StaticMessageDisplay html={display.html ?? display.text} css={display.css} title="正在生成的正文" />
      : <OriginalReadingProse text={display.text} />)}
    <div className="msg-prose" role="status">
      <p style={{ color: 'var(--text-muted)' }}>{interrupted ? '这段没写完，可以重试' : generationLabel}
        {!interrupted && play.analysis?.state === 'running' ? ' · 正在更新作品状态…' : ''}</p>
    </div>
  </article>;
}
