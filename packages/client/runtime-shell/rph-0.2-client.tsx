import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { OpenDesignSourceRoot } from './OpenDesignSourceRoot.tsx';
import { createRph02BrowserOptions } from './rph-0.2-transport.mjs';
import { createWorkshopGuidedCardService } from './workshop-guided-card-service.mjs';

/** Desktop host supplies the existing mount and authenticated bootstrap; no automatic host or model launch. */
export async function mountRph02Client(element: HTMLElement, config: any, props: any = {}) {
  const options = await createRph02BrowserOptions(config), root = createRoot(element);
  let stCardBridgeResume;
  if (location.hash.startsWith('#st-card-bridge-resume=')) {
    const scope = JSON.parse(decodeURIComponent(location.hash.slice('#st-card-bridge-resume='.length)));
    if (scope.runtimeId !== 'sillytavern' || ['workspaceId', 'workId', 'sessionId', 'branchId'].some(key => typeof scope[key] !== 'string' || !scope[key]))
      throw new Error('卡内授权恢复身份无效');
    stCardBridgeResume = scope;
  }
  const guidedCardAuthoring = props.guidedCardAuthoringEnabled
    ? createWorkshopGuidedCardService({ workshop: props.creatorWorkbenchService }) : undefined;
  root.render(createElement(OpenDesignSourceRoot, { ...options, quickStart: true, ...props, ...(guidedCardAuthoring ? { guidedCardAuthoring } : {}), ...(stCardBridgeResume ? { stCardBridgeResume } : {}) }));
  return { options, unmount: () => root.unmount() };
}
export { OpenDesignSourceRoot, createRph02BrowserOptions };
