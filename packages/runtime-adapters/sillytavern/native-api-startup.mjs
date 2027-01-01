export function projectUnconfiguredHordeStartup(source) {
  const declaration = 'export function changeMainAPI(api = null) {';
  const probe = "    if (main_api == 'koboldhorde') {\n        getStatusHorde();\n        getHordeModels(true);\n    }";
  const settings = '        $(`#main_api option[value=${main_api}]`).attr(\'selected\', \'true\');\n        changeMainAPI();';
  const markers = [declaration, probe, settings];
  for (const marker of markers) {
    if (source.indexOf(marker) < 0 || source.indexOf(marker) !== source.lastIndexOf(marker)) {
      throw Object.assign(new Error('ST 1.19.0 Horde startup source moved: ' + marker), { code: 'ST_UNIFIED_SOURCE_DRIFT' });
    }
  }
  // Keep normal API selection (and its UI and offline transition) intact.
  // Only this dedicated player's settings read can defer an unconfigured Horde probe.
  return source
    .replace(declaration, `${declaration}\n    return applyWorldRuntimeMainAPI(api, false);\n}\n\nfunction applyWorldRuntimeMainAPI(api, passiveSettingsRead) {`)
    .replace(probe, probe.replace("    if (main_api == 'koboldhorde') {", "    const unconfiguredHordeStartup = passiveSettingsRead && power_user.auto_connect === false\n        && Array.isArray(horde_settings.models) && horde_settings.models.length === 0;\n    if (main_api == 'koboldhorde' && !unconfiguredHordeStartup) {"))
    .replace(settings, settings.replace('changeMainAPI();', 'applyWorldRuntimeMainAPI(null, true);'));
}
