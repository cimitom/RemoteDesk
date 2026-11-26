# 卸载远程桌面电脑端时运行（管理员）：停掉并删除外网中转任务，删掉中转配置（里面有中转口令）
$ErrorActionPreference = "Continue"
Stop-ScheduledTask -TaskName "RemoteDesk Relay" -ErrorAction SilentlyContinue
Unregister-ScheduledTask -TaskName "RemoteDesk Relay" -Confirm:$false -ErrorAction SilentlyContinue
Get-CimInstance Win32_Process -Filter "Name='frpc.exe'" |
    Where-Object { $_.CommandLine -like "*RemoteDesk\relay\frpc.toml*" } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Get-CimInstance Win32_Process -Filter "Name='remotedesk-quic-relay.exe'" |
    Where-Object { $_.CommandLine -like "*31640*" } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Remove-Item "C:\ProgramData\RemoteDesk\relay" -Recurse -Force -ErrorAction SilentlyContinue
exit 0
