[CmdletBinding()]
param([Parameter(Mandatory)][string]$Installer, [Parameter(Mandatory)][string]$SelectionFile,
  [string]$LogRoot, [switch]$Execute)
$ErrorActionPreference='Stop'
foreach($path in @($Installer,$SelectionFile)){if(-not [IO.Path]::IsPathFullyQualified($path)){throw 'Original installer and selection must be absolute paths.'}}
$Installer=[IO.Path]::GetFullPath($Installer)
$SelectionFile=[IO.Path]::GetFullPath($SelectionFile)
if(([IO.File]::GetAttributes($Installer) -band [IO.FileAttributes]::ReparsePoint) -ne 0){throw 'Installer must be a normal file.'}
$signature=Get-AuthenticodeSignature -LiteralPath $Installer
if($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch 'CN=Microsoft Corporation'){throw 'Original Microsoft installer signature is required.'}
$selection=Get-Content -LiteralPath $SelectionFile -Raw | ConvertFrom-Json
$components=@('Microsoft.VisualStudio.Component.VC.Tools.x86.x64','Microsoft.VisualStudio.Component.Windows11SDK.26100')
if($selection.product -ne 'Microsoft.VisualStudio.2022.BuildTools' -or (@($selection.selectedComponents) -join '|') -cne ($components -join '|')){throw 'Only the original two fixed Build Tools components are authorized.'}
$installPath=Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\2022\BuildTools'
if([IO.Path]::GetFullPath($selection.installPath) -ne $installPath){throw 'The original Build Tools install location changed.'}
if(-not ('RphHelperInstallerLabel' -as [type])){Add-Type -TypeDefinition @'
using System;using System.Runtime.InteropServices;
public static class RphHelperInstallerLabel {
 [DllImport("advapi32.dll",CharSet=CharSet.Unicode)] static extern uint GetNamedSecurityInfoW(string n,int type,uint flags,out IntPtr o,out IntPtr g,out IntPtr d,out IntPtr s,out IntPtr sd);
 [DllImport("advapi32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern bool ConvertSecurityDescriptorToStringSecurityDescriptorW(IntPtr sd,uint rev,uint flags,out IntPtr t,out uint len);
 [DllImport("kernel32.dll")] static extern IntPtr LocalFree(IntPtr p);
 public static string Read(string path){IntPtr o,g,d,s,sd;uint e=GetNamedSecurityInfoW(path,1,16,out o,out g,out d,out s,out sd);if(e!=0)throw new System.ComponentModel.Win32Exception((int)e);IntPtr t=IntPtr.Zero;
 try{uint len;if(!ConvertSecurityDescriptorToStringSecurityDescriptorW(sd,1,16,out t,out len))throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());return Marshal.PtrToStringUni(t)??"";}finally{if(t!=IntPtr.Zero)LocalFree(t);LocalFree(sd);}}
}
'@}
$exeLabel=[RphHelperInstallerLabel]::Read($Installer)
$parentLabel=[RphHelperInstallerLabel]::Read([IO.Path]::GetDirectoryName($Installer))
if($exeLabel -match ';;;LW\)' -or $parentLabel -match ';;;LW\)'){throw 'LOW tool material is not the normal installer route; preserve it and use the verified standard data-copy preparation.'}
$administrator=([Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
$vswhere=Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\Installer\vswhere.exe'
. (Join-Path $PSScriptRoot 'helper-tools-component-plan.ps1')
$componentPlan=Get-RphHelperToolsComponentPlan -InstallPath $installPath -Components $components -InvokeVswhere {
 param([string[]]$query)
 if(-not (Test-Path -LiteralPath $vswhere)){return [pscustomobject]@{exitCode=0;stdout='[]'}}
 $output=@(& $vswhere @query);$nativeExit=$LASTEXITCODE
 [pscustomobject]@{exitCode=$nativeExit;stdout=$output}
}
$existing=@($componentPlan.existing)
$status=[ordered]@{format='rph-helper-tools-normal-channel@1';installer=$Installer;bytes=(Get-Item -LiteralPath $Installer).Length;signature='Valid Microsoft';
  fileLabel=$exeLabel;parentLabel=$parentLabel;administrator=$administrator;components=$components;originalVersion=$selection.officialVersion;
  installPath=$installPath;existing=$existing;componentPlan=$componentPlan;space=@(Get-PSDrive C,D | Select-Object Name,Free);executed=$false;actualCompile=$false;autoElevate=$false;aclModified=$false}
if(-not $Execute){[pscustomobject]$status;return}
if(-not $administrator){throw 'HELPER_ADMIN_REQUIRED: run this explicit action from the normal user-approved administrator PowerShell; no UAC or token workaround is attempted.'}
if($componentPlan.action -eq 'none'){$status['state']='existing-tools-require-original-compiler-and-sdk-readback';[pscustomobject]$status;return}
if(-not $LogRoot -or -not [IO.Path]::IsPathFullyQualified($LogRoot)){throw 'Explicit new absolute LogRoot is required for install.'}
$LogRoot=[IO.Path]::GetFullPath($LogRoot)
if(Test-Path -LiteralPath $LogRoot){throw 'Installer log root already exists; keep the original receipt.'}
[IO.Directory]::CreateDirectory($LogRoot)|Out-Null
$arguments=@($componentPlan.arguments)
$status | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath (Join-Path $LogRoot 'PREFLIGHT.json')
. (Join-Path $PSScriptRoot 'helper-install-lifecycle.ps1')
Invoke-RphHelperInstallLifecycle -Status $status -Installer $Installer -Arguments $arguments -StartInstaller {
 $process=Start-Process -FilePath $Installer -ArgumentList $arguments -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $LogRoot 'stdout.log') -RedirectStandardError (Join-Path $LogRoot 'stderr.log')
 $process
} -WriteDiagnostic {param($name,$value)$value | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath (Join-Path $LogRoot $name)}
