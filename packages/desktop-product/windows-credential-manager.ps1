# Windows owns the encrypted storage. Reflection.Emit keeps native bindings in memory;
# unlike Add-Type, it does not invoke a compiler or create temporary files.
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Text.Encoding]::UTF8
[Console]::OutputEncoding = New-Object Text.UTF8Encoding($false)
$nativeMemory = New-Object 'System.Collections.Generic.List[object]'
$credential = [IntPtr]::Zero
try {
  $inputValue = [Console]::In.ReadToEnd() | ConvertFrom-Json
  $assembly = [AppDomain]::CurrentDomain.DefineDynamicAssembly((New-Object Reflection.AssemblyName('RphCredentials')), [Reflection.Emit.AssemblyBuilderAccess]::Run)
  $module = $assembly.DefineDynamicModule('Native')
  $builder = $module.DefineType('NativeCredentials', [Reflection.TypeAttributes]::Public)
  $lastError = $builder.DefinePInvokeMethod('GetLastError', 'Kernel32.dll', 'GetLastError',
    ([Reflection.MethodAttributes]::Public -bor [Reflection.MethodAttributes]::Static -bor [Reflection.MethodAttributes]::PinvokeImpl),
    [Reflection.CallingConventions]::Standard, [int], [Type[]]@(), [Runtime.InteropServices.CallingConvention]::Winapi, [Runtime.InteropServices.CharSet]::Unicode)
  $lastError.SetImplementationFlags([Reflection.MethodImplAttributes]::PreserveSig)
  $methods = @(
    @('CredReadW', [bool], [Type[]]@([string], [uint32], [uint32], [IntPtr].MakeByRefType())),
    @('CredWriteW', [bool], [Type[]]@([IntPtr], [uint32])),
    @('CredDeleteW', [bool], [Type[]]@([string], [uint32], [uint32])),
    @('CredFree', [void], [Type[]]@([IntPtr]))
  )
  $attributeCtor = [Runtime.InteropServices.DllImportAttribute].GetConstructor([Type[]]@([string]))
  $attributeFields = [Reflection.FieldInfo[]]@([Runtime.InteropServices.DllImportAttribute].GetField('SetLastError'), [Runtime.InteropServices.DllImportAttribute].GetField('ExactSpelling'))
  foreach ($spec in $methods) {
    $method = $builder.DefinePInvokeMethod($spec[0], 'Advapi32.dll', $spec[0],
      ([Reflection.MethodAttributes]::Public -bor [Reflection.MethodAttributes]::Static -bor [Reflection.MethodAttributes]::PinvokeImpl),
      [Reflection.CallingConventions]::Standard, $spec[1], $spec[2], [Runtime.InteropServices.CallingConvention]::Winapi, [Runtime.InteropServices.CharSet]::Unicode)
    $method.SetCustomAttribute((New-Object Reflection.Emit.CustomAttributeBuilder($attributeCtor, [object[]]@('Advapi32.dll'), $attributeFields, [object[]]@($true, $true))))
    $method.SetImplementationFlags([Reflection.MethodImplAttributes]::PreserveSig)
    if ($spec[0] -ne 'CredFree') {
      # Capture native GetLastError in IL immediately after P/Invoke, before reflection
      # or the PowerShell binder can change the thread's last-error slot.
      $wrapper = $builder.DefineMethod(('Checked' + $spec[0]), ([Reflection.MethodAttributes]::Public -bor [Reflection.MethodAttributes]::Static), [int], $spec[2])
      $il = $wrapper.GetILGenerator()
      for ($i = 0; $i -lt $spec[2].Length; $i++) { $il.Emit([Reflection.Emit.OpCodes]::Ldarg, [int16]$i) }
      $il.Emit([Reflection.Emit.OpCodes]::Call, $method)
      $success = $il.DefineLabel()
      $il.Emit([Reflection.Emit.OpCodes]::Brtrue_S, $success)
      $il.Emit([Reflection.Emit.OpCodes]::Call, $lastError)
      $il.Emit([Reflection.Emit.OpCodes]::Ret)
      $il.MarkLabel($success); $il.Emit([Reflection.Emit.OpCodes]::Ldc_I4_0); $il.Emit([Reflection.Emit.OpCodes]::Ret)
    }
  }
  $native = $builder.CreateType()
  if ([IntPtr]::Size -eq 8) { $size = 80; $targetOffset = 8; $blobSizeOffset = 32; $blobOffset = 40; $persistOffset = 48 }
  else { $size = 52; $targetOffset = 8; $blobSizeOffset = 24; $blobOffset = 28; $persistOffset = 32 }
  $result = $null
  switch ($inputValue.operation) {
    'read' {
      $args = [object[]]@([string]$inputValue.target, [uint32]1, [uint32]0, [IntPtr]::Zero)
      $code = $native.GetMethod('CheckedCredReadW').Invoke($null, $args)
      if ($code -ne 0 -and $code -ne 1168) { throw (New-Object ComponentModel.Win32Exception($code)) }
      if ($code -eq 0) {
        $credential = $args[3]
        $length = [Runtime.InteropServices.Marshal]::ReadInt32($credential, $blobSizeOffset)
        $blob = [Runtime.InteropServices.Marshal]::ReadIntPtr($credential, $blobOffset)
        $result = [Runtime.InteropServices.Marshal]::PtrToStringUni($blob, $length / 2)
      }
    }
    'write' {
      $record = [Runtime.InteropServices.Marshal]::AllocHGlobal($size); $nativeMemory.Add([object[]]@($record, $size))
      for ($i = 0; $i -lt $size; $i++) { [Runtime.InteropServices.Marshal]::WriteByte($record, $i, 0) }
      $target = [Runtime.InteropServices.Marshal]::StringToHGlobalUni([string]$inputValue.target); $nativeMemory.Add([object[]]@($target, ($inputValue.target.Length + 1) * 2))
      $blob = [Runtime.InteropServices.Marshal]::StringToHGlobalUni([string]$inputValue.value); $nativeMemory.Add([object[]]@($blob, ($inputValue.value.Length + 1) * 2))
      [Runtime.InteropServices.Marshal]::WriteInt32($record, 4, 1)
      [Runtime.InteropServices.Marshal]::WriteIntPtr($record, $targetOffset, $target)
      [Runtime.InteropServices.Marshal]::WriteInt32($record, $blobSizeOffset, $inputValue.value.Length * 2)
      [Runtime.InteropServices.Marshal]::WriteIntPtr($record, $blobOffset, $blob)
      [Runtime.InteropServices.Marshal]::WriteInt32($record, $persistOffset, 2)
      $code = $native.GetMethod('CheckedCredWriteW').Invoke($null, [object[]]@($record, [uint32]0))
      if ($code -ne 0) { throw (New-Object ComponentModel.Win32Exception($code)) }
    }
    'delete' {
      $code = $native.GetMethod('CheckedCredDeleteW').Invoke($null, [object[]]@([string]$inputValue.target, [uint32]1, [uint32]0))
      if ($code -ne 0 -and $code -ne 1168) { throw (New-Object ComponentModel.Win32Exception($code)) }
    }
    default { throw 'Unsupported credential operation' }
  }
  [Console]::Out.Write((@{ ok = $true; value = $result } | ConvertTo-Json -Compress))
} catch {
  # Never serialize an exception, stdin, command output or a credential value.
  $code = 0
  if ($_.Exception -is [ComponentModel.Win32Exception]) { $code = $_.Exception.NativeErrorCode }
  [Console]::Out.Write((@{ ok = $false; win32Code = $code } | ConvertTo-Json -Compress))
  exit 1
} finally {
  if ($credential -ne [IntPtr]::Zero) { $native.GetMethod('CredFree').Invoke($null, [object[]]@($credential)) }
  foreach ($allocation in $nativeMemory) {
    for ($i = 0; $i -lt $allocation[1]; $i++) { [Runtime.InteropServices.Marshal]::WriteByte($allocation[0], $i, 0) }
    [Runtime.InteropServices.Marshal]::FreeHGlobal($allocation[0])
  }
}
