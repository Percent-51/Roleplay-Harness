export const ST_NATIVE_COMMAND_OUTCOME_REVISION = 'native-original-command-outcomes-r1';
const drift = () => { throw Object.assign(new Error('Fixed native command outcome source anchor missing or repeated'), { code: 'ST_UNIFIED_SOURCE_DRIFT' }); };
function once(source, from, to) {
  if (typeof source !== 'string' || source.split(from).length !== 2) drift();
  return source.replace(from, to);
}
function projectFunction(source, name, operation) {
  const anchor = 'async function ' + name + '(', start = source.indexOf(anchor), end = source.indexOf('\n}', start) + 2;
  if (start < 0 || end <= start || source.indexOf(anchor, start + anchor.length) !== -1) drift();
  const body = source.slice(start, end);
  return once(source, body, operation(body));
}

export function projectStNativeCommandOutcomeScriptSourceCandidate(source) {
  if (source?.includes('worldRuntimeCommandError')) drift();
  return projectFunction(source, 'processCommands', body => once(body, '        clearChatInput: true,',
    `        clearChatInput: true,
        worldRuntimeCommandError: error => {
            worldRuntimeFault = { revision: ++worldRuntimeFaultRevision, error };
        },`));
}

export function projectStNativeCommandOutcomeSlashSourceCandidate(source) {
  if (source?.includes('worldRuntimeCommandError')) drift();
  let projected = projectFunction(source, 'executeSlashCommandsOnChatInput', body => {
    let result = once(body, '            source: options.source,', '            source: options.source,\n            worldRuntimeCommandError: options.worldRuntimeCommandError,');
    return once(result, '    } catch (e) {\n        document.querySelector',
      `    } catch (e) {
        if (e.cause !== 'abort') options.worldRuntimeCommandError?.(e);
        document.querySelector`);
  });
  return projectFunction(projected, 'executeSlashCommandsWithOptions', body => {
    let result = once(body, '        if (options.handleParserErrors && e instanceof SlashCommandParserError) {',
      `        if (options.handleParserErrors && e instanceof SlashCommandParserError) {
            if (e.cause !== 'abort') options.worldRuntimeCommandError?.(e);`);
    return once(result, '        if (options.handleExecutionErrors) {',
      `        if (options.handleExecutionErrors) {
            if (e.cause !== 'abort') options.worldRuntimeCommandError?.(e);`);
  });
}
