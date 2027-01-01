// TavernHelper 4.13.2 (c73b9b4): src/store/settings/character.ts,
// src/type/backward.ts and src/store/scripts.ts, PolyForm Noncommercial 1.0.0.
// Read the public fields without migrating the author's original card.
export function helperCharacterSettings(extensions = {}) {
  if (!Object.hasOwn(extensions, 'tavern_helper')) return {
    scripts: extensions.TavernHelper_scripts, variables: extensions.TavernHelper_characterScriptVariables,
  };
  const raw = extensions.tavern_helper;
  return (Array.isArray(raw) ? Object.fromEntries(raw) : raw) ?? {};
}

// A legacy folder wraps its children in value and is on by default. A modern
// folder requires a separate opt-in. Neither can override a disabled child.
export function* helperScriptEntries(trees) {
  for (const tree of trees) {
    const folder = tree?.type === 'folder';
    const children = folder ? tree.scripts ?? tree.value : [tree];
    if (!Array.isArray(children)) {
      yield { entry: tree, enabled: false };
      continue;
    }
    const parentOn = tree?.enabled !== false && tree?.disabled !== true &&
      (!folder || !Array.isArray(tree.scripts) || tree.enabled === true);
    for (const entry of children) {
      const script = entry?.value ?? entry;
      const enabled = parentOn && entry?.enabled !== false && entry?.disabled !== true &&
        script?.enabled === true && !script.disabled;
      yield { entry, script, enabled, folder };
    }
  }
}
