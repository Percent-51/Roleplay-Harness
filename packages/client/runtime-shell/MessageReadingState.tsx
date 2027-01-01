import { createContext, useContext, useState, type ReactNode } from 'react';
import { jumpMessageReading } from './message-reading.mjs';

type ReadingState = { scope: string; expanded: Map<string, boolean>; setExpanded(key: string, value: boolean): void };
const ReadingContext = createContext<ReadingState | null>(null);

/** Reading-only state, shared by ordinary messages and native-card portals. */
export function MessageReadingProvider({ scope, children }: { scope: string; children: ReactNode }) {
  const [expanded, setExpanded] = useState(new Map<string, boolean>());
  return <ReadingContext.Provider value={{ scope, expanded, setExpanded: (key, value) =>
    setExpanded(previous => new Map(previous).set(key, value)) }}>{children}</ReadingContext.Provider>;
}

export function useMessageReadingExpansion(messageId: string) {
  const state = useContext(ReadingContext);
  const [local, setLocal] = useState(false);
  const key = JSON.stringify([state?.scope, messageId]);
  const expanded = state ? state.expanded.get(key) ?? false : local;
  const setExpanded = (value: boolean) => state ? state.setExpanded(key, value) : setLocal(value);
  return [expanded, setExpanded] as const;
}

export function MessageReadingNavigation() {
  return <nav className="message-reading-navigation" aria-label="长消息定位">
    <button type="button" className="msg-micro-btn" data-action="jump-message-latest"
      onClick={event => jumpMessageReading(event.currentTarget, 'latest')}>跳到最新</button>
    <button type="button" className="msg-micro-btn" data-action="jump-message-start"
      onClick={event => jumpMessageReading(event.currentTarget, 'start')}>回到该楼开头</button>
  </nav>;
}
