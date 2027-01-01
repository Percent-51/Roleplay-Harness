type MediaAttachment = { attachmentId: string; kind: 'image' | 'audio'; mediaType: string; bytes: number; url: string;
  imageOptions?: { resolution: string; aspectRatio: string }; speechScope?: 'full' | 'dialogue-inner' | 'dialogue' | 'thoughts';
  generationParameters?: { model: string; steps: number; sampler: string; scale: number; seed: number } };

/** Media content in the existing attachment area, without a new page, action or style. */
export function MessageMediaAttachments({ attachments }: { attachments?: MediaAttachment[] }) {
  if (!attachments?.length) return null;
  return <div className="od-stack" role="list" aria-label="消息媒体附件">
    {attachments.map(attachment => <div key={attachment.attachmentId} role="listitem">
      {attachment.kind === 'image'
        ? <img className="msg-attachment-thumb" width={136} src={attachment.url} alt="消息配图" loading="lazy" />
        : <audio src={attachment.url} controls preload="none" aria-label="消息语音" />}
      {attachment.imageOptions && <span className="form-hint">配图参数：{attachment.imageOptions.resolution} · {attachment.imageOptions.aspectRatio}</span>}
      {attachment.generationParameters && <span className="form-hint">NovelAI：{attachment.generationParameters.model} · {attachment.generationParameters.steps} 步 · {attachment.generationParameters.sampler} · CFG {attachment.generationParameters.scale} · 种子 {attachment.generationParameters.seed}</span>}
      {attachment.speechScope && <span className="form-hint">朗读范围：{{ full: '全文朗读', 'dialogue-inner': '读对话 + 心里话', dialogue: '对话', thoughts: '心里话' }[attachment.speechScope]}</span>}
    </div>)}
  </div>;
}
