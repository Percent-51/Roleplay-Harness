[CmdletBinding()]
param([Parameter(Mandatory)][string]$SourceReceipt,[Parameter(Mandatory)][string]$Revision,[Parameter(Mandatory)][string]$RecordRoot,[switch]$Execute)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'standard-directory-copy.ps1')
if ([string]::IsNullOrWhiteSpace($env:LOCALAPPDATA) -or -not [IO.Path]::IsPathFullyQualified($env:LOCALAPPDATA)) {throw 'Current LOCALAPPDATA must be an explicit absolute path.'}
$programs=Join-Path ([IO.Path]::GetFullPath($env:LOCALAPPDATA)) 'Programs'
$arguments=@{SourceReceipt=$SourceReceipt;Revision=$Revision;RecordRoot=$RecordRoot;ProgramsRoot=$programs}
if (-not $Execute) {
  $plan=Get-RphStandardDirectoryInstallPlan @arguments
  [pscustomobject]@{state='ready-source-inventory-only';target=$plan.target;recordRoot=$plan.recordRoot;fileCount=$plan.inventory.files.Count;totalBytes=$plan.inventory.totalBytes;parentLabel=$plan.parentLabel;sourceExecutableLabel=$plan.sourceExecutableLabel;files=$plan.inventory.files;directories=$plan.inventory.directories;executed=$false;completed=$false} | ConvertTo-Json -Depth 10
  return
}
$failureEvidence=$null
try { Invoke-RphStandardDirectoryInstall @arguments -FailureEvidence ([ref]$failureEvidence) | ConvertTo-Json -Depth 6 }
catch {
  $original=$_
  if ($failureEvidence) {
    try {
    $summary=[pscustomobject]@{completed=$false;target=$failureEvidence.record.target;copiedFiles=$failureEvidence.record.copiedFiles;copiedBytes=$failureEvidence.record.copiedBytes;partialFile=$failureEvidence.record.partialFile;partialBytes=$failureEvidence.record.partialBytes;receipt=$failureEvidence.receiptPath;original=Get-RphInstallErrorSummary $failureEvidence.original;diagnosticErrors=@($failureEvidence.diagnosticErrors | ForEach-Object {Get-RphInstallErrorSummary $_});retryAllowed=$false}
    [Console]::Error.WriteLine(($summary | ConvertTo-Json -Depth 6 -Compress))
    } catch { $failureEvidence.diagnosticErrors += $_ }
  }
  throw $original
}