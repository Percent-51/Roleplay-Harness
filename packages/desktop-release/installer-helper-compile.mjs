import * as fs from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ORIGINAL_HELPER_ROOT = resolve(process.env.RPH_INSTALLER_SOURCE || join(import.meta.dirname, '../../../dsh-builds/rc2-ddac9676'));
export const HELPER_EXPORTS = Object.freeze(['InstallerReportDirectoryFailure', 'InstallerReportExtractFailure',
  'UninstallRemoveData', 'UninstallRemoveEmptyParents', 'InstallerFindProcess', 'InstallerShowProgress',
  'InstallerFinishProgress', 'InstallerApplyFrame', 'InstallerPresentWelcome', 'InstallerExtract',
  'InstallerStartRestartStatus', 'ShowRestartStatusW']);
export const HELPER_SYSTEM_IMPORTS = Object.freeze(['kernel32.dll', 'user32.dll', 'gdi32.dll', 'comctl32.dll',
  'dwmapi.dll', 'gdiplus.dll', 'ole32.dll', 'shell32.dll', 'advapi32.dll']);
const scriptPath = 'apps/desktop/scripts/prepare-windows-installer.ps1';
const cppPath = 'apps/desktop/installer/window-frame.cpp';
const failureEvidence = new WeakMap();
const fail = (code, message) => Object.assign(new Error(message), { code });
export const helperCompileFailureEvidence = error => failureEvidence.get(error) ?? null;
const inside = (root, path) => { const r = relative(root, path); return r === '' || (!r.startsWith(`..${sep}`) && r !== '..' && !isAbsolute(r)); };

