export function isLwnV1Card(card, runtimePlayStatusById = null) {
  if (!card || typeof card !== 'object') return false;
  if (card.protocol === 'lwn/v1') return true;
  const runtimeId = card.runtimeId || (card.systemId === 'coop' ? 'cooperative-rp-runtime' : '');
  return runtimeId === 'cooperative-rp-runtime' && runtimePlayStatusById?.[runtimeId]?.protocol === 'lwn/v1';
}

export function isLegacyLwWorkV1(card, runtimePlayStatusById = null) {
  if (!card || typeof card !== 'object') return false;
  if (card.protocol !== 'lw-work/v1') return false;
  return runtimePlayStatusById?.['cooperative-rp-runtime']?.protocol !== 'lwn/v1';
}
