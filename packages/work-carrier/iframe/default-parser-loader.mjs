// 旧直接 caller 的默认合同；安装时只对本准确模块作构建期静态 projection。
export async function loadDefaultCarrierIframeParser() {
  const contract = await import('../../../analysis/harness-v3-delivery/n1100-compat/K11/semantic-integration-2118/c01-ui-fidelity-source-0238/c01-ui-source-contract.mjs');
  const entry = contract?.PARSERS?.parse5?.entry;
  if (typeof entry !== 'string' || entry.trim() === '') throw Object.assign(new Error('parse5 entry is missing'), { code: 'CARRIER_IFRAME_PARSER_UNAVAILABLE' });
  const { pathToFileURL } = await import('node:url');
  return await import(pathToFileURL(entry).href);
}
