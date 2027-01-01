# Pure planning boundary: the caller supplies the original vswhere query function.
function Get-RphHelperToolsComponentPlan {
 [CmdletBinding()]
 param([Parameter(Mandatory)][string]$InstallPath,[Parameter(Mandatory)][string[]]$Components,
   [Parameter(Mandatory)][scriptblock]$InvokeVswhere)
 $expected=@('Microsoft.VisualStudio.Component.VC.Tools.x86.x64','Microsoft.VisualStudio.Component.Windows11SDK.26100')
 if(($Components -join '|') -cne ($expected -join '|')){throw 'Only the original two fixed Build Tools components are authorized.'}
 $root=[IO.Path]::GetFullPath($InstallPath)
 $base=@('-products','Microsoft.VisualStudio.Product.BuildTools','-version','[17.0,18.0)','-all','-format','json')
 $queries=[Collections.Generic.List[object]]::new()
 function Read-Instances([string[]]$Arguments){
  $queries.Add($Arguments)
  $reply=& $InvokeVswhere $Arguments
  if($reply.exitCode -ne 0){$problem=[InvalidOperationException]::new("Original vswhere failed: $($reply.exitCode)");$problem.Data['query']=$Arguments;$problem.Data['result']=$reply;throw $problem}
  $parsed=ConvertFrom-Json -InputObject ($reply.stdout -join "`n") -NoEnumerate -ErrorAction Stop
  if($parsed -isnot [array]){throw 'Original vswhere must return a JSON array.'}
  foreach($row in $parsed){if(-not $row.installationPath -or -not [IO.Path]::IsPathFullyQualified($row.installationPath)){throw 'Original vswhere instance path is unknown.'}}
  return @($parsed | Where-Object {[IO.Path]::GetFullPath($_.installationPath) -eq $root})
 }
 $existing=@(Read-Instances $base)
 if($existing.Count -gt 1){throw 'Original fixed Build Tools instance is ambiguous.'}
 $missing=[Collections.Generic.List[string]]::new()
 if(-not $existing.Count){foreach($component in $Components){$missing.Add($component)}}
 else{
  $instance=$existing[0]
  if(-not $instance.instanceId -or $instance.productId -cne 'Microsoft.VisualStudio.Product.BuildTools' -or $instance.isComplete -ne $true -or
    $instance.installationVersion -notmatch '^17\.' -or $instance.channelId -cne 'VisualStudio.17.Release'){
   throw 'Original fixed Build Tools identity is incomplete or has a different channel; preserve it for explicit tool readback.'
  }
  foreach($component in $Components){
   $matching=@(Read-Instances ($base + @('-requires',$component)))
   if($matching.Count -gt 1){throw 'Original fixed Build Tools component query is ambiguous.'}
   if(-not $matching.Count){$missing.Add($component)}
   elseif($matching[0].instanceId -cne $instance.instanceId -or $matching[0].installationVersion -cne $instance.installationVersion -or
     $matching[0].channelId -cne $instance.channelId){throw 'Original Build Tools instance changed between component queries.'}
  }
 }
 $action=if(-not $existing.Count){'install'}elseif($missing.Count){'modify'}else{'none'}
 $arguments=@()
 if($action -ne 'none'){
  if($action -eq 'modify'){$arguments+=@('modify','--channelId',$existing[0].channelId)}
  $arguments+=@('--quiet','--wait','--norestart','--nocache','--installPath',('"{0}"' -f $root))
  foreach($component in $missing){$arguments+=@('--add',$component)}
 }
 [pscustomobject]@{action=$action;installPath=$root;existing=$existing;missingComponents=$missing.ToArray();
   componentReady=($action -eq 'none');canCompile=$false;queries=$queries.ToArray();arguments=$arguments}
}
