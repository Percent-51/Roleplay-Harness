param(
  [Parameter(Mandatory=$true)][string]$InstanceRoot,
  [Parameter(Mandatory=$true)][int]$OwnerProcessId,
  [Parameter(Mandatory=$true)][int]$Port
)
$ErrorActionPreference = 'Stop'
# The Node recovery caller decodes this JSON pipe as UTF-8, including the exact root.
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$processes = @(Get-CimInstance Win32_Process -ErrorAction Stop)
$owner = @($processes | Where-Object ProcessId -eq $OwnerProcessId)
$nodes = @($processes | Where-Object Name -eq 'node.exe')
$unknown = @($nodes | Where-Object { [string]::IsNullOrEmpty($_.CommandLine) })
$normalizedRoot = $InstanceRoot.Replace('/', '\')
$roots = @($nodes | Where-Object {
  $_.CommandLine -and $_.CommandLine.Replace('/', '\').IndexOf($normalizedRoot, [StringComparison]::OrdinalIgnoreCase) -ge 0
} | Select-Object ProcessId,ParentProcessId)
$listeners = @(Get-NetTCPConnection -State Listen -ErrorAction Stop | Where-Object LocalPort -eq $Port |
  Select-Object LocalAddress,LocalPort,OwningProcess)
[ordered]@{
  complete = ($unknown.Count -eq 0)
  instanceRoot = $InstanceRoot
  ownerPid = $OwnerProcessId
  port = $Port
  ownerProcesses = @($owner | Select-Object ProcessId,ParentProcessId)
  rootProcesses = $roots
  listeners = $listeners
  unobservableNodeCount = $unknown.Count
} | ConvertTo-Json -Depth 5 -Compress
