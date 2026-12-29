; Saved servers, past scans and the journal live in a folder of their own, which xray.exe uses as well.
; They only go when the person ticks "delete the application data" (or passes /DELETEAPPDATA).
!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $DeleteAppDataCheckboxState = 1
  ${AndIf} $UpdateMode <> 1
    SetShellVarContext current
    RMDir /r "$APPDATA\server-xray"
  ${EndIf}
!macroend
