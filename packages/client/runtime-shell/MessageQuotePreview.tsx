export type MessageQuote = { messageId: string; text: string; start: number; end: number };

export function MessageQuotePreview({ quote, onClear, blocked = false }: { quote: MessageQuote; onClear: () => void; blocked?: boolean }) {
  return <section className="message-quote-preview" aria-label="回复引用" data-region="play-composer-quote"
    data-quote-message-id={quote.messageId}>
    <div className="message-quote-heading"><strong>回复引用</strong>
      <button type="button" className="msg-micro-btn" data-action="clear-message-quote" disabled={blocked} onClick={onClear}>取消引用</button></div>
    <blockquote>{quote.text}</blockquote>
  </section>;
}
