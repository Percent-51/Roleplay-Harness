import { createCooperativeWorkUiPageBinding } from './cooperative-work-ui-page.product-0.1-assembly.mjs';
// Code-owned binding to the original assembly program. Runtime/source registration remains host-owned.
export const createAssemblyWorkUiPageBinding = options => createCooperativeWorkUiPageBinding({ ...options,
  surfaceContract: { actions: ['assemble'], views: ['inventory'] } });
