# 远程桌面电脑端安装时运行（管理员）：安装 / 更新远程服务（风哥远程，基于 Apollo）并按远程桌面的需要配置
#   1. 没装 Apollo 就静默安装官方安装器（会装虚拟显示器驱动、ApolloService 服务和防火墙规则）
#   2. 换成我们编译的 sunshine.exe、中文管理网页、远程桌面助手
#   3. 应用列表：“桌面”固定用虚拟屏、断开即结束；加上“原屏幕”；删掉 Steam
#   4. 配置：端口组 31644（第 1 台电脑），关掉 Apollo 自带的托盘，界面中文
# 日志：C:\ProgramData\RemoteDesk\setup.log
$ErrorActionPreference = "Continue"
$Here = Split-Path -Parent $MyInvocation.MyCommand.Path
$Install = "C:\Program Files\Apollo"
$LogDir = "C:\ProgramData\RemoteDesk"
New-Item -ItemType Directory -Force $LogDir | Out-Null
$Log = Join-Path $LogDir "setup.log"
function Write-Log([string]$m) { Add-Content -Path $Log -Value ("{0} {1}" -f (Get-Date -Format "yyyy-MM-dd HH:mm:ss"), $m) -Encoding UTF8 }
Write-Log "开始安装远程服务"

# 1. 官方 Apollo
if (-not (Test-Path "$Install\sunshine.exe")) {
    Write-Log "安装官方 Apollo"
    $p = Start-Process -FilePath (Join-Path $Here "Apollo-Setup.exe") -ArgumentList "/S" -Wait -PassThru
    Write-Log "官方 Apollo 安装器退出：$($p.ExitCode)"
    for ($i = 0; $i -lt 60 -and -not (Test-Path "$Install\sunshine.exe"); $i++) { Start-Sleep -Seconds 1 }
}
if (-not (Test-Path "$Install\sunshine.exe")) {
    Write-Log "错误：Apollo 没有装上"
    exit 1
}

# 2. 换成我们的文件
Stop-Service ApolloService -ErrorAction SilentlyContinue
for ($i = 0; $i -lt 20 -and (Get-Process sunshine, remotedesk-helper -ErrorAction SilentlyContinue); $i++) { Start-Sleep -Milliseconds 500 }
Get-Process sunshine, remotedesk-helper -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
$overlay = Join-Path $Here "overlay"
if (-not (Test-Path "$Install\sunshine.exe.orig")) { Copy-Item "$Install\sunshine.exe" "$Install\sunshine.exe.orig" -Force }
Copy-Item "$overlay\sunshine.exe" "$Install\sunshine.exe" -Force
if (Test-Path "$Install\assets\web") {
    if (-not (Test-Path "$Install\assets\web.orig")) { Copy-Item "$Install\assets\web" "$Install\assets\web.orig" -Recurse -Force }
    Remove-Item "$Install\assets\web" -Recurse -Force
}
Copy-Item "$overlay\assets\web" "$Install\assets\web" -Recurse -Force
New-Item -ItemType Directory -Force "$Install\tools" | Out-Null
Copy-Item "$overlay\tools\remotedesk-helper.exe" "$Install\tools\remotedesk-helper.exe" -Force
Write-Log "已换成远程桌面版远程服务"

# 3. 应用列表
$appsFile = "$Install\config\apps.json"
if (Test-Path $appsFile) {
    try {
        $apps = Get-Content $appsFile -Raw -Encoding UTF8 | ConvertFrom-Json
        $list = @($apps.apps | Where-Object { $_.name -ne "Steam Big Picture" } | ForEach-Object {
            if ($_.name -eq "Desktop" -or $_.name -eq "桌面") {
                $_.name = "桌面"
                $_ | Add-Member -NotePropertyName "virtual-display" -NotePropertyValue $true -Force
                $_ | Add-Member -NotePropertyName "terminate-on-pause" -NotePropertyValue $true -Force
            }
            $_
        })
        if (-not ($list | Where-Object { $_.name -eq "原屏幕" })) {
            $list += [pscustomobject]@{
                'name' = '原屏幕'; 'uuid' = '5B1C9E2A-7D43-4F0E-9A61-3C2D8E4F7A10'; 'image-path' = 'desktop.png'
                'virtual-display' = $false; 'terminate-on-pause' = $true; 'allow-client-commands' = $false
            }
        }
        $apps.apps = $list
        [IO.File]::WriteAllText($appsFile, ($apps | ConvertTo-Json -Depth 20), (New-Object Text.UTF8Encoding $false))
        Write-Log "应用列表已配置"
    } catch { Write-Log "应用列表配置失败：$_" }
}

# 4. 配置文件（已有的设置不改，只补缺的）
$conf = "$Install\config\sunshine.conf"
if (-not (Test-Path $conf)) { New-Item -ItemType File -Force $conf | Out-Null }
$lines = @(Get-Content $conf -Encoding UTF8 -ErrorAction SilentlyContinue)
function Set-Default([string]$key, [string]$value) {
    if (-not ($script:lines | Where-Object { $_ -match "^\s*$key\s*=" })) { $script:lines += "$key = $value" }
}
Set-Default "port" "31644"
Set-Default "system_tray" "disabled"
Set-Default "locale" "zh"
[IO.File]::WriteAllLines($conf, $lines, (New-Object Text.UTF8Encoding $false))

Set-Service ApolloService -StartupType Automatic -ErrorAction SilentlyContinue
Start-Service ApolloService -ErrorAction SilentlyContinue
Write-Log "远程服务状态：$((Get-Service ApolloService -ErrorAction SilentlyContinue).Status)"
Write-Log "完成"
exit 0
