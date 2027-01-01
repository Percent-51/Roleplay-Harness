param(
  [Parameter(Mandatory=$true)][string]$Source,
  [Parameter(Mandatory=$true)][string]$Destination,
  [ValidatePattern('^[0-9a-f]{40}$')][string]$PortableRevision
)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
Add-Type -AssemblyName System.IO.Compression
if(Test-Path -LiteralPath $Destination){throw 'ZIP output already exists'}
$root=(Resolve-Path -LiteralPath $Source).Path.TrimEnd('\')
if ($PortableRevision) {
  # The release manifest is authoritative. Iterate the actual tree without following links;
  # never collect the build root, sibling data or development reports.
  function Assert-Plain([IO.FileSystemInfo]$item) {
    if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Linked entry: $($item.FullName)" }
  }
  function Get-PortableFiles([IO.DirectoryInfo]$folder) {
    foreach ($item in $folder.EnumerateFileSystemInfos()) {
      Assert-Plain $item
      if ($item -is [IO.DirectoryInfo]) { Get-PortableFiles $item } else { $item }
    }
  }
  $program=Get-Item -LiteralPath $root -Force
  Assert-Plain $program
  if ($program.Name -cne 'app') { throw 'Portable source must be app' }
  $ready=Get-Item -LiteralPath "$root.portable-ready.json" -Force
  Assert-Plain $ready
  $mark=[IO.File]::ReadAllText($ready.FullName) | ConvertFrom-Json
  $files=@(Get-PortableFiles $program)
  $releasePath=Join-Path $root 'release-02.json'
  $releaseBytes=[IO.File]::ReadAllBytes($releasePath)
  $manifest=[Text.Encoding]::UTF8.GetString($releaseBytes) | ConvertFrom-Json
  if ($mark.format -cne 'portable-electron-02@1' -or $mark.gate.ok -isnot [bool] -or !$mark.gate.ok -or
      $mark.gate.scope -cne 'release' -or $manifest.format -cne 'release-compliance-02/v1' -or
      $manifest.product.kind -cne 'portable-electron' -or $manifest.product.sourceRevision -cne $PortableRevision -or
      $manifest.product.version -cne $mark.productVersion -or $manifest.files.Count -ne $mark.files -or
      $files.Count -ne ($mark.files + 1)) { throw 'Portable release gate, source revision or count mismatch' }
  $expected=[Collections.Generic.Dictionary[string,object]]::new([StringComparer]::OrdinalIgnoreCase)
  foreach ($row in $manifest.files) { $expected.Add($row.path,$row) }
  foreach ($name in 'Start-02.cmd','electron.exe','resources/app/launch.cjs') {
    if (!$expected.ContainsKey($name)) { throw "Missing portable entry: $name" }
  }
  $entries=[ordered]@{}
  foreach ($file in $files) {
    $name=$file.FullName.Substring($root.Length+1).Replace('\','/')
    if ($name -cne 'release-02.json' -and ($expected[$name].path -cne $name -or $expected[$name].size -ne $file.Length)) {
      throw "Portable inventory mismatch: $name"
    }
    $entries.Add("app/$name",$file.FullName)
  }
  $target=[IO.Path]::GetFullPath($Destination)
  if ([IO.Path]::GetDirectoryName($target) -ne $program.Parent.FullName) { throw 'Place ZIP beside app' }
  $stage=$target+'.partial'
  $zip=[IO.Compression.ZipFile]::Open($stage,[IO.Compression.ZipArchiveMode]::Create)
  try {
    foreach ($entry in $entries.GetEnumerator()) {
      [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip,$entry.Value,$entry.Key,[IO.Compression.CompressionLevel]::Optimal) | Out-Null
    }
  } finally { $zip.Dispose() }
  $zip=[IO.Compression.ZipFile]::OpenRead($stage)
  $sha=[Security.Cryptography.SHA256]::Create()
  try {
    if ($zip.Entries.Count -ne $entries.Count) { throw 'Incomplete portable archive' }
    foreach ($entry in $zip.Entries) {
      $name=$entry.FullName.Substring(4)
      $stream=$entry.Open()
      try {
        if ($name -ceq 'release-02.json') {
          $copy=[IO.MemoryStream]::new()
          try {
            $stream.CopyTo($copy)
            if (![Linq.Enumerable]::SequenceEqual($releaseBytes,$copy.ToArray())) { throw 'Portable manifest changed' }
          } finally { $copy.Dispose() }
        } else {
          $row=$expected[$name]
          $digest=[BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-','').ToLowerInvariant()
          if ($row.path -cne $name -or $row.size -ne $entry.Length -or $row.sha256 -cne $digest -or !$expected.Remove($name)) {
            throw "Portable archive integrity mismatch: $name"
          }
        }
      } finally { $stream.Dispose() }
    }
    if ($expected.Count) { throw 'Missing portable inventory' }
  } finally { $sha.Dispose(); $zip.Dispose() }
  [IO.File]::Move($stage,$target)
  Write-Output "Portable archive verified: $target ($($files.Count) files)"
  return
}
$archive=[System.IO.Compression.ZipFile]::Open($Destination,[System.IO.Compression.ZipArchiveMode]::Create)
try {
  foreach($file in Get-ChildItem -LiteralPath $root -Recurse -File) {
    $name=$file.FullName.Substring($root.Length+1).Replace('\','/')
    [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive,$file.FullName,$name,[System.IO.Compression.CompressionLevel]::Optimal) | Out-Null
  }
} finally {$archive.Dispose()}
