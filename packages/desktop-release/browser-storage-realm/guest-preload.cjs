// 固定 sandboxed CJS guest preload；不导 Node 存储、不暴露 Electron。
const { contextBridge, ipcRenderer } = require('electron');
const argument = process.argv.find(value => value.startsWith('--rph-storage-lease='));
const leaseId = argument?.slice('--rph-storage-lease='.length);
if (!leaseId) throw new Error('browser storage: main-approved lease missing');
let current = true;
let admission = true;
let approved;
// 只读最近启动witness自身关闭门事实；关闭事件/IPC错误不直接改变此值。
let witnessSequence = 0;
let witnessClosure = false;
const scopeKeys = ['instanceId', 'runtimeId', 'workId', 'sessionId'];
const beginRetire = () => { admission = false; };
ipcRenderer.on('rph-desktop:storage-begin-retire', (_event, id) => { if (id === leaseId) beginRetire(); });
ipcRenderer.on('rph-desktop:storage-revoke', (_event, id) => {
  if (id === leaseId) { admission = false; current = false; approved = undefined; }
});
// RAW已经接收的事务每request成功仍可检查本同代witness；不是新操作入口。
const assertCurrent = binding => {
  if (!current || !approved || binding && scopeKeys.some(key => binding[key] !== approved.descriptor[key])) {
    throw new Error('browser storage: guest lease is not current');
  }
  return true;
};
const assertAdmission = binding => {
  assertCurrent(binding);
  if (!admission) throw new Error('browser storage: guest admission retired');
  return true;
};
contextBridge.exposeInMainWorld('roleplayStorageGuest', Object.freeze({
  witness: async () => {
    const sequence = ++witnessSequence;
    witnessClosure = false;
    const ownClosure = () => { if (sequence === witnessSequence) witnessClosure = true; };
    if (!current || !admission) {
      ownClosure();
      throw new Error('browser storage: guest lease admission retired');
    }
    const result = await ipcRenderer.invoke('rph-desktop:storage-guest-witness', leaseId);
    // 非本lease不是own关闭；IPC reject则根本不进入此检查，保原Error。
    if (result?.leaseId !== leaseId) throw new Error('browser storage: guest witness retired');
    if (!current || !admission) {
      ownClosure();
      throw new Error('browser storage: guest witness retired');
    }
    approved = result;
    return result;
  },
  readWitnessClosure: () => witnessClosure,
  assertCurrent, assertAdmission, beginRetire,
  surface: payload => {
    assertAdmission();
    return ipcRenderer.invoke('rph-desktop:storage-surface', leaseId, payload);
  },
}));
