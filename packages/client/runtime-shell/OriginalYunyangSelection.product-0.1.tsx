import { useLayoutEffect, useRef } from 'react';
import { mountYunyangSelectionUi } from './yunyang-selection-ui.mjs';

/** Mount the incumbent questionnaire consumer in the original library's status slot. */
export function OriginalYunyangSelection({ controller }: any) {
  const element = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const ui = mountYunyangSelectionUi({ window, root: element.current, controller });
    return () => ui.dispose();
  }, [controller]);
  return <div className="rph-workshop-assistant-slot" data-region="od-yunyang-selection" ref={element} />;
}
