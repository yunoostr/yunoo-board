!ifndef BUILD_UNINSTALLER
  Var yunooAppWasRunning
!endif

!macro customAppRunningMessages
  !ifndef BUILD_UNINSTALLER
    StrCpy $yunooAppWasRunning 1
  !endif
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
  # electron-updater passes --updated, and --force-run only from quitAndInstall: installing on quit
  # must not reopen the app the user just quit.
  ${If} ${Silent}
  ${AndIfNot} ${isForceRun}
  ${AndIfNot} ${isUpdated}
  ${AndIf} $yunooAppWasRunning == 1
    HideWindow
    ${StdUtils.ExecShellAsUser} $0 "$launchLink" "open" ""
  ${EndIf}
!macroend

!macro customUnInstall
  DeleteRegKey SHCTX "Software\Classes\yunoo"
!macroend
