/** 新壳 API 与 guest API 分开，不暴露 ipcRenderer、任意 URL 或存储路径写入。 */
import { BROWSER_STORAGE_IPC } from './protocol.mjs';

export function registerBrowserStorageIpc({ ipcMain, realm, assertProductSender }) {
  const handlers = [
    [BROWSER_STORAGE_IPC.acquire, (event, grantId) => { assertProductSender(event); return realm.acquire(event.sender, grantId); }],
    [BROWSER_STORAGE_IPC.ready, (event, leaseId) => { assertProductSender(event); return realm.ready(event.sender, leaseId); }],
    [BROWSER_STORAGE_IPC.release, (event, leaseId) => { assertProductSender(event); return realm.release(event.sender, leaseId); }],
    [BROWSER_STORAGE_IPC.guestWitness, (event, leaseId) => realm.guestWitness(event, leaseId)],
    [BROWSER_STORAGE_IPC.surface, (event, leaseId, payload) => realm.surface(event, leaseId, payload)],
  ];
  for (const [channel, handler] of handlers) ipcMain.handle(channel, handler);
  return () => { for (const [channel] of handlers) ipcMain.removeHandler(channel); };
}

export function createBrowserStorageShellBridge({ ipcRenderer }) {
  return Object.freeze({
    acquire: grantId => ipcRenderer.invoke(BROWSER_STORAGE_IPC.acquire, grantId),
    ready: leaseId => ipcRenderer.invoke(BROWSER_STORAGE_IPC.ready, leaseId),
    release: leaseId => ipcRenderer.invoke(BROWSER_STORAGE_IPC.release, leaseId),
    subscribe(listener) {
      const callback = (_event, witness) => listener(witness);
      ipcRenderer.on(BROWSER_STORAGE_IPC.surfaceEvent, callback);
      return () => ipcRenderer.removeListener(BROWSER_STORAGE_IPC.surfaceEvent, callback);
    },
  });
}
