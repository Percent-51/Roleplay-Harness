const fail = () => Object.assign(new Error('备选开场须为原字符串数组；请核对完整 JSON，原稿未覆盖。'), { code: 'NATIVE_ALTERNATE_GREETINGS_DRAFT' });
export function describeAlternateGreetings({ text, present }) {
  if (!present) return { supported: true, entries: [] };
  let value; try { value = JSON.parse(text); } catch { return { supported: false, reason: 'invalid-json' }; }
  if (!Array.isArray(value) || !value.every(item => typeof item === 'string')) return { supported: false, reason: 'unknown-shape' };
  return { supported: true, entries: value };
}
/** Mutate only the exact field draft, not identities or native persistence. */
export function editAlternateGreetings({ text, present, action, index, value }) {
  const parsed = describeAlternateGreetings({ text, present });
  if (!parsed.supported) throw fail();
  const entries = [...parsed.entries];
  if (action === 'add') { entries.push(''); return { text: JSON.stringify(entries, null, 2), index: entries.length - 1 }; }
  if (!present || !Number.isSafeInteger(index) || index < 0 || index >= entries.length) throw fail();
  if (action === 'edit' && typeof value === 'string') entries[index] = value;
  else if (action === 'remove') entries.splice(index, 1);
  else if (action === 'up' && index > 0) [entries[index - 1], entries[index]] = [entries[index], entries[index - 1]];
  else if (action === 'down' && index < entries.length - 1) [entries[index + 1], entries[index]] = [entries[index], entries[index + 1]];
  else throw fail();
  return { text: JSON.stringify(entries, null, 2), index: action === 'up' ? index - 1 : action === 'down' ? index + 1 : Math.min(index, Math.max(0, entries.length - 1)) };
}
