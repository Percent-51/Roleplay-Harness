const stages = new Set(['url', 'dns-lookup', 'dns-policy', 'dns-synthetic-range', 'redirect', 'dependency']);

// The status of our own API is not the status of the author's asset.
export function panelResourceEvidence(kind, code, detail) {
  if (!detail || detail.kind !== kind) return;
  const result = { kind };
  if (stages.has(detail.stage)) result.stage = detail.stage;
  const status = detail.upstreamStatus;
  if (code === 'ST_PANEL_RESOURCE_HTTP' && Number.isInteger(status) && status >= 300 && status <= 599)
    result.upstreamStatus = status;
  if (kind === 'css' && Number.isSafeInteger(detail.depth) && detail.depth > 0) result.depth = detail.depth;
  return result;
}

export function panelResourceSummary(code, resource) {
  if (typeof code !== 'string') return;
  const subject = resource?.depth ? '样式中引用的素材' : '卡内素材';
  switch (code) {
    case 'CUSTOM_UI_CAPABILITY_DENIED': return '当前权限不允许这项操作。请在作品设置中核对卡内交互权限。';
    case 'CUSTOM_UI_CAPABILITY_STALE':
    case 'ST_AUTHOR_PANEL_SCOPE': return '这张卡或存档已经变化，请重新打开当前存档。';
    case 'ST_AUTHOR_PANEL_NETWORK_DENIED': return '当前面板无法使用这项外部内容。可继续读正文，在作品设置中核对外链来源。';
    case 'ST_PANEL_RESOURCE_UNDECLARED': return '作品未声明这项外部素材，已阻止加载。请查看作者是否提供了更新。';
    case 'ST_PANEL_RESOURCE_ORIGIN':
      switch (resource?.stage) {
        case 'dns-policy': return subject + '未解析到允许的公网地址，已阻止加载。';
        case 'dns-synthetic-range': return subject + '解析到了代理使用的保留地址。可检查网络代理设置后重新打开存档。';
        case 'redirect': return subject + '的跳转地址不符合安全要求，已阻止加载。';
        case 'dependency': return '样式引用的素材地址不符合安全要求，已阻止加载。';
        default: return subject + '的来源不符合安全要求，已阻止加载。';
      }
    case 'ST_PANEL_RESOURCE_TIMEOUT': return '读取' + subject + '超时。可继续读正文，稍后重新打开存档。';
    case 'ST_PANEL_RESOURCE_FETCH': return resource?.stage === 'dns-lookup'
      ? subject + '加载失败，无法解析网站地址。请检查网络后重新打开存档。'
      : subject + '未能完整读取。可继续读正文，稍后重新打开存档。';
    case 'ST_PANEL_RESOURCE_HTTP': {
      const status = resource?.upstreamStatus;
      if (!status) return subject + '加载失败，网站没有返回可用内容。可继续读正文。';
      if (status < 400) return subject + '未加载：网站返回 HTTP ' + status + '。';
      return subject + '未加载：网站返回 HTTP ' + status + (status === 404 || status === 410
        ? '，找不到文件。请查看作者是否更新了链接。' : '。可继续读正文，稍后重新打开存档。');
    }
    case 'ST_PANEL_RESOURCE_TYPE': return subject + '的文件类型或压缩格式不受支持，请检查作品版本。';
    case 'ST_PANEL_RESOURCE_LIMIT': return subject + '为空或超出加载限制，部分内容可能无法显示。';
    case 'ST_PANEL_RESOURCE_DECODE': return subject + '无法解码，请检查文件是否完整。';
    default: if (code.startsWith('ST_PANEL_RESOURCE_')) return '部分卡内素材无法加载，可以继续阅读正文。';
  }
}
