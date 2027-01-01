import { createRequire } from 'node:module';
import { readFile, writeFile } from 'node:fs/promises';
import { join, dirname, resolve } from 'node:path';

const changed = label => Object.assign(new Error(`固定NSIS注册事务接头漂移：${label}`), { code: 'DESKTOP_INSTALLER_SOURCE_CHANGED' });
const failureEvidence = new WeakMap();
export const registrationBuildFailureEvidence = error => failureEvidence.get(error) ?? null;
function once(source, before, after, label) {
  if (source.split(before).length !== 2) throw changed(label);
  return source.replace(before, after);
}
function macro(source, name) {
  const start = source.indexOf(`!macro ${name}\n`), end = source.indexOf('!macroend', start);
  if (start < 0 || end < 0 || source.indexOf(`!macro ${name}\n`, start + 1) >= 0) throw changed(name);
  return source.slice(start, end + '!macroend'.length);
}

/** Preserve each exact upstream value expression; guard every typed write before later ClearErrors. */
function guardWrites(original) {
  let count = 0;
  const projected = original.replace(/^(\s*)WriteReg(Str|DWORD) SHELL_CONTEXT ("[^"\n]+") ("[^"\n]+"|\w+) (.*)$/gm,
    (_all, indent, type, key, name, value) => {
      count++;
      const body = [`Push $R7`, `StrCpy $R7 ${value}`, `Push $R8`, `Push $R9`, `ClearErrors`,
        `System::Call 'kernel32::SetLastError(i 0)'`, `WriteReg${type} SHELL_CONTEXT ${key} ${name} ${value}`,
        `\${If} \${Errors}`, `  System::Call 'kernel32::GetLastError() i.rR9'`,
        `  StrCpy $rphRegistrationStage "WriteReg${type}: ${name.replaceAll('"', '')}"`,
        `  StrCpy $rphRegistrationError $R9`, `  StrCpy $rphRegistrationNsisError 1`,
        `  Call rphAbortRegistrationTransaction`, `\${EndIf}`, `ClearErrors`, `System::Call 'kernel32::SetLastError(i 0)'`,
        `ReadReg${type} $R8 SHELL_CONTEXT ${key} ${name}`, `\${If} \${Errors}`,
        `  System::Call 'kernel32::GetLastError() i.rR9'`,
        `  StrCpy $rphRegistrationStage "ReadReg${type}: ${name.replaceAll('"', '')}"`,
        `  StrCpy $rphRegistrationError $R9`, `  StrCpy $rphRegistrationNsisError 1`,
        `  Call rphAbortRegistrationTransaction`, `\${EndIf}`,
        ...(type === 'DWORD' ? [`IntOp $R7 $R7 + 0`, `IntOp $R8 $R8 + 0`] : []),
        `\${If} $R8 != $R7`, `  StrCpy $rphRegistrationStage "ReadReg${type}: ${name.replaceAll('"', '')}"`,
        `  StrCpy $rphRegistrationError 0`, `  StrCpy $rphRegistrationNsisError 1`,
        `  Call rphAbortRegistrationTransaction`, `\${EndIf}`, `Pop $R9`, `Pop $R8`, `Pop $R7`];
      return body.map(line => indent + line).join('\n');
    });
  return { source: projected, writes: count };
}
export function projectRegistryAddInstallInfo(source) {
  source = source.replaceAll('\r\n', '\n');
  const original = macro(source, 'registryAddInstallInfo');
  const projected = guardWrites(original);
  if (projected.writes !== 19 || /WriteReg(?!Str|DWORD)/.test(original)) throw changed('original 19 typed registry writes');
  return { source: projected.source + '\n', original, writes: projected.writes };
}

export function projectCustomInstallRegistration(source) {
  const newline = source.includes('\r\n') ? '\r\n' : '\n'; source = source.replaceAll('\r\n', '\n');
  const original = macro(source, 'customInstall');
  let after = once(original, '  !insertmacro dshFinishDirectories\n', '', 'finish before last registration');
  after = once(after, '  !insertmacro InstallerPublishStage 4\n', `  \${If} $0 == 1
    StrCpy $rphRegistrationStage "customInstall prior error"
    StrCpy $rphRegistrationError 0
    StrCpy $rphRegistrationNsisError 1
    Call rphAbortRegistrationTransaction
  \${EndIf}
  !insertmacro InstallerPublishStage 4
`, 'prior install errors cannot finish');
  const write = '  WriteRegStr SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" InstallLocation "$INSTDIR"';
  const guarded = guardWrites(write);
  after = once(after, write, guarded.source + '\n  !insertmacro dshFinishDirectories', 'last uninstall InstallLocation guard');
  return { source: source.replace(original, after).replaceAll('\n', newline), original, after };
}

/** Install inside the original computeFinalScript chain before its directory adapter wraps it.
 * The original wrapper produces the fixed installSection then calls this receiver exactly once.
 */
