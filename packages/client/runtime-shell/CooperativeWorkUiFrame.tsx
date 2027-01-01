import { useLayoutEffect } from 'react';
import { WorkFrame } from './UnifiedRuntimeShell';

/** Keep the exact original iframe, permissions, layout and frameRef; attach only this granted document. */
export function CooperativeWorkUiFrame({ workUiPage, ...props }: any) {
  useLayoutEffect(() => {
    if (workUiPage.matchesSurface(props.surface)) workUiPage.attachFrame(props.frameRef?.current);
  }, [workUiPage, props.surface.url, props.frameRef]);
  return <WorkFrame {...props} />;
}
