import { PRODUCT } from './layout.mjs';

const changed = label => Object.assign(new Error(`原安装目录事务接头漂移：${label}`), { code: 'DESKTOP_INSTALLER_SOURCE_CHANGED' });
function replaceOnce(source, before, after, label) {
  if (source.split(before).length !== 2) throw changed(label);
  return source.replace(before, after);
}

/** 只改变本次NSIS staging源码，保原失败算法；缺省全文不变。 */
export function projectInstallationRetention(source, { retainPreviousInstallation = false } = {}) {
  if (typeof source !== 'string' || typeof retainPreviousInstallation !== 'boolean') throw new TypeError('原目录模板和显式布尔保留选项必需。');
  if (!retainPreviousInstallation) return { source, changes: [], enabled: false };
  const original = source, newline = source.includes('\r\n') ? '\r\n' : '\n';
  source = source.replaceAll('\r\n', '\n');
  source = replaceOnce(source, 'Var dshRecoveryStopped\n', `Var dshRecoveryStopped
Var rphPreviousVersion
Var rphIntentStage
Var rphIntentError
Var rphIntentExpectedBytes
Var rphIntentWrittenBytes
Var rphIntentCloseError
Var rphExportPath
Var rphExportTool
Var rphExportOutput
Var rphRegistrationStage
Var rphRegistrationError
Var rphRegistrationNsisError
Var rphRegistrationRestoreError
Var rphRegistrationRestoreOutput
`, 'retention version field');
  // Same-product registration, before any new extraction or stopping/uninstalling old product.
  source = replaceOnce(source, '  ClearErrors\n  CreateDirectory $dshNewDirectory', `  StrCpy $rphPreviousVersion ""
  Push $0
  Push $1
  ReadRegStr $0 HKCU "\${INSTALL_REGISTRY_KEY}" InstallLocation
  \${If} $0 != ""
    \${If} $0 != $dshFinalDirectory
      MessageBox MB_OK|MB_ICONEXCLAMATION "为保留上一版，请在原安装位置升级。旧安装未修改。" /SD IDOK
      SetErrorLevel 2
      Quit
    \${EndIf}
  \${EndIf}
  \${If} \${FileExists} "$dshFinalDirectory\\*.*"
    \${If} $0 != $dshFinalDirectory
      MessageBox MB_OK|MB_ICONEXCLAMATION "目标目录不是同一产品的已登记安装。旧目录未修改。" /SD IDOK
      SetErrorLevel 2
      Quit
    \${EndIf}
    ReadRegStr $1 HKCU "\${UNINSTALL_REGISTRY_KEY}" DisplayName
    ReadRegStr $rphPreviousVersion HKCU "\${UNINSTALL_REGISTRY_KEY}" DisplayVersion
    \${If} $1 != "${PRODUCT.name}"
    \${OrIf} $rphPreviousVersion == ""
      MessageBox MB_OK|MB_ICONEXCLAMATION "上一安装产品身份或版本未确认。旧目录未修改。" /SD IDOK
      SetErrorLevel 2
      Quit
    \${EndIf}
  \${EndIf}
  Pop $1
  Pop $0
  ClearErrors
  CreateDirectory $dshNewDirectory`, 'before staging identity gate');
  const seam = '  StrCpy $INSTDIR $dshFinalDirectory\n  SetOutPath $PLUGINSDIR\n!macroend';
  source = replaceOnce(source, seam, `  \${If} $rphPreviousVersion != ""
    Call rphExportPreviousRegistration
    \${IfNot} \${Errors}
      Call rphWritePreviousInstallationIntent
    \${EndIf}
    \${If} \${Errors}
      Call dshRollbackDirectories
      Call rphReportPreviousInstallationFailure
      SetErrorLevel 2
      Quit
    \${EndIf}
  \${EndIf}
${seam}`, 'intent after full extraction before promote');
  const finish = '    RMDir /r "\\\\?\\$dshOldDirectory"\n    StrCpy $dshOldMoved ""';
  source = replaceOnce(source, finish, '    ; Preserve only this complete previous program generation; retire transaction flag.\n    StrCpy $dshOldMoved ""', 'successful previous-directory retention');
  source += `
; Registration failure remains fatal before shortcuts can clear Errors or finish can retire flags.
Function rphAbortRegistrationTransaction
  Push $0
  Push $1
  Push $2
  StrCpy $rphRegistrationRestoreError 0
  StrCpy $rphRegistrationRestoreOutput ""
  ; Save immutable source paths before directory rollback removes the new program directory.
  \${If} $rphPreviousVersion != ""
    ClearErrors
    CopyFiles /SILENT "$dshFinalDirectory\\.rph-previous-installation.reg" "$PLUGINSDIR\\rph-restore-installation.reg"
    \${If} \${Errors}
      StrCpy $rphRegistrationRestoreError "installation-snapshot-copy"
    \${Else}
      ClearErrors
      CopyFiles /SILENT "$dshFinalDirectory\\.rph-previous-uninstall.reg" "$PLUGINSDIR\\rph-restore-uninstall.reg"
      \${If} \${Errors}
        StrCpy $rphRegistrationRestoreError "uninstall-snapshot-copy"
      \${EndIf}
    \${EndIf}
  \${EndIf}
  \${If} $rphRegistrationRestoreError == 0
    Call dshRollbackDirectories
  \${Else}
    ; The unique snapshot source is still in the new program. Preserve both generations;
    ; .onGUIEnd must not later destroy this only recovery input after our failed copy.
    StrCpy $dshRecoveryStopped "1"
  \${EndIf}
  \${If} $rphPreviousVersion != ""
    \${If} $rphRegistrationRestoreError == 0
      ; Clear both exact HKCU trees before importing complete original values/child keys.
      nsExec::ExecToStack '\"$rphExportTool\" delete \"HKCU\\\${INSTALL_REGISTRY_KEY}\" /f'
      Pop $0
      Pop $1
      StrCpy $rphRegistrationRestoreOutput "$rphRegistrationRestoreOutput$\\r$\\ninstallation delete: $0 $1"
      \${If} $0 != 0
        StrCpy $rphRegistrationRestoreError $0
      \${EndIf}
      nsExec::ExecToStack '\"$rphExportTool\" import \"$PLUGINSDIR\\rph-restore-installation.reg\"'
      Pop $0
      Pop $1
      StrCpy $rphRegistrationRestoreOutput "$rphRegistrationRestoreOutput$\\r$\\ninstallation import: $0 $1"
      \${If} $0 != 0
        StrCpy $rphRegistrationRestoreError $0
      \${EndIf}
      nsExec::ExecToStack '\"$rphExportTool\" delete \"HKCU\\\${UNINSTALL_REGISTRY_KEY}\" /f'
      Pop $0
      Pop $1
      StrCpy $rphRegistrationRestoreOutput "$rphRegistrationRestoreOutput$\\r$\\nuninstall delete: $0 $1"
      \${If} $0 != 0
        StrCpy $rphRegistrationRestoreError $0
      \${EndIf}
      nsExec::ExecToStack '\"$rphExportTool\" import \"$PLUGINSDIR\\rph-restore-uninstall.reg\"'
      Pop $0
      Pop $1
      StrCpy $rphRegistrationRestoreOutput "$rphRegistrationRestoreOutput$\\r$\\nuninstall import: $0 $1"
      \${If} $0 != 0
        StrCpy $rphRegistrationRestoreError $0
      \${EndIf}
    \${EndIf}
  \${Else}
    ; A failed first install has no previous keys. Remove only this new product's exact registration.
    StrCpy $rphExportTool "$WINDIR\\Sysnative\\reg.exe"
    nsExec::ExecToStack '\"$rphExportTool\" delete \"HKCU\\\${INSTALL_REGISTRY_KEY}\" /f'
    Pop $0
    Pop $1
    StrCpy $rphRegistrationRestoreOutput "first-install cleanup: $0 $1"
    nsExec::ExecToStack '\"$rphExportTool\" delete \"HKCU\\\${UNINSTALL_REGISTRY_KEY}\" /f'
    Pop $0
    Pop $1
    StrCpy $rphRegistrationRestoreOutput "$rphRegistrationRestoreOutput$\\r$\\nuninstall cleanup: $0 $1"
  \${EndIf}
  StrCpy $2 "Installation registration failed: $rphRegistrationStage; Windows error: $rphRegistrationError; NSIS error: $rphRegistrationNsisError; directory restore: $dshRestoreError; registration restore: $rphRegistrationRestoreError"
  DetailPrint $2
  DetailPrint $rphRegistrationRestoreOutput
  ClearErrors
  FileOpen $0 "$dshDirectoryLogDirectory\\registration-failure.log" a
  \${IfNot} \${Errors}
    FileWrite $0 "$2$\\r$\\n$rphRegistrationRestoreOutput$\\r$\\n"
    FileClose $0
  \${EndIf}
  MessageBox MB_OK|MB_ICONEXCLAMATION "安装注册失败，升级未完成。$\\r$\\n$2$\\r$\\n请保留恢复目录与安装日志。" /SD IDOK
  SetErrors
  SetErrorLevel 2
  Pop $2
  Pop $1
  Pop $0
  Quit
FunctionEnd

; Unicode INI is a retention intent, validated against actual old program manifest by the normal owner.
Function rphWritePreviousInstallationIntent
  Push $0
  Push $1
  Push $2
  Push $3
  Push $4
  Push $5
  StrCpy $rphIntentStage ""
  StrCpy $rphIntentError 0
  StrCpy $rphIntentCloseError 0
  StrCpy $rphIntentWrittenBytes 0
  StrCpy $4 "[RoleplayHarnessPreviousInstallation]$\\r$\\nappId=${PRODUCT.appId}$\\r$\\ncurrentVersion=\${VERSION}$\\r$\\npreviousVersion=$rphPreviousVersion$\\r$\\nfinalDirectory=$dshFinalDirectory$\\r$\\npreviousDirectory=$dshOldDirectory$\\r$\\n"
  StrLen $2 $4
  IntOp $2 $2 * 2
  StrCpy $rphIntentExpectedBytes $2
  System::Call 'kernel32::CreateFileW(w "$dshNewDirectory\\.rph-previous-installation.ini", i 0x40000000, i 0, p 0, i 1, i 0x80, p 0) p.r0 ?e'
  Pop $5
  \${If} $0 == -1
    StrCpy $rphIntentStage "CreateFileW"
    StrCpy $rphIntentError $5
  \${Else}
    StrCpy $3 0
    System::Call 'kernel32::WriteFile(p r0, w r4, i r2, *i .r3, p 0) i.r1 ?e'
    Pop $5
    StrCpy $rphIntentWrittenBytes $3
    \${If} $1 == 0
      StrCpy $rphIntentStage "WriteFile"
      StrCpy $rphIntentError $5
    \${Else}
      \${If} $3 != $2
        StrCpy $rphIntentStage "WriteFile-short"
        ; A successful short write has no Win32 failure code; preserve the actual counts.
        StrCpy $rphIntentError 0
      \${Else}
        System::Call 'kernel32::FlushFileBuffers(p r0) i.r1 ?e'
        Pop $5
        \${If} $1 == 0
          StrCpy $rphIntentStage "FlushFileBuffers"
          StrCpy $rphIntentError $5
        \${EndIf}
      \${EndIf}
    \${EndIf}
    ; Capture close separately: it must not replace an earlier write/flush failure.
    System::Call 'kernel32::CloseHandle(p r0) i.r1 ?e'
    Pop $5
    \${If} $1 == 0
      StrCpy $rphIntentCloseError $5
      \${If} $rphIntentStage == ""
        StrCpy $rphIntentStage "CloseHandle"
        StrCpy $rphIntentError $5
      \${EndIf}
    \${EndIf}
  \${EndIf}
  \${If} $rphIntentStage == ""
    ClearErrors
  \${Else}
    SetErrors
  \${EndIf}
  Pop $5
  Pop $4
  Pop $3
  Pop $2
  Pop $1
  Pop $0
FunctionEnd

; Original x64 installer registry view. A 32-bit NSIS process uses Sysnative to
; reach the actual System32 reg.exe instead of redirected SysWOW64/32-bit keys.
Function rphExportPreviousRegistration
  Push $0
  Push $1
  StrCpy $rphIntentError 0
  StrCpy $rphIntentCloseError 0
  StrCpy $rphIntentExpectedBytes 0
  StrCpy $rphIntentWrittenBytes 0
  StrCpy $rphExportOutput ""
  StrCpy $rphExportTool "$SYSDIR\\reg.exe"
  \${If} \${RunningX64}
    StrCpy $rphExportTool "$WINDIR\\Sysnative\\reg.exe"
  \${EndIf}
  StrCpy $rphExportPath "$dshNewDirectory\\.rph-previous-installation.reg"
  StrCpy $rphIntentStage "reg.exe export installation"
  \${If} \${FileExists} "$rphExportPath"
    StrCpy $rphIntentError 80
    SetErrors
  \${Else}
    nsExec::ExecToStack '\"$rphExportTool\" export \"HKCU\\\${INSTALL_REGISTRY_KEY}\" \"$rphExportPath\"'
    Pop $0
    Pop $rphExportOutput
    \${If} $0 != 0
      StrCpy $rphIntentError $0
      SetErrors
    \${Else}
      Call rphFlushRegistryExport
    \${EndIf}
  \${EndIf}
  \${IfNot} \${Errors}
    StrCpy $rphExportPath "$dshNewDirectory\\.rph-previous-uninstall.reg"
    StrCpy $rphIntentStage "reg.exe export uninstall"
    \${If} \${FileExists} "$rphExportPath"
      StrCpy $rphIntentError 80
      SetErrors
    \${Else}
      nsExec::ExecToStack '\"$rphExportTool\" export \"HKCU\\\${UNINSTALL_REGISTRY_KEY}\" \"$rphExportPath\"'
      Pop $0
      Pop $rphExportOutput
      \${If} $0 != 0
        StrCpy $rphIntentError $0
        SetErrors
      \${Else}
        Call rphFlushRegistryExport
      \${EndIf}
    \${EndIf}
  \${EndIf}
  Pop $1
  Pop $0
FunctionEnd

Function rphFlushRegistryExport
  Push $0
  Push $1
  Push $2
  StrCpy $2 0
  System::Call 'kernel32::CreateFileW(w "$rphExportPath", i 0x40000000, i 0, p 0, i 3, i 0x80, p 0) p.r0 ?e'
  Pop $1
  \${If} $0 == -1
    StrCpy $rphIntentStage "registry export CreateFileW"
    StrCpy $rphIntentError $1
    StrCpy $2 1
  \${Else}
    System::Call 'kernel32::FlushFileBuffers(p r0) i.r1 ?e'
    Pop $rphIntentError
    \${If} $1 == 0
      StrCpy $rphIntentStage "registry export FlushFileBuffers"
      StrCpy $2 1
    \${Else}
      StrCpy $rphIntentError 0
    \${EndIf}
    System::Call 'kernel32::CloseHandle(p r0) i.r1 ?e'
    Pop $rphIntentCloseError
    \${If} $1 == 0
      \${If} $2 == 0
        StrCpy $rphIntentStage "registry export CloseHandle"
        StrCpy $rphIntentError $rphIntentCloseError
        StrCpy $2 1
      \${EndIf}
    \${Else}
      StrCpy $rphIntentCloseError 0
    \${EndIf}
  \${EndIf}
  \${If} $2 == 0
    ClearErrors
  \${Else}
    SetErrors
  \${EndIf}
  Pop $2
  Pop $1
  Pop $0
FunctionEnd

; Rollback and diagnostic I/O may change last-error/NSIS Errors, never the captured first error.
Function rphReportPreviousInstallationFailure
  Push $0
  Push $1
  Push $2
  StrCpy $0 "Previous installation receipt failed: $rphIntentStage; API/tool error: $rphIntentError; bytes: $rphIntentWrittenBytes/$rphIntentExpectedBytes; close error: $rphIntentCloseError; restore error: $dshRestoreError"
  DetailPrint $0
  DetailPrint $rphExportOutput
  StrCpy $1 "$PLUGINSDIR\\directory-operations.log"
  \${If} $dshDirectoryLogDirectory != ""
    StrCpy $1 "$dshDirectoryLogDirectory\\directory-operations.log"
  \${EndIf}
  ClearErrors
  FileOpen $2 $1 a
  \${If} \${Errors}
    DetailPrint "Secondary diagnostic failure: open retention error log: $1"
  \${Else}
    FileSeek $2 0 END
    FileWrite $2 "$0$\\r$\\n"
    FileWrite $2 "$rphExportOutput$\\r$\\n"
    \${If} \${Errors}
      DetailPrint "Secondary diagnostic failure: append retention error log: $1"
    \${EndIf}
    ClearErrors
    FileClose $2
    \${If} \${Errors}
      DetailPrint "Secondary diagnostic failure: close retention error log: $1"
    \${EndIf}
  \${EndIf}
  MessageBox MB_OK|MB_ICONEXCLAMATION "安装未完成：上一版保留记录写入失败。$\\r$\\n$0$\\r$\\n旧安装按原目录事务恢复；请保留安装日志。" /SD IDOK
  SetErrors
  Pop $2
  Pop $1
  Pop $0
FunctionEnd
`;
  if (newline === '\r\n') source = source.replaceAll('\n', '\r\n');
  return { source, enabled: true, original, changes: ['same-product-same-location-stage-gate', 'durable-intent-before-promotion', 'success-retire-flags-preserve-old'],
    runtimeReceipt: '.rph-previous-installation.ini', dataRollbackIncluded: false };
}
