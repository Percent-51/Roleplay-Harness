function Invoke-RphHelperInstallLifecycle {
 [CmdletBinding()]
 param([Parameter(Mandatory)][scriptblock]$StartInstaller, [Parameter(Mandatory)][scriptblock]$WriteDiagnostic,
   [Parameter(Mandatory)][Collections.IDictionary]$Status, [Parameter(Mandatory)][string]$Installer,
   [Parameter(Mandatory)][object[]]$Arguments)
 $diagnostics=[Collections.Generic.List[object]]::new()
 $failure=$null;$process=$null
 function Save-Diagnostic([string]$Name,[object]$Value){try{& $WriteDiagnostic $Name $Value}catch{$diagnostics.Add($_.Exception)}}
 try{
  $process=& $StartInstaller
  Save-Diagnostic 'PROCESS.json' ([pscustomobject]@{pid=$process.Id;executable=$Installer;arguments=$Arguments;startedAt=(Get-Date).ToString('o')})
  $process.WaitForExit();$process.Refresh()
  $Status['executed']=$true;$Status['pid']=$process.Id;$Status['exitCode']=$process.ExitCode;$Status['endedAt']=(Get-Date).ToString('o');$Status['restartRequested']=$process.ExitCode -eq 3010
  if($process.ExitCode -notin @(0,3010)){$failure=[InvalidOperationException]::new("Original Microsoft installer failed: $($process.ExitCode); preserve logs, no retry.");$failure.Data['exitCode']=$process.ExitCode}
  Save-Diagnostic 'RESULT.json' $Status
 }catch{$failure=$_.Exception}
 if($failure){
  Save-Diagnostic 'FAILURE.json' ([pscustomobject]@{message=$failure.Message;originalErrorPreserved=$true;partialPreserved=$true;autoRetry=$false;diagnosticErrors=@($diagnostics|ForEach-Object Message)})
  if($diagnostics.Count){$failure.Data['diagnosticErrors']=$diagnostics.ToArray()}
  throw $failure
 }
 if($diagnostics.Count){$problem=[IO.IOException]::new('Helper installer completed, but its local diagnostic receipt was not fully written. Do not repeat installation.',$diagnostics[0]);$problem.Data['installerResult']=$Status;$problem.Data['diagnosticErrors']=$diagnostics.ToArray();throw $problem}
 [pscustomobject]$Status
}
