import { localPublicationConflicts } from '../publication-guard/local-checks.mjs';

const definitions = (work, state) => [...(work.resourcePurchases?.offers ?? []),
  ...(work.resourcePurchases?.gifts ?? []), ...(state.scene?.supplies ?? [])];

export function carriedLedgerRules(work, state) {
  const rules = new Map();
  for (const row of definitions(work, state)) {
    const key = `carried:${row.itemId}`;
    const rule = rules.get(key) ?? { id: key, check: 'ledger', key, terms: [], carried: true };
    const entity = work.entities.find(item => item.id === row.itemId);
    rule.terms = [...new Set([...rule.terms, row.name, row.itemId, row.id, entity?.name].filter(Boolean))];
    rules.set(key, rule);
  }
  return [...rules.values()];
}

export function carriedLedgerValues(work, state) {
  return Object.fromEntries(carriedLedgerRules(work, state).map(rule => [rule.key,
    (state.resources?.carried ?? []).filter(row => `carried:${row.itemId}` === rule.key)
      .reduce((sum, row) => sum + row.quantity, 0)]));
}

// 扩充本域carried断言识别，分句/压句/audit仍由原共享guard一次执行。
export function livingPublicationConflicts(args) {
  if (args.check === 'ledger') {
    const body = args.sentence.text;
    if (!/如果|假如|假设|要是|也许|可能|打算|准备|想要/u.test(body)) {
      const gain = /(?:收(?:入|进|到)|放(?:入|进)|装(?:入|进)|塞(?:入|进))[^。！？，,；;]{0,12}(?:背包|水袋|包里|包中|袋里|袋中)|(?:拿到(?:了)?|接过(?:了)?|收下(?:了)?|收到(?:了)?|获得(?:了)?)/gu;
      const claims = [...body.matchAll(gain)].filter(match =>
        !/(?:不|没|未|没有|不能|不会|并非|尚未)[^，,。！？!?；;]{0,6}$/u.test(body.slice(0, match.index)));
      if (claims.length) for (const rule of args.declaration.rules.filter(row => row.carried)) {
        if (!rule.terms.some(term => body.includes(term))) continue;
        const before = args.authority.ledger.before[rule.key], after = args.authority.ledger.after[rule.key];
        if (after <= before) return { ruleId: rule.id, key: rule.key, before, after,
          receipt: args.authority.ledger.receipt, matchedText: claims[0][0] };
      }
    }
  }
  return localPublicationConflicts(args);
}