async function ordinary(path, io, directory = false) {
  const stat = await io.lstat(path);
  if (stat.isSymbolicLink() || !(directory ? stat.isDirectory() : stat.isFile())
    || resolve(await io.realpath(path)).toLowerCase() !== resolve(path).toLowerCase()) {
    throw fail('HELPER_NOT_ORDINARY', `需要准确普通${directory ? '目录' : '文件'}：${path}`);
  }
  return stat;
}
async function absent(path, io) {
  try { await io.lstat(path); } catch (error) { if (error.code === 'ENOENT') return; throw error; }
  throw fail('HELPER_OUTPUT_EXISTS', `输出已存在，保留原产物：${path}`);
}
async function newSynced(path, data, io) {
  const handle = await io.open(path, 'wx');
  let primary;
  try { await handle.writeFile(data); await handle.sync(); }
  catch (error) { primary = error; throw error; }
  finally { try { await handle.close(); } catch (error) { if (!primary) throw error; } }
}
async function captureSources(root, io) {
  const paths = [scriptPath, cppPath, 'LICENSE', ...['brand', 'brand-2x', 'brand-dark', 'brand-dark-2x',
    'uninstaller-sidebar'].map(name => `apps/desktop/installer/assets/${name}.png`)];
  const rows = [];
  for (let i = 0; i < paths.length; i++) {
    const path = paths[i];
    const sourceFile = join(root, path);
    await ordinary(sourceFile, io);
    const body = await io.readFile(sourceFile);
    rows.push({ path, sourceFile, bytes: body.length, base64: body.toString('base64') });
    if (/\.(cpp|h)$/u.test(path)) {
      for (const match of body.toString('utf8').matchAll(/^\s*#include\s+"([^"\r\n]+)"/gmu)) {
        const target = resolve(dirname(sourceFile), match[1]);
        if (!inside(join(root, 'apps/desktop/installer'), target)) throw fail('HELPER_INCLUDE_PATH', `原 include 越界：${match[1]}`);
        const child = relative(root, target).split(sep).join('/');
        if (!paths.includes(child)) paths.push(child);
      }
    }
  }
  return rows;
}

export async function prepareInstallerHelperCompile(input, dependencies = {}) {
  const io = dependencies.fileSystem ?? fs;
  for (const field of ['sourceRoot', 'runRoot', 'powershell']) {
    if (typeof input[field] !== 'string' || !isAbsolute(input[field])) throw fail('HELPER_ABSOLUTE_PATH', `须显式绝对路径：${field}`);
  }
  const sourceRoot = resolve(input.sourceRoot), runRoot = resolve(input.runRoot), powershell = resolve(input.powershell);
  if (inside(sourceRoot, runRoot) || inside(runRoot, sourceRoot)) throw fail('HELPER_OUTPUT_BOUNDARY', '编译输出不得覆盖原 sourceRoot。');
  await ordinary(sourceRoot, io, true);
  await ordinary(dirname(runRoot), io, true);
  await ordinary(powershell, io);
  await absent(runRoot, io);
  const sources = await captureSources(sourceRoot, io);
  const tools = await (dependencies.probeTools ?? probeOriginalHelperTools)({ powershell, parent: dirname(runRoot) });
  return { format: 'rph-original-installer-helper-plan@1', sourceRoot, runRoot, powershell,
    originalScript: join(sourceRoot, scriptPath), outputDirectory: join(runRoot, 'original-output'),
    supplyDirectory: join(runRoot, 'supply'), tools, sources, canCompile: tools.ready === true,
    executed: false, actualDll: false, installerBuilt: false, aclModified: false,
    originalArguments: ['-OutputDirectory', join(runRoot, 'original-output')], requiredExports: [...HELPER_EXPORTS],
    allowedImports: [...HELPER_SYSTEM_IMPORTS] };
}

function runPowerShell(executable, args) {
  return new Promise((accept, reject) => {
    const process = spawn(executable, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    process.stdout.setEncoding('utf8'); process.stderr.setEncoding('utf8');
    process.stdout.on('data', value => { stdout += value; }); process.stderr.on('data', value => { stderr += value; });
    process.once('error', reject);
    process.once('close', (exitCode, signal) => accept({ exitCode, signal, stdout, stderr }));
  });
}
const encoded = text => Buffer.from(text, 'utf16le').toString('base64');
export function originalHelperProbeSource(parent) {
  const parent64 = Buffer.from(parent).toString('base64');
  return `$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
$parentPath=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${parent64}'))
$vswhere=Join-Path \${env:ProgramFiles(x86)} 'Microsoft Visual Studio/Installer/vswhere.exe'
$result=[ordered]@{ready=$false;vswhere=$vswhere;state='missing';administratorRequiredForCompile=$false;query=@('-latest','-products','*','-requires','Microsoft.VisualStudio.Component.VC.Tools.x86.x64','-property','installationPath')}
$labels=@(& (Join-Path $env:SystemRoot 'System32/icacls.exe') $parentPath);$labelExit=$LASTEXITCODE
if($labelExit -ne 0){throw "Parent label read failed: $labelExit"}
$result.parentLabelRead=$labels
if(($labels -join '\n') -match 'S-1-16-4096|Low Mandatory Level|低强制级别'){throw 'HELPER_LOW_PARENT: preserve original labels; choose a normal new output parent.'}
if(-not [IO.File]::Exists($vswhere)){$result.error='Windows installer preparation requires Visual Studio C++ Build Tools and a Windows SDK.';$result|ConvertTo-Json -Depth 8;exit 0}
$selected=@(& $vswhere @($result.query));$queryExit=$LASTEXITCODE
if($queryExit -ne 0){throw "Original vswhere failed: $queryExit"}
if($selected.Count -ne 1 -or -not $selected[0]){$result.error='Visual Studio C++ Build Tools are missing.';$result|ConvertTo-Json -Depth 8;exit 0}
$visualStudio=$selected[0];$result.visualStudio=$visualStudio
$result.vcvars=Join-Path $visualStudio 'VC/Auxiliary/Build/vcvars32.bat'
$versionFile=Join-Path $visualStudio 'VC/Auxiliary/Build/Microsoft.VCToolsVersion.default.txt'
if(-not [IO.File]::Exists($result.vcvars) -or -not [IO.File]::Exists($versionFile)){$result.error='Original vcvars32 or VCToolsVersion is missing.';$result|ConvertTo-Json -Depth 8;exit 0}
$version=([IO.File]::ReadAllText($versionFile)).Trim();$result.compilerVersion=$version
$result.compiler=Join-Path $visualStudio "VC/Tools/MSVC/$version/bin/Hostx86/x86/cl.exe"
$kits=(Get-ItemProperty -LiteralPath 'HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows Kits\\Installed Roots' -ErrorAction Stop).KitsRoot10
$result.sdkRoot=$kits;$result.sdkLibraries=@()
foreach($dir in @(Get-ChildItem -LiteralPath (Join-Path $kits 'Lib') -Directory)){
 $um=Join-Path $dir.FullName 'um/x86';$crt=Join-Path $dir.FullName 'ucrt/x86'
 if([IO.File]::Exists((Join-Path $um 'user32.lib')) -and [IO.File]::Exists((Join-Path $crt 'libucrt.lib'))){$result.sdkLibraries+=@{version=$dir.Name;um=$um;ucrt=$crt}}
}
$result.ready=[IO.File]::Exists($result.compiler) -and $result.sdkLibraries.Count -gt 0
$result.state=if($result.ready){'available-original-vcvars-selects-final-sdk'}else{'missing'}
if(-not $result.ready){$result.error='Original x86 compiler or Windows SDK libraries are missing.'}
$result|ConvertTo-Json -Depth 8`;
}
export async function probeOriginalHelperTools({ powershell, parent }) {
  const result = await runPowerShell(powershell, ['-NoProfile', '-EncodedCommand', encoded(originalHelperProbeSource(parent))]);
  if (result.exitCode !== 0) throw Object.assign(fail('HELPER_TOOL_PREFLIGHT', result.stderr || '原工具预检失败。'), { result });
  return JSON.parse(result.stdout.replace(/^\uFEFF/u, ''));
}

// Only Start-Process starts the original script; path values stay data in CONTROL.json.
export function originalHelperWorkerSource(controlFile) {
  const control64 = Buffer.from(controlFile).toString('base64');
  return `$ErrorActionPreference='Stop'
$controlFile=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${control64}'))
$control=Get-Content -LiteralPath $controlFile -Raw|ConvertFrom-Json
$originalFailure=$null;$global:LASTEXITCODE=$null
try{& $control.originalScript -OutputDirectory $control.outputDirectory}catch{$originalFailure=$_.Exception}
$nativeExit=$LASTEXITCODE
$record=[ordered]@{originalScript=$control.originalScript;outputDirectory=$control.outputDirectory;nativeExitCode=$nativeExit;scriptSucceeded=($null -eq $originalFailure);error=$null}
if($originalFailure){$record.error=@{message=$originalFailure.Message;type=$originalFailure.GetType().FullName;stack=$originalFailure.StackTrace}}
$diagnosticFailure=$null
try{
 $bytes=[Text.Encoding]::UTF8.GetBytes(($record|ConvertTo-Json -Depth 8))
 $stream=[IO.File]::Open($control.originalReceipt,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
 try{$stream.Write($bytes,0,$bytes.Length);$stream.Flush($true)}finally{$stream.Dispose()}
}catch{$diagnosticFailure=$_.Exception}
if($originalFailure){[Console]::Error.WriteLine($originalFailure.ToString());if($diagnosticFailure){[Console]::Error.WriteLine('SECONDARY_DIAGNOSTIC: '+$diagnosticFailure.ToString())};exit 1}
if($diagnosticFailure){[Console]::Error.WriteLine('COMPILER_COMPLETED_DIAGNOSTIC_FAILED: '+$diagnosticFailure.ToString());exit 1}
exit 0`;
}
export const ORIGINAL_HELPER_LAUNCHER_SOURCE = `param([Parameter(Mandatory)][string]$ControlFile)
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
$control=Get-Content -LiteralPath $ControlFile -Raw|ConvertFrom-Json
$arguments=@('-NoProfile','-EncodedCommand',$control.workerEncoded)
$child=Start-Process -FilePath $control.powershell -ArgumentList $arguments -WindowStyle Hidden -PassThru -RedirectStandardOutput $control.stdout -RedirectStandardError $control.stderr
$child.WaitForExit();$child.Refresh()
$result=[ordered]@{pid=$child.Id;processExitCode=$child.ExitCode;originalReceipt=$null;receiptError=$null}
try{$result.originalReceipt=Get-Content -LiteralPath $control.originalReceipt -Raw|ConvertFrom-Json}catch{$result.receiptError=$_.Exception.ToString()}
$result|ConvertTo-Json -Depth 10
`;
async function defaultRunner(plan, io) {
  const controlFile = join(plan.runRoot, 'CONTROL.json');
  const launcher = join(plan.runRoot, 'LAUNCH-ORIGINAL.ps1');
  const control = { originalScript: plan.originalScript, outputDirectory: plan.outputDirectory,
    powershell: plan.powershell, originalReceipt: join(plan.runRoot, 'ORIGINAL-RESULT.json'),
    stdout: join(plan.runRoot, 'stdout.log'), stderr: join(plan.runRoot, 'stderr.log'),
    workerEncoded: encoded(originalHelperWorkerSource(controlFile)) };
  await newSynced(controlFile, JSON.stringify(control), io);
  await newSynced(launcher, ORIGINAL_HELPER_LAUNCHER_SOURCE, io);
  const result = await runPowerShell(plan.powershell, ['-NoProfile', '-File', launcher, '-ControlFile', controlFile]);
  if (result.exitCode !== 0) throw Object.assign(fail('HELPER_LAUNCH_FAILED', result.stderr || '原 PowerShell 启动失败。'), { processResult: result });
  return { ...JSON.parse(result.stdout.replace(/^\uFEFF/u, '')), launcherExitCode: result.exitCode };
}

export function inspectInstallerHelperPe(body) {
  const bad = message => { throw fail('HELPER_PE', message); };
  const range = (offset, size) => { if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(size) || offset < 0 || size < 0 || offset + size > body.length) bad('PE 字节范围越界。'); };
  range(0, 64); if (body.readUInt16LE(0) !== 0x5a4d) bad('缺 MZ。');
  const pe = body.readUInt32LE(60); range(pe, 24); if (body.readUInt32LE(pe) !== 0x4550) bad('缺 PE signature。');
  const machine = body.readUInt16LE(pe + 4), sections = body.readUInt16LE(pe + 6), optionalSize = body.readUInt16LE(pe + 20);
  const characteristics = body.readUInt16LE(pe + 22), opt = pe + 24;
  range(opt, optionalSize); if (machine !== 0x14c || optionalSize < 112 || body.readUInt16LE(opt) !== 0x10b || !(characteristics & 0x2000)) bad('须为 x86 PE32 DLL。');
  const directoryCount = body.readUInt32LE(opt + 92); if (directoryCount < 2 || directoryCount * 8 + 96 > optionalSize) bad('PE data directories 无效。');
  const table = opt + optionalSize; range(table, sections * 40);
  const rva = (value, size) => {
    for (let i = 0; i < sections; i++) {
      const s = table + i * 40, start = body.readUInt32LE(s + 12), rawSize = body.readUInt32LE(s + 16), raw = body.readUInt32LE(s + 20);
      if (value >= start && value - start + size <= rawSize) { const offset = raw + value - start; range(offset, size); return offset; }
    }
    bad('PE RVA 没有普通文件 bytes。');
  };
  const string = value => {
    const start = rva(value, 1); let end = start;
    while (end < body.length && body[end] !== 0) { rva(value + end - start, 1); end++; }
    if (end === body.length || end === start || end - start > 4096) bad('PE string 无效。');
    return body.toString('ascii', start, end);
  };
  const exportRva = body.readUInt32LE(opt + 96), exportSize = body.readUInt32LE(opt + 100);
  const exportsAt = rva(exportRva, 40), count = body.readUInt32LE(exportsAt + 24), functions = body.readUInt32LE(exportsAt + 20);
  if (count !== HELPER_EXPORTS.length || functions !== HELPER_EXPORTS.length) bad('须为原完整 C++/include 闭包的准确十二个 exports。');
  const names = rva(body.readUInt32LE(exportsAt + 32), count * 4), ordinals = rva(body.readUInt32LE(exportsAt + 36), count * 2);
  const entries = rva(body.readUInt32LE(exportsAt + 28), functions * 4);
  const exports = [];
  for (let i = 0; i < count; i++) {
    exports.push(string(body.readUInt32LE(names + i * 4)));
    const ordinal = body.readUInt16LE(ordinals + i * 2); if (ordinal >= functions) bad('Export ordinal 越界。');
    const address = body.readUInt32LE(entries + ordinal * 4);
    if (address >= exportRva && address < exportRva + exportSize) bad('不允许 forwarded helper export。');
    rva(address, 1);
  }
  if (new Set(exports).size !== count || HELPER_EXPORTS.some(name => !exports.includes(name))) bad('缺准确 required export。');
  const imports = [];
  const importRva = body.readUInt32LE(opt + 104), importSize = body.readUInt32LE(opt + 108);
  if (!importRva || importSize < 20) bad('缺原 Windows imports。');
  let terminated = false;
  for (let i = 0; i + 20 <= importSize; i += 20) {
    const at = rva(importRva + i, 20);
    if (body.subarray(at, at + 20).every(value => value === 0)) { terminated = true; break; }
    const name = string(body.readUInt32LE(at + 12)).toLowerCase();
    if (!HELPER_SYSTEM_IMPORTS.includes(name)) bad(`未知系统 dependency：${name}`);
    if (imports.includes(name)) bad(`重复 import descriptor：${name}`);
    imports.push(name);
  }
  if (!terminated || !imports.length) bad('Imports 未终止或为空。');
  // /MT forbids a silently introduced CRT dependency, including delay imports.
  if (directoryCount > 13 && body.readUInt32LE(opt + 96 + 13 * 8) !== 0) bad('原 helper 不接受额外 delay-import 闭包。');
  return { machine, magic: 0x10b, dll: true, exports, imports, bytes: body.length };
}

export async function executeInstallerHelperCompile(plan, dependencies = {}) {
  const io = dependencies.fileSystem ?? fs;
  if (plan.format !== 'rph-original-installer-helper-plan@1') throw fail('HELPER_PLAN', '需要完整原 helper plan。');
  const fresh = await prepareInstallerHelperCompile(plan, dependencies);
  if (JSON.stringify(fresh.sources) !== JSON.stringify(plan.sources) || fresh.originalScript !== plan.originalScript
    || fresh.outputDirectory !== plan.outputDirectory || fresh.supplyDirectory !== plan.supplyDirectory
    || JSON.stringify(fresh.originalArguments) !== JSON.stringify(plan.originalArguments)) throw fail('HELPER_SOURCE_DRIFT', '原源或调用参数漂移，未启动。');
  if (!fresh.canCompile) throw Object.assign(fail('HELPER_TOOLS_MISSING', fresh.tools.error || '原工具未知或缺失。'), { tools: fresh.tools });
  const evidence = { executed: false, compilerCompleted: false, compilerResult: null, supplied: false,
    partialPreserved: true, autoRetry: false, aclModified: false, diagnosticErrors: [] };
  const diagnostic = async (name, value) => {
    try { await (dependencies.writeDiagnostic ?? ((n, v) => newSynced(join(plan.runRoot, n), JSON.stringify(v, null, 2) + '\n', io)))(name, value); }
    catch (error) { evidence.diagnosticErrors.push({ name, error }); }
  };
  let failure, result;
  try {
    await io.mkdir(plan.runRoot);
    await diagnostic('PREFLIGHT.json', fresh);
    evidence.executed = true;
    evidence.compilerResult = await (dependencies.runOriginal ?? defaultRunner)(fresh, io);
    const native = evidence.compilerResult;
    evidence.compilerCompleted = Number.isInteger(native.processExitCode);
    await diagnostic('PROCESS-RESULT.json', native);
    if (native.processExitCode !== 0 || native.launcherExitCode !== 0 || !native.originalReceipt?.scriptSucceeded
      || native.originalReceipt.nativeExitCode !== 0) {
      throw Object.assign(fail('HELPER_COMPILE_FAILED', native.originalReceipt?.error?.message || native.receiptError || `原编译失败：${native.processExitCode}`), { compilerResult: native });
    }
    const originalDll = join(plan.outputDirectory, 'window-frame.dll');
    await ordinary(originalDll, io);
    const body = await io.readFile(originalDll), pe = inspectInstallerHelperPe(body);
    await io.mkdir(plan.supplyDirectory);
    const sourceFile = join(plan.supplyDirectory, 'window-frame.dll');
    await newSynced(sourceFile, body, io);
    await ordinary(sourceFile, io);
    if (!(await io.readFile(sourceFile)).equals(body)) throw fail('HELPER_COPY_DIFFERENT', 'DLL data-copy 全文不相等。');
    result = { format: 'rph-original-installer-helper-supply@1', complete: true, activeWrites: 0,
      sourceFile, bytes: body.length, files: [{ path: 'window-frame.dll', sourceFile, bytes: body.length }], pe,
      originalDll, originalScript: fresh.originalScript, originalArguments: fresh.originalArguments,
      compilerResult: native, tools: fresh.tools,
      sourceFiles: fresh.sources.filter(row => /\.(cpp|h)$/u.test(row.path)),
      licenseFiles: fresh.sources.filter(row => row.path === 'LICENSE'),
      supplied: true, installerBuilt: false, installed: false, dllExecuted: false, aclModified: false };
    evidence.supplied = true;
    await diagnostic('FILE-SUPPLY.json', result);
  } catch (error) { failure = error; }
  if (failure) {
    await diagnostic('FAILURE.json', { ...evidence, originalError: { message: failure.message, code: failure.code },
      diagnosticErrors: evidence.diagnosticErrors.map(row => ({ name: row.name, message: row.error.message })) });
    failureEvidence.set(failure, evidence);
    throw failure;
  }
  if (evidence.diagnosticErrors.length) {
    const error = fail('HELPER_DIAGNOSTIC_FAILED', '编译和供件已完成，但回执不完整；不得重复编译。');
    failureEvidence.set(error, { ...evidence, result }); throw error;
  }
  return result;
}

export async function runInstallerHelperCompile(args) {
  if (!((args[0] === '--prepare' && args.length === 3) || (args[0] === '--execute' && args.length === 2))) {
    throw fail('HELPER_USAGE', '用法：node installer-helper-compile.mjs --prepare INPUT.json NEW_PLAN.json | --execute PLAN.json');
  }
  const input = JSON.parse(await fs.readFile(resolve(args[1]), 'utf8'));
  if (resolve(input.sourceRoot) !== resolve(ORIGINAL_HELPER_ROOT)) throw fail('HELPER_ORIGINAL_SOURCE', 'CLI 只允许原固定 rc2-ddac9676 sourceRoot。');
  if (args[0] === '--execute') return executeInstallerHelperCompile(input);
  const plan = await prepareInstallerHelperCompile(input);
  const destination = resolve(args[2]);
  if (inside(plan.sourceRoot, destination) || inside(plan.runRoot, destination)) throw fail('HELPER_PLAN_BOUNDARY', '前像 plan 必须在原输入和新运行根之外。');
  await newSynced(destination, JSON.stringify(plan, null, 2) + '\n', fs);
  return { planFile: destination, canCompile: plan.canCompile, tools: plan.tools, executed: false };
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runInstallerHelperCompile(process.argv.slice(2)).then(value => console.log(JSON.stringify(value, null, 2)), error => {
    console.error(error); const evidence = helperCompileFailureEvidence(error); if (evidence) console.error(evidence); process.exitCode = 1;
  });
}