export function installRegistrationBuildProjection({ upstreamRoot, installerUi }, { NsisTarget, directoryInstallSection, templates, fileSystem = { readFile, writeFile }, onConsumed } = {}) {
  if (!NsisTarget || typeof directoryInstallSection !== 'function') throw new TypeError('原NsisTarget与directoryInstallSection必需。');
  const prototype = NsisTarget.prototype, prior = prototype.computeFinalScript;
  const receiver = async function (source, ...args) {
    if (resolve(this.packager.config.nsis?.include ?? '') !== resolve(join(installerUi, 'installer.nsh'))) return prior.call(this, source, ...args);
    // NsisTarget computes/signs the uninstaller first, then the installer. Only the latter
    // consumes this install-stage macro; do not project or count the uninstaller phase.
    if (args[0] === false) return prior.call(this, source, ...args);
    if (args[0] !== true) throw changed('original computeFinalScript isInstaller boolean');
    const section = join(this.outDir, '.nsis-directory-installer', 'installSection.nsh');
    const current = await fileSystem.readFile(section, 'utf8');
    const expected = directoryInstallSection(await fileSystem.readFile(join(templates, 'installSection.nsh'), 'utf8'));
    if (current !== expected) throw changed('fixed original directory installSection body');
    const before = '!include installer.nsh\n';
    const override = `!include installer.nsh\n!macroundef registryAddInstallInfo\n!include "${join(installerUi, 'registration-transaction.nsh')}"\n`;
    const projected = once(current, before, override, 'macro define-before-use override');
    await fileSystem.writeFile(section, projected);
    onConsumed?.();
    return prior.call(this, source, ...args);
  };
  prototype.computeFinalScript = receiver;
  return { receiver, prior, restore() {
    if (prototype.computeFinalScript !== receiver) throw changed('owned build hook replaced before restoration');
    prototype.computeFinalScript = prior;
  } };
}

export async function loadRegistrationBuildInputs(upstreamRoot) {
  const require = createRequire(join(upstreamRoot, 'apps', 'desktop', 'package.json'));
  const packagePath = require.resolve('app-builder-lib/package.json');
  const templates = join(dirname(packagePath), 'templates', 'nsis');
  const registrySource = await readFile(join(templates, 'include', 'installer.nsh'), 'utf8');
  return { require, templates, registrySource };
}

/** One build-only prototype scope. Reject an already installed directory adapter rather
 * than silently placing the receiver outside the required original wrapper order. */
export async function withRegistrationBuildProjection({ upstreamRoot, installerUi }, originalInstaller, action) {
  const inputs = await loadRegistrationBuildInputs(upstreamRoot);
  inputs.require('app-builder-lib');
  const { NsisTarget } = inputs.require('app-builder-lib/out/targets/nsis/NsisTarget.js');
  const prototype = NsisTarget.prototype, symbol = Symbol.for('@deepseek-ai/dsh-desktop/directory-installer');
  if (prototype[symbol]) throw changed('directory adapter already installed in this process; use original fresh builder process for opt-in');
  const descriptor = Object.getOwnPropertyDescriptor(prototype, symbol);
  const { directoryInstallSection } = await import(new URL('file:///' + join(upstreamRoot, 'apps/desktop/scripts/windows-directory-installer.mjs').replaceAll('\\', '/')));
  let consumed = 0;
  const scope = installRegistrationBuildProjection({ upstreamRoot, installerUi }, { NsisTarget, directoryInstallSection, templates: inputs.templates, onConsumed: () => consumed++ });
  let wrapped, installed = false;
  let primary, result;
  try {
    const installer = () => {
      if (installed) return;
      originalInstaller(); installed = true; wrapped = prototype.computeFinalScript;
      if (!prototype[symbol] || wrapped === scope.receiver) throw changed('original installer did not wrap scoped receiver');
    };
    result = await action(installer);
    if (consumed !== 1) throw changed(`exact normal NSIS macro consumer expected once, actual ${consumed}`);
  } catch (error) { primary = error; }
  let buildScopeRestoreError = null, prototypeRestored = false, descriptorRestored = false;
  const buildError = primary ?? null;
  try {
    if (prototype.computeFinalScript !== (installed ? wrapped : scope.receiver)) throw changed('another build replaced scoped prototype');
    prototype.computeFinalScript = scope.prior;
    prototypeRestored = true;
    if (descriptor) Object.defineProperty(prototype, symbol, descriptor); else delete prototype[symbol];
    descriptorRestored = true;
  } catch (error) { buildScopeRestoreError = error; if (!primary) primary = error; }
  if (primary) {
    const diagnosticErrors = [];
    if (buildError && buildScopeRestoreError) {
      try { if (Object.isExtensible(primary)) primary.buildScopeRestoreError = buildScopeRestoreError; }
      catch (error) { diagnosticErrors.push(error); }
    }
    failureEvidence.set(primary, Object.freeze({ originalError: primary, buildError,
      buildScopeRestoreError, scopeRestored: prototypeRestored && descriptorRestored,
      prototypeRestored, descriptorRestored, consumed, diagnosticErrors: Object.freeze(diagnosticErrors) }));
    throw primary;
  }
  return result;
}
