# 远程桌面 · 外网中转守护（开机由计划任务“RemoteDesk Relay”以 SYSTEM 身份运行，不用登录 Windows）
#
#   配置：C:\ProgramData\RemoteDesk\relay\relay.json（只有管理员和 SYSTEM 能读，里面有中转口令）
#     { server, port, token, group, protocol: "quic"|"tcp", direct: true|false }
#   1. 按配置生成 frpc 配置（口令不写进文件，只放在 frpc 进程的环境变量里）
#   2. direct 为 true 时（电脑开着 Clash 之类的全局代理 / TUN）：先启动直连转发器，从物理网卡直发服务器，
#      frpc 连本机转发器；只有远程桌面这一路直连，不加系统路由，其他程序照旧走代理
#   3. 每 10 秒检查：进程退出就重启；网卡 IP 变了就重建转发器；配置文件改了就按新配置重启
#   日志：C:\ProgramData\RemoteDesk\relay\runner.log、frpc.log
$ErrorActionPreference = "Continue"
$Here = Split-Path -Parent $MyInvocation.MyCommand.Path
$Frpc = Join-Path $Here "frpc.exe"
$Relay = Join-Path $Here "remotedesk-quic-relay.exe"
$Dir = "C:\ProgramData\RemoteDesk\relay"
$ConfigJson = Join-Path $Dir "relay.json"
$FrpcToml = Join-Path $Dir "frpc.toml"
$Log = Join-Path $Dir "runner.log"
$LocalRelayPort = 31640
New-Item -ItemType Directory -Force $Dir | Out-Null

function Write-RunLog([string]$m) {
    $line = "{0} {1}" -f (Get-Date -Format "yyyy-MM-dd HH:mm:ss"), $m
    Add-Content -Path $Log -Value $line -Encoding UTF8
    # 日志只留最近 2000 行
    if ((Get-Item $Log).Length -gt 512KB) { (Get-Content $Log -Tail 2000) | Set-Content $Log -Encoding UTF8 }
}

$created = $false
$mutex = New-Object System.Threading.Mutex($true, "Global\RemoteDeskRelayRunner", [ref]$created)
if (-not $created) { exit 0 }

function Read-Config {
    if (-not (Test-Path $ConfigJson)) { return $null }
    try { return Get-Content $ConfigJson -Raw -Encoding UTF8 | ConvertFrom-Json } catch { return $null }
}

function Get-DirectIP {
    $phys = @(Get-NetAdapter -Physical -ErrorAction SilentlyContinue | Where-Object Status -eq "Up" | ForEach-Object { $_.ifIndex })
    if ($phys.Count -eq 0) { return $null }
    $routes = Get-NetRoute -DestinationPrefix "0.0.0.0/0" -AddressFamily IPv4 -ErrorAction SilentlyContinue |
        Where-Object { $phys -contains $_.ifIndex } |
        Sort-Object { $_.RouteMetric + (Get-NetIPInterface -InterfaceIndex $_.ifIndex -AddressFamily IPv4).InterfaceMetric }
    foreach ($r in $routes) {
        $ip = Get-NetIPAddress -InterfaceIndex $r.ifIndex -AddressFamily IPv4 -ErrorAction SilentlyContinue |
            Where-Object { $_.AddressState -eq "Preferred" -and $_.IPAddress -notlike "169.254.*" } |
            Select-Object -First 1
        if ($ip) { return $ip.IPAddress }
    }
    return $null
}

# 服务器写的是域名时解析成 IPv4（直连转发器只认 IP）
function Resolve-Server([string]$server) {
    $ip = $null
    if ([System.Net.IPAddress]::TryParse($server, [ref]$ip)) { return $server }
    try {
        $a = [System.Net.Dns]::GetHostAddresses($server) | Where-Object { $_.AddressFamily -eq "InterNetwork" } | Select-Object -First 1
        if ($a) { return $a.IPAddressToString }
    } catch { }
    return $null
}

