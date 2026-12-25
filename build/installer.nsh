# Read by electron-builder, in the installer and in the uninstaller.

# Finds the Borduro of this folder, as $p, then runs _DO. The exit code comes back in _RESULT: 42 when _DO says so.
!macro withBorduro _DO _RESULT
  nsExec::Exec `"$PowerShellPath" -NoProfile -NonInteractive -C "$$p = @(Get-CimInstance Win32_Process | ? { $$_.Name -eq '${APP_EXECUTABLE_FILENAME}' -and $$_.ExecutablePath -and $$_.ExecutablePath.StartsWith($$env:BORDURO_DIR, 'OrdinalIgnoreCase') } | % { Get-Process -Id $$_.ProcessId -ErrorAction SilentlyContinue }); ${_DO}"`
  Pop ${_RESULT}
!macroend

# Closes Borduro before an update or an uninstall. electron-builder's own version ends it by force, and does not see it
# in a folder with an apostrophe (C:\Users\O'Brien): that folder is part of its command, here it is in a variable.
!macro customCheckAppRunning
  System::Call 'kernel32::SetEnvironmentVariable(t "BORDURO_DIR", t "$INSTDIR\")'
  !insertmacro withBorduro "if ($$p) { exit 42 }" $R0
  ${if} $R0 == 42
    MessageBox MB_OKCANCEL|MB_ICONEXCLAMATION "$(appRunning)" /SD IDOK IDOK closeBorduro
    Quit
    closeBorduro:
    # As a click on its close button: it saves what it is writing. By force only if it is still there after 10 s.
    !insertmacro withBorduro "$$p | % { [void]$$_.CloseMainWindow() }; $$p | Wait-Process -Timeout 10 -ErrorAction SilentlyContinue; $$p | Stop-Process -Force -ErrorAction SilentlyContinue; $$p | Wait-Process -Timeout 5 -ErrorAction SilentlyContinue; if ($$p | ? { !$$_.HasExited }) { exit 42 }" $R0
    ${if} $R0 == 42
      MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(appCannotBeClosed)" /SD IDCANCEL IDRETRY closeBorduro
      Quit
    ${endif}
  ${endif}
!macroend

# electron-builder keeps a copy of the installer (140 MB) for automatic updates, and leaves it there after an uninstall.
# Borduro has no automatic update.
!macro customInstall
  Delete "$LOCALAPPDATA\${APP_INSTALLER_STORE_FILE}"
  ${StdUtils.GetParentPath} $R0 "$LOCALAPPDATA\${APP_INSTALLER_STORE_FILE}"
  RMDir $R0
!macroend
