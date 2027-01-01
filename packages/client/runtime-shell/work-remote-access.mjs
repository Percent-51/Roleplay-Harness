const sameDomains = (a, b) => Array.isArray(a) && a.length > 0 && a.length === b?.length && a.every((name, i) => name === b[i]);

export function renderRemoteIntent(preflight) {
  if (preflight?.remoteInspectionUnavailable) return '<p>外链未能核实，请入库后在作品详情查看。</p>';
  const domains = preflight?.remoteScriptDomains;
  if (!domains?.length) return '';
  const summary = domains.join('、').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  return '<div data-remote-summary><p>外部脚本与网页 · ' + summary + '</p>' +
    '<label><input type="checkbox" data-remote-intent> 入库后确认信任这些域名</label>' +
    '<p>外部代码可读取面板数据。不勾选会沿用原设置，仍可能加载。可在作品详情中阻止。</p></div>';
}

async function inspect(api, target) {
  const result = await api.cardUi.inspectWork(target);
  const card = result?.card;
  if (!card?.workspaceId || !card.cardRevision || card.runtimeId !== target.runtimeId || card.workId !== target.workId)
    throw new Error('作品身份未核实');
  return result;
}

// A single details panel can be redrawn several times while a large card is being read.
// Share only that outstanding display read, never the check behind a permission action.
const displayReads = new WeakMap();
const mounts = new WeakMap();

function inspectForDisplay(api, target) {
  const service = api.cardUi;
  const pending = displayReads.get(service);
  if (pending?.runtimeId === target.runtimeId && pending.workId === target.workId) return pending.result;
  const result = inspect(api, target).finally(() => {
    if (displayReads.get(service)?.result === result) displayReads.delete(service);
  });
  displayReads.set(service, { runtimeId: target.runtimeId, workId: target.workId, result });
  return result;
}

function prerequisite(caps) {
  switch (caps.blockedBy?.remote_script) {
    case 'card_iframe': return '本卡的交互面板未开启。需要时，请先在本卡权限中开启交互面板。';
    case 'network_fetch': return '本卡已禁止联网。需要时，请先在本卡权限中允许加载外部资源。';
    default: return '';
  }
}

async function decide(api, current, allow) {
  const domains = allow ? current.cardCapabilities.remoteScriptDomains : [];
  const receipt = await api.cardUi.decide({ card: current.card, capability: 'remote_script', allow, domains });
  if (receipt?.allowed !== allow) throw new Error('权限未生效');
}

export async function applyRemoteIntent(api, receipt, preflight, checked) {
  if (!checked || receipt?.status !== 'committed' || !receipt.workId) return '';
  const { runtimeId, workId } = receipt;
  try {
    const current = await inspect(api, { runtimeId, workId });
    if (!sameDomains(preflight?.remoteScriptDomains, current.cardCapabilities.remoteScriptDomains))
      return '已入库，外链声明与预检不同，未新增授权。请在作品详情核对。';
    const blocked = prerequisite(current.cardCapabilities);
    if (blocked) return '已入库，未新增域名信任。' + blocked;
    await decide(api, current, true);
    return '';
  } catch { return '已入库，未能确认外链授权，请在作品详情核对。'; }
}

export async function mountWorkRemoteAccess(container, api, target, { onCapabilities } = {}) {
  if (!container || !api?.cardUi?.inspectWork || !['sillytavern', 'agent-tavern'].includes(target.runtimeId)) return;
  const doc = container.ownerDocument;
  const currentMount = () => container.isConnected && mounts.get(container) === currentMount;
  mounts.set(container, currentMount);
  const refresh = async initial => {
    container.textContent = '正在核对外链…';
    try {
      const shown = await (initial ? inspectForDisplay(api, target) : inspect(api, target));
      if (!currentMount()) return;
      onCapabilities?.(structuredClone(shown.cardCapabilities));
      if (!currentMount()) return;
      const { remoteScriptDomains: domains, states, remoteScriptDecision } = shown.cardCapabilities;
      if (!domains.length) { container.replaceChildren(); return; }
      const allowed = states.remote_script === 'allowed';
      const blocked = prerequisite(shown.cardCapabilities);
      const trusted = allowed || remoteScriptDecision === true;
      const status = allowed ? '已允许' : states.remote_script === 'denied' ? '已阻止' : '待确认';
      const label = doc.createElement('p');
      label.textContent = '外部脚本与网页 · ' + status + ' · ' + domains.join('、') + '。外部代码可读取面板数据。' +
        (blocked && trusted ? '已记住域名信任，但暂不加载。' : '') + blocked;
      const action = doc.createElement('button');
      action.type = 'button';
      action.className = 'btn-secondary';
      action.textContent = allowed ? '阻止本卡外链' : trusted ? '撤回域名信任' : '信任以上域名';
      action.disabled = Boolean(blocked) && !trusted;
      action.onclick = async event => {
        event.stopPropagation();
        if (action.disabled || !currentMount()) return;
        action.disabled = true;
        let failed = false;
        try {
          const current = await inspect(api, target);
          if (!currentMount() || current.card.workspaceId !== shown.card.workspaceId || current.card.cardRevision !== shown.card.cardRevision ||
              !sameDomains(domains, current.cardCapabilities.remoteScriptDomains) ||
              states.remote_script !== current.cardCapabilities.states.remote_script ||
              remoteScriptDecision !== current.cardCapabilities.remoteScriptDecision ||
              shown.cardCapabilities.blockedBy?.remote_script !== current.cardCapabilities.blockedBy?.remote_script)
            throw new Error('作品外链已变化');
          await decide(api, current, !trusted);
        } catch { failed = true; }
        if (!currentMount()) return;
        await refresh(false);
        if (failed && currentMount()) container.append(' 未能确认更改，请核对作品版本和沙盒设置。');
      };
      container.replaceChildren(label, action);
    } catch {
      if (currentMount()) container.textContent = '暂时无法核实外链，请重新打开作品详情。';
    }
  };
  await refresh(true);
}