function Write-FrpcToml($cfg) {
    $base = 31644 + 100 * [int]$cfg.group
    # 直连转发器只转 UDP，所以绕过代理时固定用 QUIC
    $proto = if ($cfg.protocol -eq "tcp" -and -not $cfg.direct) { "tcp" } else { "quic" }
    $addr = if ($cfg.direct) { "127.0.0.1" } else { [string]$cfg.server }
    $port = if ($cfg.direct) { $LocalRelayPort } else { [int]$cfg.port }
    $logPath = (Join-Path $Dir "frpc.log").Replace("\", "/")
    $lines = @(
        "# 由 relay-run.ps1 按 relay.json 生成，手动修改会被覆盖",
        "serverAddr = `"$addr`"",
        "serverPort = $port",
        "user = `"pc$([int]$cfg.group + 1)`"",
        "loginFailExit = false",
        "auth.method = `"token`"",
        "auth.token = `"{{ .Envs.FRP_AUTH_TOKEN }}`"",
        "transport.protocol = `"$proto`"",
        "transport.tls.enable = true",
        "transport.quic.keepalivePeriod = 10",
        "transport.quic.maxIdleTimeout = 30",
        "log.to = `"$logPath`"",
        "log.level = `"info`"",
        "log.maxDays = 3"
    )
    $proxies = @(
        @("https", "tcp", ($base - 5)), @("http", "tcp", $base), @("rtsp", "tcp", ($base + 21)),
        @("video", "udp", ($base + 9)), @("control", "udp", ($base + 10)), @("audio", "udp", ($base + 11))
    )
    foreach ($p in $proxies) {
        $lines += ""
        $lines += "[[proxies]]"
        $lines += "name = `"remotedesk-$($p[0])`""
        $lines += "type = `"$($p[1])`""
        $lines += "localIP = `"127.0.0.1`""
        $lines += "localPort = $($p[2])"
        $lines += "remotePort = $($p[2])"
    }
    [IO.File]::WriteAllText($FrpcToml, ($lines -join "`r`n") + "`r`n", (New-Object Text.UTF8Encoding $false))
}

function Stop-Stale {
    Get-CimInstance Win32_Process -Filter "Name='frpc.exe'" |
        Where-Object { $_.CommandLine -like "*RemoteDesk\relay\frpc.toml*" } |
        ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
    Get-CimInstance Win32_Process -Filter "Name='remotedesk-quic-relay.exe'" |
        Where-Object { $_.CommandLine -like "*$LocalRelayPort*" } |
        ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
}

function Test-Alive($p) { return ($null -ne $p) -and (-not $p.HasExited) }

function Start-Relay([string]$serverIp, [int]$port, [string]$viaIp) {
    $p = Start-Process -FilePath $Relay -ArgumentList "$LocalRelayPort", $serverIp, "$port", $viaIp -WindowStyle Hidden -PassThru `
        -RedirectStandardOutput (Join-Path $Dir "relay.out") -RedirectStandardError (Join-Path $Dir "relay.err")
    Write-RunLog "直连转发器已启动：127.0.0.1:$LocalRelayPort → ${serverIp}:$port，经 $viaIp"
    return $p
}

function Start-Frpc($cfg) {
    $env:FRP_AUTH_TOKEN = [string]$cfg.token
    try {
        $p = Start-Process -FilePath $Frpc -ArgumentList "-c", "`"$FrpcToml`"" -WindowStyle Hidden -PassThru
    } finally {
        Remove-Item Env:FRP_AUTH_TOKEN -ErrorAction SilentlyContinue
    }
    Write-RunLog "frpc 已启动：服务器 $($cfg.server):$($cfg.port)，第 $([int]$cfg.group + 1) 台电脑，$($cfg.protocol)"
    return $p
}

Write-RunLog "守护启动"
Stop-Stale
$cfgStamp = $null
$cfg = $null
$relayProc = $null
$relayIP = $null
$frpcProc = $null
$waitLogged = $false

while ($true) {
    try {
        $stamp = if (Test-Path $ConfigJson) { (Get-Item $ConfigJson).LastWriteTimeUtc.Ticks } else { 0 }
        if ($stamp -ne $cfgStamp) {
            # 配置变了（或第一次）：停掉旧的，按新配置来
            $cfgStamp = $stamp
            if (Test-Alive $frpcProc) { Stop-Process -Id $frpcProc.Id -Force -ErrorAction SilentlyContinue }
            if (Test-Alive $relayProc) { Stop-Process -Id $relayProc.Id -Force -ErrorAction SilentlyContinue }
            $frpcProc = $null; $relayProc = $null; $relayIP = $null
            $cfg = Read-Config
            if ($cfg -and $cfg.server -and $cfg.token) {
                Write-FrpcToml $cfg
                Write-RunLog "读取配置：$($cfg.server):$($cfg.port)，绕过代理直连：$([bool]$cfg.direct)"
            } elseif ($stamp -ne 0) {
                Write-RunLog "配置不完整，等待重新配置"
            }
        }
        if (-not ($cfg -and $cfg.server -and $cfg.token)) {
            if (-not $waitLogged) { Write-RunLog "还没有配置外网中转"; $waitLogged = $true }
            Start-Sleep -Seconds 10
            continue
        }
        $waitLogged = $false

        if ($cfg.direct) {
            $via = Get-DirectIP
            $serverIp = Resolve-Server ([string]$cfg.server)
            if (-not $via -or -not $serverIp) {
                Write-RunLog "等待网络（网卡 $via，服务器 $serverIp）"
                Start-Sleep -Seconds 10
                continue
            }
            if (($via -ne $relayIP) -or -not (Test-Alive $relayProc)) {
                if (Test-Alive $relayProc) { Write-RunLog "网卡 IP 变为 $via，重建转发器"; Stop-Process -Id $relayProc.Id -Force -ErrorAction SilentlyContinue }
                elseif ($relayProc) { Write-RunLog "转发器退出（代码 $($relayProc.ExitCode)），重启" }
                $relayProc = Start-Relay $serverIp ([int]$cfg.port) $via
                $relayIP = $via
                if (Test-Alive $frpcProc) { Stop-Process -Id $frpcProc.Id -Force -ErrorAction SilentlyContinue; $frpcProc = $null }
                Start-Sleep -Milliseconds 300
            }
        }
        if (-not (Test-Alive $frpcProc)) {
            if ($frpcProc) { Write-RunLog "frpc 退出（代码 $($frpcProc.ExitCode)），重启" }
            $frpcProc = Start-Frpc $cfg
        }
    } catch {
        Write-RunLog "出错：$($_.Exception.Message)"
    }
    Start-Sleep -Seconds 10
}
