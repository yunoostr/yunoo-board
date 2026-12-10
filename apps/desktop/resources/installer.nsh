!include "StrFunc.nsh"
!ifdef BUILD_UNINSTALLER
  ${UnStrRep}
  !define YunooStrRep '${UnStrRep}'
!else
  ${StrRep}
  !define YunooStrRep '${StrRep}'
  Var yunooAppWasRunning
!endif

!macro customAppRunningMessages
  !ifndef BUILD_UNINSTALLER
    StrCpy $yunooAppWasRunning 1
  !endif
  Push $0
  Push $1
  ${If} $IsPowerShellAvailable == 0
    System::Call 'kernel32::SetEnvironmentVariable(t "YUNOO_INSTALL_DIR", t "$INSTDIR")'
    nsExec::ExecToStack /TIMEOUT=${POWERSHELL_TIMEOUT_MS} `"$PowerShellPath" -NoProfile -NonInteractive -C "Get-CimInstance -ClassName Win32_Process | Where-Object { $$_.ExecutablePath -and [IO.Path]::GetDirectoryName($$_.ExecutablePath) -eq $$env:YUNOO_INSTALL_DIR } | ForEach-Object { [IO.Path]::GetFileNameWithoutExtension($$_.ExecutablePath) } | Where-Object { $$_ -in 'yunoo (Alpha)', 'yunoo (Beta)', 'yunoo (Nightly)' } | Select-Object -First 1 | ForEach-Object { [Console]::Write($$_) }"`
    Pop $0
    Pop $1
    System::Call 'kernel32::SetEnvironmentVariable(t "YUNOO_INSTALL_DIR", p 0)'
    ${If} $0 == 0
      ${If} $1 == "yunoo (Alpha)"
      ${OrIf} $1 == "yunoo (Beta)"
      ${OrIf} $1 == "yunoo (Nightly)"
        ${YunooStrRep} $appRunningMessage $appRunningMessage "${PRODUCT_NAME}" $1
        ${YunooStrRep} $appClosingMessage $appClosingMessage "${PRODUCT_NAME}" $1
        ${YunooStrRep} $appCannotBeClosedMessage $appCannotBeClosedMessage "${PRODUCT_NAME}" $1
      ${EndIf}
    ${EndIf}
  ${EndIf}
  Pop $1
  Pop $0
!macroend

!macro customInstall
  !ifndef DO_NOT_CREATE_START_MENU_SHORTCUT
    ${IfNot} ${FileExists} "$newStartMenuLink"
      !insertmacro createMenuDirectory
      CreateShortCut "$newStartMenuLink" "$appExe" "" "$appExe" 0 "" "" "${APP_DESCRIPTION}"
      ClearErrors
      WinShell::SetLnkAUMI "$newStartMenuLink" "${APP_ID}"
    ${EndIf}
  !endif

  WriteRegStr SHCTX "Software\Classes\yunoo" "" "URL:yunoo"
  WriteRegStr SHCTX "Software\Classes\yunoo" "URL Protocol" ""
  WriteRegStr SHCTX "Software\Classes\yunoo\DefaultIcon" "" "$appExe,0"
  WriteRegStr SHCTX "Software\Classes\yunoo\shell\open\command" "" '"$appExe" "%1"'

  # The template relaunches after a silent install only with --force-run, which WinGet does not pass.
  ${If} ${Silent}
  ${AndIfNot} ${isForceRun}
  ${AndIf} $yunooAppWasRunning == 1
    HideWindow
    ${StdUtils.ExecShellAsUser} $0 "$launchLink" "open" ""
  ${EndIf}
!macroend

!macro customUnInstall
  DeleteRegKey SHCTX "Software\Classes\yunoo"
!macroend
