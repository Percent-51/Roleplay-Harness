import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';

type Tab = { id: string; label: string; panelId: string };
type Props = {
  id: string;
  label: string;
  tabs: readonly Tab[];
  selected: string;
  visible: boolean;
  onSelect: (id: string) => void;
};

/** Manual activation: arrows move focus; native button Enter/space opens a tab. */
export function SettingsTabNavigation({ id, label, tabs, selected, visible, onSelect }: Props) {
  const [focusId, setFocusId] = useState(selected);
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const focused = useRef<HTMLButtonElement | null>(null);
  const focusWithin = useRef(false);
  const rovingId = tabs.some(tab => tab.id === focusId) ? focusId
    : tabs.some(tab => tab.id === selected) ? selected : tabs[0]?.id;
  const tabIdentity = JSON.stringify(tabs.map(tab => tab.id));

  useEffect(() => {
    const previous = focused.current;
    if (!focusWithin.current || !previous) return;
    if (!visible) {
      if (previous.ownerDocument.activeElement === previous) previous.blur();
      focusWithin.current = false;
    } else if (!previous.isConnected && previous.ownerDocument.activeElement === previous.ownerDocument.body) {
      buttons.current.get(rovingId ?? '')?.focus();
    }
  }, [visible, tabIdentity, rovingId]);

  const moveFocus = (event: KeyboardEvent<HTMLButtonElement>, current: string) => {
    if (!visible || event.altKey || event.ctrlKey || event.metaKey) return;
    const index = tabs.findIndex(tab => tab.id === current);
    const next = event.key === 'ArrowRight' ? (index + 1) % tabs.length
      : event.key === 'ArrowLeft' ? (index + tabs.length - 1) % tabs.length
        : event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : -1;
    if (next < 0) return;
    event.preventDefault();
    const target = tabs[next];
    setFocusId(target.id);
    buttons.current.get(target.id)?.focus();
  };

  return <div role="tablist" aria-label={label} aria-orientation="horizontal" className="subtab-bar" hidden={!visible}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) focusWithin.current = false; }}>
    {tabs.map(tab => <button key={tab.id} ref={node => { if (node) buttons.current.set(tab.id, node); else buttons.current.delete(tab.id); }}
      type="button" role="tab" id={`${id}-tab-${tab.id}`} className="subtab-btn" data-subtab={tab.id}
      aria-selected={tab.id === selected} aria-controls={tab.panelId} tabIndex={visible && tab.id === rovingId ? 0 : -1}
      onFocus={event => { focused.current = event.currentTarget; focusWithin.current = true; setFocusId(tab.id); }}
      onKeyDown={event => moveFocus(event, tab.id)} onClick={() => { setFocusId(tab.id); onSelect(tab.id); }}>{tab.label}</button>)}
  </div>;
}
