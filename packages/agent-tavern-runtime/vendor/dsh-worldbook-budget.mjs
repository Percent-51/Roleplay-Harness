// Derived from flizzywine/dsh-tavern, commit c8f31d62689092646517cb05955101e0bad2fb69.
// tavern-plugin/lib/domain/worldbook-activation.js; AGPL-3.0.
// Original priorityOrder and estimateWorldBookTokens (see NOTICE.md).
const str = value => value == null ? '' : String(value);
export function estimateWorldBookTokens(value) {
  let ascii = 0, other = 0;
  for (const char of str(value)) char.codePointAt(0) < 128 ? ascii++ : other++;
  return Math.ceil(ascii / 4 + other * 0.6);
}
export function priorityOrder(entries) {
  return entries.map((entry, index) => ({ entry, index })).sort((a, b) =>
    (Number(b.entry.order ?? 100) - Number(a.entry.order ?? 100)) ||
    (Number(a.entry.displayIndex ?? a.index) - Number(b.entry.displayIndex ?? b.index)) || a.index - b.index
  ).map(item => item.entry);
}
