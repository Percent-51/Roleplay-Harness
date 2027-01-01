import { readFile } from 'node:fs/promises';

/** 不写原 main/guest/preload；供集成 owner 检查原 bind 两接点的独立构建 delta。 */
export function projectBrowserStorageGuestBranch(source) {
  const anchors = [
    { before: 'bind(window: BrowserWindow, attachInput: (guest: WebContents, name: DesktopBrowserLeaseId) => () => void): void {',
      after: 'bind(window: BrowserWindow, attachInput: (guest: WebContents, name: DesktopBrowserLeaseId) => () => void, storageRealm?: { willAttach: (owner: WebContents, event: unknown, preferences: object, params: object) => boolean; didAttach: (owner: WebContents, guest: WebContents, attachInput: (guest: WebContents, name: DesktopBrowserLeaseId) => () => void) => boolean }): void {' },
    { before: "owner.on('will-attach-webview', (event, preferences, params) => {",
      after: "owner.on('will-attach-webview', (event, preferences, params) => {\n      if (storageRealm?.willAttach(owner, event, preferences, params)) return" },
    { before: "owner.on('did-attach-webview', (_event, guest) => {",
      after: "owner.on('did-attach-webview', (_event, guest) => {\n      if (storageRealm?.didAttach(owner, guest, attachInput)) return" },
  ];
  let result = source;
  for (const { before, after } of anchors) {
    if (result.split(before).length !== 2) throw Object.assign(new Error('browser storage: original guest bind anchor changed'), { code: 'BROWSER_STORAGE_SOURCE_CHANGED' });
    result = result.replace(before, after);
  }
  return { source: result, edits: anchors };
}
export async function supplyBrowserStorageMainCandidate(root) {
  const names = ['main.mjs', 'instance.mjs', 'protocol.mjs', 'ipc.mjs', 'guest-preload.cjs'];
  const moduleSources = [];
  for (const name of names) moduleSources.push({ path: `product/packages/desktop-release/browser-storage-realm/${name}`, source: await readFile(new URL(name, root), 'utf8') });
  return { contract: 'rph-browser-storage-main-candidate@1', moduleSources,
    runtimeDependencies: ['node:crypto', 'node:fs/promises', 'node:path', 'electron'], connected: false };
}

