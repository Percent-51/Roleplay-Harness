# 维护型 DATA-only 安装核心。Dot-source 不检查用户目录、不创建文件、不加载原生代码。
function Initialize-RphDirectoryNative {
  if ('RphStandardDirectoryNative' -as [type]) { return }
  Add-Type -TypeDefinition @"
using System;
using System.IO;
using System.Runtime.InteropServices;
public static class RphStandardDirectoryNative {
 [DllImport("advapi32.dll",CharSet=CharSet.Unicode)] static extern uint GetNamedSecurityInfoW(string name,int type,uint flags,out IntPtr owner,out IntPtr group,out IntPtr dacl,out IntPtr sacl,out IntPtr descriptor);
 [DllImport("advapi32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern bool ConvertSecurityDescriptorToStringSecurityDescriptorW(IntPtr descriptor,uint revision,uint flags,out IntPtr text,out uint length);
 [DllImport("kernel32.dll")] static extern IntPtr LocalFree(IntPtr memory);
 [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern bool CreateDirectoryW(string name,IntPtr security);
 public static void CreateNewDirectory(string path) { if(!CreateDirectoryW(path,IntPtr.Zero)) throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error()); }
 public static string ReadLabel(string path) {
  IntPtr o,g,d,s,sd;uint error=GetNamedSecurityInfoW(path,1,16,out o,out g,out d,out s,out sd);
  if(error!=0) throw new System.ComponentModel.Win32Exception((int)error);IntPtr text=IntPtr.Zero;
  try {uint length;if(!ConvertSecurityDescriptorToStringSecurityDescriptorW(sd,1,16,out text,out length)) throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());return Marshal.PtrToStringUni(text)??"";}
  finally {if(text!=IntPtr.Zero)LocalFree(text);LocalFree(sd);}
 }
 public static bool EqualData(string first,string second) {
  using(var a=new FileStream(first,FileMode.Open,FileAccess.Read,FileShare.Read))
  using(var b=new FileStream(second,FileMode.Open,FileAccess.Read,FileShare.Read)) {
   if(a.Length!=b.Length)return false;var x=new byte[1048576];var y=new byte[1048576];int count;
   while((count=a.Read(x,0,x.Length))>0) {int got=0;while(got<count){int n=b.Read(y,got,count-got);if(n==0)return false;got+=n;}for(int i=0;i<count;i++)if(x[i]!=y[i])return false;}return true;
  }
 }
}
"@
}
function Get-RphAbsoluteInstallPath([string]$Path) {
  if ([string]::IsNullOrWhiteSpace($Path) -or -not [IO.Path]::IsPathFullyQualified($Path) -or $Path.StartsWith('\\') -or $Path.StartsWith('\\?\')) { throw 'Install paths must be explicit ordinary local absolute paths.' }
  $full=[IO.Path]::GetFullPath($Path).TrimEnd([IO.Path]::DirectorySeparatorChar)
  $tail=$full.Substring([IO.Path]::GetPathRoot($full).Length)
  foreach($part in $tail.Split([IO.Path]::DirectorySeparatorChar)) { Assert-RphInstallSegment $part }
  return $full
}
function Assert-RphInstallSegment([string]$Value) {
  if ([string]::IsNullOrWhiteSpace($Value) -or $Value -in @('.','..') -or $Value -match '[<>:"/\\|?*\x00-\x1f]' -or $Value -match '[. ]$' -or $Value -match '^(?i:CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)') { throw 'Unsafe Windows path segment refused.' }
}
function Assert-RphInstallRevision([string]$Revision) {
  Assert-RphInstallSegment $Revision
  if ($Revision.Length -gt 120 -or $Revision -cnotmatch '^[A-Za-z0-9][A-Za-z0-9._-]*$') { throw 'Revision must be an explicit safe single candidate name.' }
}
function Test-RphInstallContains([string]$Root,[string]$Path) {
  return $Path.Equals($Root,[StringComparison]::OrdinalIgnoreCase) -or $Path.StartsWith($Root+[IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase)
}
function Assert-RphInstallNoOverlap([string]$First,[string]$Second) {
  if ((Test-RphInstallContains $First $Second) -or (Test-RphInstallContains $Second $First)) { throw "Installation path overlap refused: $First / $Second" }
}
function Assert-RphInstallAncestors([string]$Path,[switch]$MustExist,[switch]$Directory) {
  $cursor=$Path
  while ($cursor) {
    # GetAttributes, rather than Test-Path, also sees broken reparse entries.
    $exists=$true
    try { $attributes=[IO.File]::GetAttributes($cursor) }
    catch [IO.FileNotFoundException] { $exists=$false }
    catch [IO.DirectoryNotFoundException] { $exists=$false }
    if ($exists) {
      if (($attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) { throw "Reparse installation path refused: $cursor" }
      if ($cursor -eq $Path -and $Directory -and ($attributes -band [IO.FileAttributes]::Directory) -eq 0) { throw "Expected ordinary directory: $Path" }
      if ($cursor -ne $Path -and ($attributes -band [IO.FileAttributes]::Directory) -eq 0) { throw "Installation ancestor is not a directory: $cursor" }
    } elseif ($cursor -eq $Path -and $MustExist) { throw "Required installation path missing: $Path" }
    $cursor=[IO.Path]::GetDirectoryName($cursor)
  }
}
function Assert-RphInstallAbsent([string]$Path) {
  Assert-RphInstallAncestors $Path
  try { [void][IO.File]::GetAttributes($Path) }
  catch [IO.FileNotFoundException] { return }
  catch [IO.DirectoryNotFoundException] { return }
  throw "Installation output already exists; preserve it and choose a new revision/record: $Path"
}
function Read-RphInstallLabel([string]$Path,[scriptblock]$LabelReader) {
  if ($LabelReader) { return (& $LabelReader $Path) }
  Initialize-RphDirectoryNative
  return [RphStandardDirectoryNative]::ReadLabel($Path)
}
function Assert-RphInstallMedium([string]$Path,[scriptblock]$LabelReader) {
  Assert-RphInstallAncestors $Path -MustExist
  $label=Read-RphInstallLabel $Path $LabelReader
  if ($label -isnot [string]) { throw 'Mandatory label reader must return an explicit string.' }
  if ($label -ne '' -and $label -ne 'S:' -and $label -cnotmatch '^S:(?:AI|AR|P)*\(ML;[^)]*;;;ME\)$') { throw "Installation parent/executable must be default/medium; actual label: $label" }
  return $label
}
function Get-RphOrdinaryInstallInventory([string]$Root) {
  Assert-RphInstallAncestors $Root -MustExist -Directory
  $files=[Collections.Generic.List[object]]::new(); $directories=[Collections.Generic.List[string]]::new()
  $paths=[Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
  $pending=[Collections.Generic.Stack[string]]::new(); $pending.Push($Root); [long]$total=0
  while ($pending.Count) {
    $directory=$pending.Pop(); Assert-RphInstallAncestors $directory -MustExist -Directory
    foreach ($entry in [IO.Directory]::EnumerateFileSystemEntries($directory)) {
      $attributes=[IO.File]::GetAttributes($entry)
      if (($attributes -band ([IO.FileAttributes]::ReparsePoint -bor [IO.FileAttributes]::Device)) -ne 0) { throw "Nonordinary distribution entry refused: $entry" }
      $relative=[IO.Path]::GetRelativePath($Root,$entry)
      if ($relative -eq '..' -or $relative.StartsWith('..\') -or [IO.Path]::IsPathRooted($relative)) { throw 'Distribution inventory escaped root.' }
      foreach ($part in $relative.Split([IO.Path]::DirectorySeparatorChar)) { Assert-RphInstallSegment $part }
      $relative=$relative.Replace('\','/')
      if (-not $paths.Add($relative)) { throw "Duplicate distribution path: $relative" }
      if (($attributes -band [IO.FileAttributes]::Directory) -ne 0) { $directories.Add($relative); $pending.Push($entry) }
      else { $length=([IO.FileInfo]$entry).Length; $total+=$length; $files.Add([pscustomobject]@{path=$relative;bytes=$length}) }
    }
  }
  return [pscustomobject]@{files=@($files.ToArray() | Sort-Object path -CaseSensitive);directories=@($directories.ToArray() | Sort-Object -CaseSensitive);totalBytes=$total}
}
function Assert-RphInstallInventoryEqual($Expected,$Actual) {
  if ($Expected.files.Count -ne $Actual.files.Count -or $Expected.totalBytes -ne $Actual.totalBytes -or $Expected.directories.Count -ne $Actual.directories.Count) { throw 'Distribution inventory count/bytes/directories changed.' }
  for($i=0;$i -lt $Expected.files.Count;$i++) { if ($Expected.files[$i].path -cne $Actual.files[$i].path -or $Expected.files[$i].bytes -ne $Actual.files[$i].bytes) { throw 'Distribution inventory path/size changed.' } }
  for($i=0;$i -lt $Expected.directories.Count;$i++) { if ($Expected.directories[$i] -cne $Actual.directories[$i]) { throw 'Distribution directory inventory changed.' } }
}
function Get-RphStandardDirectoryInstallPlan {
  [CmdletBinding()]
  param([Parameter(Mandatory)][string]$SourceReceipt,[Parameter(Mandatory)][string]$Revision,[Parameter(Mandatory)][string]$RecordRoot,[Parameter(Mandatory)][string]$ProgramsRoot,[scriptblock]$LabelReader)
  Assert-RphInstallRevision $Revision
  $receipt=Get-RphAbsoluteInstallPath $SourceReceipt; $programs=Get-RphAbsoluteInstallPath $ProgramsRoot; $records=Get-RphAbsoluteInstallPath $RecordRoot
  if ([IO.Path]::GetFileName($receipt) -ine 'UNPACKED.json') { throw 'SourceReceipt must name the actual UNPACKED.json.' }
  Assert-RphInstallAncestors $receipt -MustExist
  if (([IO.File]::GetAttributes($receipt) -band [IO.FileAttributes]::Directory) -ne 0) { throw 'UNPACKED receipt must be a regular file.' }
  $raw=[IO.File]::ReadAllText($receipt); $input=$raw | ConvertFrom-Json -ErrorAction Stop
  if ($input.format -cne 'roleplay-harness-unpacked-build@1' -or $input.product.name -cne 'Roleplay Harness' -or $input.product.version -cne '0.1.0' -or $input.target -cne 'dir' -or $input.runtime.electron -cne '44.7.0') { throw 'Not the fixed Roleplay Harness 0.1 unpacked candidate.' }
  $source=Get-RphAbsoluteInstallPath $input.appOutDir; $packageRoot=[IO.Path]::GetDirectoryName($receipt)
  $executable=Get-RphAbsoluteInstallPath $input.executable; $resources=Get-RphAbsoluteInstallPath $input.resourcesRoot
  if ($executable -cne (Join-Path $source 'Roleplay Harness.exe') -or $resources -cne (Join-Path $source 'resources') -or -not (Test-RphInstallContains $packageRoot $source) -or $source -eq $packageRoot) { throw 'UNPACKED executable/resources/appOutDir coordinates disagree.' }
  $candidate=Join-Path $programs 'Roleplay Harness 0.1 Candidate'; $target=Join-Path $candidate $Revision
  Assert-RphInstallAncestors $programs -MustExist -Directory; Assert-RphInstallAncestors $source -MustExist -Directory
  Assert-RphInstallAbsent $target; Assert-RphInstallAbsent $records
  Assert-RphInstallAncestors ([IO.Path]::GetDirectoryName($records)) -MustExist -Directory
  Assert-RphInstallNoOverlap $packageRoot $programs; Assert-RphInstallNoOverlap $records $packageRoot; Assert-RphInstallNoOverlap $records $programs
  $localData=[IO.Path]::GetDirectoryName($programs)
  foreach($protected in @((Join-Path $localData 'RoleplayHarness/data'),(Join-Path $localData 'RoleplayHarness/shell'))) { Assert-RphInstallNoOverlap $records $protected; Assert-RphInstallNoOverlap $packageRoot $protected }
  $parentLabel=Assert-RphInstallMedium $programs $LabelReader
  if ([IO.Directory]::Exists($candidate)) { [void](Assert-RphInstallMedium $candidate $LabelReader) }
  $inventory=Get-RphOrdinaryInstallInventory $source
  $keys=@('Roleplay Harness.exe','resources/app.asar','v8_context_snapshot.bin','icudtl.dat','LICENSE.electron.txt','LICENSES.chromium.html')
  foreach($key in $keys) { if (-not @($inventory.files | Where-Object path -CEQ $key).Count) { throw "Missing required distribution file: $key" } }
  $sourceLabel=Read-RphInstallLabel $executable $LabelReader
  if ($sourceLabel -isnot [string]) { throw 'Source label reader must return an explicit string.' }
  return [pscustomobject]@{format='rph-standard-directory-install-plan@1';sourceReceipt=$receipt;sourceReceiptText=$raw;source=$source;packageRoot=$packageRoot;programsRoot=$programs;candidateRoot=$candidate;target=$target;revision=$Revision;recordRoot=$records;receiptPath=(Join-Path $records 'INSTALL-RESULT.json');inventory=$inventory;requiredKeys=$keys;parentLabel=$parentLabel;sourceExecutableLabel=$sourceLabel;executed=$false;completed=$false}
}
function Copy-RphOrdinaryInstallData {
  param([string]$From,[string]$To,[long]$ExpectedBytes,[System.Collections.IDictionary]$Progress)
  $reader=$null; $writer=$null; $failure=$null
  try {
    Assert-RphInstallAncestors $From -MustExist; Assert-RphInstallAncestors $To
    $reader=[IO.FileStream]::new($From,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read)
    if ($reader.Length -ne $ExpectedBytes) { throw 'Source length changed before copy.' }
    $writer=[IO.FileStream]::new($To,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
    $buffer=[byte[]]::new(1048576); $Progress.partialBytes=0
    while (($count=$reader.Read($buffer,0,$buffer.Length)) -gt 0) { $writer.Write($buffer,0,$count); $Progress.partialBytes+=$count }
    $writer.Flush($true)
    if ($writer.Length -ne $ExpectedBytes) { throw 'Copied file length differs.' }
  } catch { $failure=$_ }
  finally {
    foreach($stream in @($writer,$reader)) { if ($null -ne $stream) { try {$stream.Dispose()} catch { if ($null -eq $failure) {$failure=$_} else {$Progress.secondaryErrors.Add($_)} } } }
  }
  if ($null -ne $failure) { throw $failure }
}
function Write-RphInstallRecord {
  param([string]$Path,$Record,[scriptblock]$FlushRecord,[System.Collections.IDictionary]$Publication)
  $pending=$Path+'.pending'; $stream=$null; $failure=$null
  if ($Publication) {$Publication.pendingPath=$pending; $Publication.published=$false}
  try {
    Assert-RphInstallAbsent $Path; Assert-RphInstallAbsent $pending
    $stream=[IO.FileStream]::new($pending,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
    $bytes=[Text.UTF8Encoding]::new($false).GetBytes(($Record | ConvertTo-Json -Depth 12)+[Environment]::NewLine)
    $stream.Write($bytes,0,$bytes.Length)
    if ($FlushRecord) {& $FlushRecord $stream} else {$stream.Flush($true)}
  } catch {$failure=$_}
  finally {
    if ($stream) {try {$stream.Dispose()} catch {if ($null -eq $failure) {$failure=$_} elseif ($Publication) {$Publication.secondaryErrors.Add($_)}}}
  }
  if ($null -ne $failure) {throw $failure}
  # The complete pending body is not an authoritative receipt until close and no-overwrite publication succeed.
  Assert-RphInstallAncestors $pending -MustExist; Assert-RphInstallAbsent $Path
  [IO.File]::Move($pending,$Path,$false)
  if ($Publication) {$Publication.published=$true}
}
function Get-RphInstallErrorSummary($ErrorRecord) {
  return [pscustomobject]@{type=$ErrorRecord.Exception.GetType().FullName;message=$ErrorRecord.Exception.Message;hresult=$ErrorRecord.Exception.HResult}
}
function Invoke-RphStandardDirectoryInstall {
  [CmdletBinding()]
  param([Parameter(Mandatory)][string]$SourceReceipt,[Parameter(Mandatory)][string]$Revision,[Parameter(Mandatory)][string]$RecordRoot,[Parameter(Mandatory)][string]$ProgramsRoot,[scriptblock]$LabelReader,[scriptblock]$CopyFile,[scriptblock]$WriteRecord,[scriptblock]$FlushRecord,[ref]$FailureEvidence)
  if ($FailureEvidence) {$FailureEvidence.Value=$null}
  $plan=Get-RphStandardDirectoryInstallPlan -SourceReceipt $SourceReceipt -Revision $Revision -RecordRoot $RecordRoot -ProgramsRoot $ProgramsRoot -LabelReader $LabelReader
  $secondary=[Collections.Generic.List[object]]::new()
  $record=[ordered]@{format='rph-standard-directory-install@1';at=[DateTimeOffset]::Now.ToString('o');source=$plan.source;sourceReceipt=$plan.sourceReceipt;target=$plan.target;revision=$plan.revision;parentLabel=$plan.parentLabel;sourceExecutableLabel=$plan.sourceExecutableLabel;files=$plan.inventory.files;directories=$plan.inventory.directories;fileCount=$plan.inventory.files.Count;totalBytes=$plan.inventory.totalBytes;executed=$false;completed=$false;copyVerified=$false;dataComplete=$false;receiptPublished=$false;copiedFiles=0;copiedBytes=[long]0;partialFile=$null;partialBytes=[long]0;securityCopied=$false;aclChanged=$false;sourceChanged=$false;launched=$false;shortcutCreated=$false;registryChanged=$false;userDataChanged=$false;error=$null}
  $progress=@{partialBytes=[long]0;secondaryErrors=$secondary}; $recordCreated=$false
  $publication=@{pendingPath=($plan.receiptPath+'.pending');published=$false;secondaryErrors=$secondary}
  try {
    # Fresh preflight is the sole authority; callers cannot supply a mutated plan to execute.
    Assert-RphInstallAbsent $plan.target; Assert-RphInstallAbsent $plan.recordRoot
    Assert-RphInstallAncestors $plan.source -MustExist -Directory
    if ([IO.File]::ReadAllText($plan.sourceReceipt) -cne $plan.sourceReceiptText) {throw 'UNPACKED receipt changed after preflight.'}
    Initialize-RphDirectoryNative
    [RphStandardDirectoryNative]::CreateNewDirectory($plan.recordRoot); $recordCreated=$true
    if (-not [IO.Directory]::Exists($plan.candidateRoot)) { [IO.Directory]::CreateDirectory($plan.candidateRoot) | Out-Null }
    [void](Assert-RphInstallMedium $plan.candidateRoot $LabelReader)
    [RphStandardDirectoryNative]::CreateNewDirectory($plan.target); $record.executed=$true
    [void](Assert-RphInstallMedium $plan.target $LabelReader)
    foreach($directory in $plan.inventory.directories) { $path=Join-Path $plan.target $directory; Assert-RphInstallAncestors $path; [IO.Directory]::CreateDirectory($path) | Out-Null }
    foreach($file in $plan.inventory.files) {
      $record.partialFile=$file.path; $progress.partialBytes=0
      $from=Join-Path $plan.source $file.path; $to=Join-Path $plan.target $file.path
      if ($CopyFile) {& $CopyFile $from $to $file.bytes $progress} else {Copy-RphOrdinaryInstallData $from $to $file.bytes $progress}
      $record.copiedFiles++; $record.copiedBytes+=$file.bytes; $record.partialFile=$null; $record.partialBytes=0; $progress.partialBytes=0
    }
    if ([IO.File]::ReadAllText($plan.sourceReceipt) -cne $plan.sourceReceiptText) {throw 'UNPACKED receipt changed during copy.'}
    Assert-RphInstallInventoryEqual $plan.inventory (Get-RphOrdinaryInstallInventory $plan.source)
    Assert-RphInstallInventoryEqual $plan.inventory (Get-RphOrdinaryInstallInventory $plan.target)
    foreach($key in $plan.requiredKeys) { if (-not [RphStandardDirectoryNative]::EqualData((Join-Path $plan.source $key),(Join-Path $plan.target $key))) {throw "Key distribution bytes differ: $key"} }
    $record.targetExecutableLabel=Assert-RphInstallMedium (Join-Path $plan.target 'Roleplay Harness.exe') $LabelReader
    $record.verifiedKeys=$plan.requiredKeys; $record.copyVerified=$true; $record.dataComplete=$true
  } catch {
    $original=$_; $record.error=Get-RphInstallErrorSummary $original; $record.partialBytes=$progress.partialBytes
    if ($recordCreated) {
      try {
        $diagnosticRecord=[ordered]@{}; foreach($key in $record.Keys){$diagnosticRecord[$key]=$record[$key]}; $diagnosticRecord.receiptPublished=$true
        if($WriteRecord){& $WriteRecord $plan.receiptPath $diagnosticRecord}else{Write-RphInstallRecord $plan.receiptPath $diagnosticRecord -FlushRecord $FlushRecord -Publication $publication}
        $record.receiptPublished=$true
      } catch {$secondary.Add($_)}
    }
    if ($FailureEvidence) { $FailureEvidence.Value=[pscustomobject]@{original=$original;diagnosticErrors=$secondary.ToArray();record=$record;receiptPath=$plan.receiptPath;pendingReceiptPath=$publication.pendingPath;partialPreserved=$record.executed;retryAllowed=$false} }
    throw
  }
  try {
    $successRecord=[ordered]@{}; foreach($key in $record.Keys){$successRecord[$key]=$record[$key]}; $successRecord.completed=$true; $successRecord.receiptPublished=$true
    if($WriteRecord){& $WriteRecord $plan.receiptPath $successRecord}else{Write-RphInstallRecord $plan.receiptPath $successRecord -FlushRecord $FlushRecord -Publication $publication}
    $record.receiptPublished=$true; $record.completed=$true
  } catch {
    if($FailureEvidence){$FailureEvidence.Value=[pscustomobject]@{original=$_;diagnosticErrors=$secondary.ToArray();record=$record;receiptPath=$plan.receiptPath;pendingReceiptPath=$publication.pendingPath;partialPreserved=$true;retryAllowed=$false}}
    throw
  }
  return [pscustomobject]@{completed=$true;copyVerified=$true;dataComplete=$true;receiptPublished=$true;target=$plan.target;executable=(Join-Path $plan.target 'Roleplay Harness.exe');receipt=$plan.receiptPath;copiedFiles=$record.copiedFiles;copiedBytes=$record.copiedBytes;targetExecutableLabel=$record.targetExecutableLabel;launched=$false;userDataChanged=$false}
}