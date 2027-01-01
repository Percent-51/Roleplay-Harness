import { createCooperativeWorkDocument, mountCooperativeWorkDocumentLifecycle } from './cooperative-work-ui-document-lifecycle.product-0.1-assembly.mjs';
import { mountAssemblyInventoryUi } from './cooperative-work-ui-renderer.product-0.1-assembly.mjs';
export const createAssemblyWorkDocument = options => createCooperativeWorkDocument(options, 'mountAssemblyWorkDocument');
export const mountAssemblyWorkDocument = options => mountCooperativeWorkDocumentLifecycle(options, mountAssemblyInventoryUi);
