export function messageVariableJson(data, path, formatted) {
  let value = data;
  for (const key of path.trim().replace(/\[(\d+)\]/g, '.$1').split('.')) {
    value = value != null && typeof value === 'object' && Object.hasOwn(value, key) ? value[key] : undefined;
  }
  return JSON.stringify(value, (key, item) => key.startsWith('$') ? undefined : item, formatted ? 2 : undefined) ?? '';
}

/** Host-supplied regex macros, bound to the displayed message's own variable data. */
export function messageVariableMacros(rules, data = {}) {
  const macros = {};
  for (const rule of rules) {
    for (const text of [rule.findRegex, rule.replaceString, ...(rule.trimStrings ?? [])]) {
      if (typeof text !== 'string') continue;
      for (const [, name, mode, path] of text.matchAll(/\{\{((get|format)_message_variable::([^{}]+))\}\}/gi)) {
        macros[name] = messageVariableJson(data, path, mode.toLowerCase() === 'format');
      }
    }
  }
  return macros;
}
