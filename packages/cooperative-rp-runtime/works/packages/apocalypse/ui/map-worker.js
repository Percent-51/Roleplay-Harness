// MapLibre 5.6.2 Actor.receive 比较 payload.origin 与 location.origin。
// opaque iframe 的 URL origin 是宿主 URL，而它创建的 blob Worker 的 URL origin 为 null；
// 原 Actor 因此丢弃所有 GeoJSON 回执，且不发 error。只在这条私有 Worker 通道对齐地址标签。
// DedicatedWorker 的消息通道由创建者持有；这不改变 iframe/window 的来源校验或沙箱权限。
export async function alignOpaqueWorkerOrigin(library) {
  const originalUrl = library.getWorkerUrl();
  if (new URL(originalUrl).origin === location.origin) return;
  if (!originalUrl.startsWith('blob:')) throw new Error('地图工作线程必须来自本地');
  const source = await (await fetch(originalUrl)).blob();
  const bootstrap = `
    const panelOrigin = ${JSON.stringify(location.origin)};
    self.addEventListener('message', event => {
      if (event.data && Object.hasOwn(event.data, 'origin')) event.data.origin = self.location.origin;
    });
    const send = self.postMessage.bind(self);
    self.postMessage = (message, ...transfer) => {
      if (message && Object.hasOwn(message, 'origin')) message.origin = panelOrigin;
      return send(message, ...transfer);
    };

  `;
  library.setWorkerUrl(URL.createObjectURL(new Blob([bootstrap, source], { type:'application/javascript' })));
}
