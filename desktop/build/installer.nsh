; 远程桌面电脑端安装包的附加步骤（electron-builder 的 NSIS include）
;   安装：装 / 更新远程服务（官方 Apollo + 远程桌面改过的文件），见 resources\apollo\setup-apollo.ps1
;   卸载：停掉外网中转、删掉中转配置（里面有口令），可选卸载远程服务；升级覆盖安装时不做这些
;   （customUnInstall 在删除程序文件之前执行，所以还能用 resources 里的脚本）

!macro customInstall
  DetailPrint "正在安装远程服务（第一次安装需要 1～2 分钟；如果提示安装显示器驱动，请点“安装”）…"
  nsExec::ExecToLog 'powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\resources\apollo\setup-apollo.ps1"'
  Pop $0
  ${if} $0 != 0
    MessageBox MB_ICONEXCLAMATION "远程服务没有装好（代码 $0）。$\r$\n可以重新运行安装包；详细情况见 C:\ProgramData\RemoteDesk\setup.log"
  ${endIf}
!macroend

!macro customUnInstall
  ${ifNot} ${isUpdated}
    DetailPrint "正在停止外网中转…"
    nsExec::ExecToLog 'powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\resources\apollo\uninstall-cleanup.ps1"'
    Pop $0
    ${if} ${FileExists} "$PROGRAMFILES64\Apollo\Uninstall.exe"
      MessageBox MB_YESNO|MB_ICONQUESTION "同时卸载远程服务（风哥远程 / Apollo）吗？$\r$\n卸载后手机就连不上这台电脑了。" /SD IDYES IDNO skipApollo
      DetailPrint "正在卸载远程服务…"
      ExecWait '"$PROGRAMFILES64\Apollo\Uninstall.exe" /S'
      skipApollo:
    ${endIf}
  ${endIf}
!macroend
