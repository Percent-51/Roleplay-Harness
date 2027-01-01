import { readFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { archiveRetirement, previewRetirement, removeArchivedSource, restoreRetirement } from './retirement.mjs';

const run = promisify(execFile);
const failure = (code, message) => Object.assign(new Error(message), { code });

/** 固定只读PowerShell。记录以环境JSON传入，不拼接路径/命令；任何查询失败原样拒绝。 */
export function createWindowsInactiveCheck({ execute = run, shell = 'pwsh.exe' } = {}) {
  return async record => {
    if (process.platform !== 'win32') throw failure('STORAGE_INACTIVE_PLATFORM', '此CLI实时核验只支持Windows；其它平台由原owner提供assertInactive。');
    const a = record.attestation;
    if (!Array.isArray(a?.processIds) || !Array.isArray(a?.ports)
      || [...a.processIds, ...a.ports].some(value => !Number.isInteger(value) || value <= 0)
      || a.ports.some(value => value > 65535)) throw failure('STORAGE_INACTIVE_RECORD', 'owner须明确登记已知processIds及ports（无引用用空数组）。');
    const script = `$ErrorActionPreference='Stop'
$inputRecord=$env:RPH_RETIREMENT_CHECK|ConvertFrom-Json
$source=[IO.Path]::GetFullPath($inputRecord.sourceRoot).TrimEnd([char]92)
$normal=$source.Replace([char]92,[char]47)
$processes=@(Get-CimInstance Win32_Process)
if(@($processes|Where-Object { $_.ProcessId -in $inputRecord.attestation.processIds }).Count) { throw 'Declared process still live; retirement rejected' }
if(@($processes|Where-Object { $_.ParentProcessId -in $inputRecord.attestation.processIds }).Count) { throw 'Declared process has a live child; retirement rejected' }
$hits=@($processes|Where-Object { ($_.ExecutablePath -and ($_.ExecutablePath -eq $source -or $_.ExecutablePath.StartsWith($source+[char]92,[StringComparison]::OrdinalIgnoreCase))) -or ($_.CommandLine -and ($_.CommandLine.Contains($source,[StringComparison]::OrdinalIgnoreCase) -or $_.CommandLine.Contains($normal,[StringComparison]::OrdinalIgnoreCase))) })
if($hits.Count) { throw 'Source has current process references; retirement rejected' }
if(@($inputRecord.attestation.ports).Count) { $listeners=@(Get-NetTCPConnection -State Listen); if(@($listeners|Where-Object LocalPort -In $inputRecord.attestation.ports).Count) { throw 'Declared port still listening; retirement rejected' } }
'RPH_INACTIVE_CONFIRMED'`;
    const result = await execute(shell, ['-NoLogo', '-NonInteractive', '-Command', script], {
      env: { ...process.env, RPH_RETIREMENT_CHECK: JSON.stringify(record) }, windowsHide: true, maxBuffer: 1024 * 1024,
    });
    if (result.stdout.trim() !== 'RPH_INACTIVE_CONFIRMED') throw failure('STORAGE_INACTIVE', '当前引用检查未返回明确成功。');
    return true;
  };
}

export async function runRetirementCli(args, dependencies = {}) {
  if (!args.length) throw failure('STORAGE_USAGE', '用法：retirement-cli.mjs PLAN.json [--archive [--remove-source] | --remove RECEIPT.json | --restore RECEIPT.json [NEW_EMPTY_ROOT]]');
  const [planFile, mode, ...tail] = args;
  const plan = JSON.parse(await (dependencies.readFile ?? readFile)(resolve(planFile), 'utf8'));
  const options = { ...plan, assertInactive: dependencies.assertInactive ?? createWindowsInactiveCheck(dependencies) };
  if (!mode && tail.length === 0) return previewRetirement(options, dependencies);
  if (mode === '--archive' && (tail.length === 0 || (tail.length === 1 && tail[0] === '--remove-source'))) {
    const result = [];
    for (const record of plan.records ?? []) result.push(await archiveRetirement({ ...options, record, removeSource: tail[0] === '--remove-source' }, dependencies));
    return result;
  }
  if (mode === '--remove' && tail.length === 1) {
    const receiptFile = resolve(tail[0]);
    const receipt = JSON.parse(await (dependencies.readFile ?? readFile)(receiptFile, 'utf8'));
    const record = plan.records?.find(row => row.id === receipt.id);
    if (!record) throw failure('STORAGE_RECORD', '删除须有plan中同id的原owner记录。');
    return removeArchivedSource({ ...options, record, receiptFile }, dependencies);
  }
  if (mode === '--restore' && [1, 2].includes(tail.length)) return restoreRetirement({ ...options,
    receiptFile: resolve(tail[0]), ...(tail[1] ? { targetRoot: resolve(tail[1]) } : {}) }, dependencies);
  throw failure('STORAGE_USAGE', '无效模式/参数；默认preview，删除与恢复须明确参数。');
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try { console.log(JSON.stringify(await runRetirementCli(process.argv.slice(2)), null, 2)); }
  catch (error) { console.error(error); process.exitCode = 1; }
}
