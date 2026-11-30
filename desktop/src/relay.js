// 远程桌面电脑端：外网中转（用户自己的服务器）
//   配置放在 C:\ProgramData\RemoteDesk\relay\relay.json（含口令，只有管理员和 SYSTEM 能读），
//   由开机计划任务“RemoteDesk Relay”里的 relay-run.ps1 读取并运行 frpc。
//   窗口里能看到的公开信息（服务器地址、第几台电脑等）另存在 settings.json 的 relay 字段。

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const SETTINGS_DIR = 'C:\\ProgramData\\RemoteDesk';
const RELAY_DIR = path.join(SETTINGS_DIR, 'relay');
const FRPC_LOG = path.join(RELAY_DIR, 'frpc.log');
const RUNNER_LOG = path.join(RELAY_DIR, 'runner.log');
const TASK = 'RemoteDesk Relay';
const LEGACY_TASK = 'RemoteDesk frpc';
const APOLLO_CONF = 'C:\\Program Files\\Apollo\\config\\sunshine.conf';
const BASE_PORT = 31644;

let ctx = null;  // { resDir, run, powershell, powershellElevated, tailFile, readSettings, writeSettings }

function init(c) {
  ctx = c;
}

const groupBase = (g) => BASE_PORT + 100 * g;
const psq = (s) => `'${String(s).replace(/'/g, "''")}'`;

// 服务器连接码：RD1: + base64url({"v":1,"s":服务器,"p":端口,"t":口令,"n":可挂电脑数})
function parseCode(code) {
  const m = /RD1:([A-Za-z0-9_-]+)/.exec(String(code || '').replace(/\s+/g, ''));
  if (!m) throw new Error('这不是服务器连接码：应该以 RD1: 开头，在服务器上运行 bash remotedesk-server.sh code 可以再次显示');
  let j;
  try {
    j = JSON.parse(Buffer.from(m[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
  } catch (e) {
    throw new Error('连接码不完整：请把服务器上显示的那一整行都复制过来');
  }
  if (!j || !j.s || !j.t || !j.p) throw new Error('连接码缺少内容：请重新复制');
  return { server: String(j.s), port: Number(j.p), token: String(j.t), pcs: Number(j.n) || 1 };
}

function publicConfig() {
  const r = ctx.readSettings().relay;
  return r && r.server ? r : null;
}

// 以前手动装的中转（开发者自己的电脑）：没有新配置时，状态和日志照旧从旧位置读
const LEGACY_DIR = 'E:\\claude\\rdev\\frp';
function legacyActive() {
  return !publicConfig() && fs.existsSync(path.join(LEGACY_DIR, 'frpc-remotedesk-quic.log'));
}

function logPaths() {
  if (legacyActive()) {
    return { frpc: path.join(LEGACY_DIR, 'frpc-remotedesk-quic.log'), runner: path.join(LEGACY_DIR, 'logs', 'autostart.log') };
  }
  return { frpc: FRPC_LOG, runner: RUNNER_LOG };
}

// 从 frpc 日志判断最近一次登录结果，并翻译成能看懂的原因
function explain(line, cfg) {
  if (!line) return '';
  if (/token/i.test(line)) return '口令不对：请重新复制服务器上的连接码再保存';
  if (/port not allowed|port unavailable|not allowed/i.test(line)) {
    return '服务器没给这台电脑的端口组放行：在服务器上运行 bash remotedesk-server.sh install --pcs <电脑台数>，或换一个“第几台电脑”';
  }
  if (/already|exist/i.test(line)) return '服务器上已经有另一台电脑用了同一个“第几台电脑”编号：换一个编号';
  if (/timeout|i\/o|refused|no route|unreachable|connect/i.test(line)) {
    const p = cfg ? cfg.port : '';
    return `连不上服务器：检查服务器是否开着、云服务器安全组是否放行了 TCP 和 UDP ${p}`;
  }
  return line.replace(/^.*?\]\s*/, '').slice(0, 160);
}

// 最近一次登录 / 通道建立的结果。服务器重连后偶尔先报“already exists”，过几十秒自己重试成功，以最后的结果为准；
// “connect to local service ... error”只是那一刻远程服务在重启，不算中转的问题
function readLogState(text) {
  const lines = text.split(/\r?\n/).filter(Boolean);
  let ok = -1, bad = -1, badLine = '', proxyBad = '', proxyBadAt = -1, proxyOkAt = -1;
  lines.forEach((l, i) => {
    if (/login to server success/i.test(l)) ok = i;
    else if (/login to the server failed|connect to server error/i.test(l)) { bad = i; badLine = l; }
    if (/start proxy success/i.test(l)) proxyOkAt = i;
    if (/\] start error:|port not allowed/i.test(l)) { proxyBadAt = i; proxyBad = l; }
  });
  const proxyFailing = proxyBadAt > proxyOkAt && proxyBadAt > bad;
  if (proxyFailing && proxyBadAt > ok) { bad = proxyBadAt; badLine = proxyBad; }
  return { connected: ok >= 0 && ok > bad, error: bad > ok ? badLine : '', proxyError: proxyFailing ? proxyBad : '' };
}

// frpc 每天零点把日志换成新文件（旧的改名为 frpc.20261126-000000.log）：当天的还没有登录记录时连上一份一起看
function frpcLogText(file, lines) {
  let text = ctx.tailFile(file, lines);
  if (!/login to server success|login to the server failed|connect to server error/i.test(text)) {
    try {
      const dir = path.dirname(file);
      const stem = path.basename(file, '.log');
      const prev = fs.readdirSync(dir).filter((f) => f.startsWith(`${stem}.`) && f.endsWith('.log') && f !== path.basename(file)).sort().pop();
      if (prev) text = `${ctx.tailFile(path.join(dir, prev), lines)}\n${text}`;
    } catch (e) { /* 没有旧日志 */ }
  }
  return text;
}

async function status() {
  const r = await ctx.run('tasklist.exe', ['/FO', 'CSV', '/NH']);
  const frpc = /"frpc\.exe"/i.test(r.stdout);
  const relayExe = /"remotedesk-quic-relay\.exe"/i.test(r.stdout);
  const cfg = publicConfig();
  const legacy = legacyActive();
  const lp = logPaths();
  const st = readLogState(frpcLogText(lp.frpc, 300));
  const runner = ctx.tailFile(lp.runner, 40).split('\n').filter(Boolean);
  const via = /经 ([0-9.]+)/.exec(runner.filter((l) => l.includes('经 ')).pop() || '');
  return {
    configured: !!cfg || legacy,
    legacy,
    frpc,
    relay: relayExe,
    connected: frpc && st.connected,
    error: frpc && !st.connected ? explain(st.error, cfg) : '',
    viaIp: via ? via[1] : '',
    lastLog: runner.pop() || '',
    server: cfg ? cfg.server : legacy ? '（旧版中转配置）' : '',
    group: cfg ? cfg.group : 0,
  };
}

// 手机在外面连这台电脑用的地址（中转服务器 + 这台电脑的端口组）
function phoneAddress(apolloPort) {
  const cfg = publicConfig();
  if (!cfg) {
    // 旧版中转：服务器地址从它的运行记录里读（“转发器已启动 …：127.0.0.1:端口 → 服务器:端口”）
    const server = legacyActive() ? legacyServer() : '';
    return server ? `${server}:${apolloPort || BASE_PORT}` : '';
  }
  return `${cfg.server}:${apolloPort || groupBase(cfg.group || 0)}`;
}

function legacyServer() {
  const line = ctx.tailFile(logPaths().runner, 400).split('\n').filter((l) => l.includes('转发器已启动')).pop() || '';
  const m = /→\s*([A-Za-z0-9.-]+):\d+/.exec(line);
  return m ? m[1] : '';
}

// 保存配置并启动：一次管理员确认里做完所有需要权限的事
//   写 relay.json（收紧权限）→ 停掉旧版中转任务 → 改咸鱼远程端口组（需要时）→ 注册并启动开机任务
async function configure({ server, port, token, group, protocol, direct }) {
  server = String(server || '').trim();
  port = Number(port);
  group = Math.max(0, Math.min(9, Number(group) || 0));
  if (!server || !token || !(port > 0 && port < 65536)) return { ok: false, message: '服务器地址、端口、口令都要填' };
  const full = { server, port, token: String(token).trim(), group, protocol: protocol === 'tcp' ? 'tcp' : 'quic', direct: !!direct };

  // 口令不放在命令行里：先写到当前用户自己的临时目录，管理员脚本搬过去后删掉
  const tmp = path.join(os.tmpdir(), `rd-relay-${crypto.randomBytes(6).toString('hex')}.json`);
  fs.writeFileSync(tmp, JSON.stringify(full), { mode: 0o600 });
  const runScript = path.join(ctx.resDir, 'relay', 'relay-run.ps1');
  const base = groupBase(group);
  const before = (() => { try { return fs.statSync(FRPC_LOG).size; } catch (e) { return 0; } })();
  const script = `
$ErrorActionPreference = 'Stop'
$dir = ${psq(RELAY_DIR)}
New-Item -ItemType Directory -Force $dir | Out-Null
$dst = Join-Path $dir 'relay.json'
Copy-Item ${psq(tmp)} $dst -Force
Remove-Item ${psq(tmp)} -Force -ErrorAction SilentlyContinue
& icacls.exe $dst /inheritance:r /grant:r '*S-1-5-32-544:F' '*S-1-5-18:F' | Out-Null
# 旧版中转（如果有）停掉，免得两个中转抢同一组端口
if (Get-ScheduledTask -TaskName ${psq(LEGACY_TASK)} -ErrorAction SilentlyContinue) {
  Stop-ScheduledTask -TaskName ${psq(LEGACY_TASK)} -ErrorAction SilentlyContinue
  Disable-ScheduledTask -TaskName ${psq(LEGACY_TASK)} -ErrorAction SilentlyContinue | Out-Null
  Get-CimInstance Win32_Process -Filter "Name='frpc.exe'" | Where-Object { $_.CommandLine -like '*frpc-remotedesk*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  Get-Process remotedesk-quic-relay -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
}
# 咸鱼远程的端口组（第几台电脑）
$conf = ${psq(APOLLO_CONF)}
if (Test-Path $conf) {
  $lines = @(Get-Content $conf -Encoding UTF8)
  $cur = ($lines | Where-Object { $_ -match '^\\s*port\\s*=' } | Select-Object -First 1)
  if ($cur -notmatch '=\\s*${base}\\s*$') {
    $lines = @($lines | Where-Object { $_ -notmatch '^\\s*port\\s*=' }) + 'port = ${base}'
    [IO.File]::WriteAllLines($conf, $lines, (New-Object Text.UTF8Encoding $false))
    Restart-Service ApolloService -ErrorAction SilentlyContinue
  }
}
# 开机任务（SYSTEM 身份，不用登录）
$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument ('-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + ${psq(runScript)} + '"')
$trigger = New-ScheduledTaskTrigger -AtStartup
$principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
$settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName ${psq(TASK)} -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Description '远程桌面：开机运行外网中转（frpc）' -Force | Out-Null
Stop-ScheduledTask -TaskName ${psq(TASK)} -ErrorAction SilentlyContinue
Get-CimInstance Win32_Process -Filter "Name='frpc.exe'" | Where-Object { $_.CommandLine -like '*RemoteDesk\\relay\\frpc.toml*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Start-ScheduledTask -TaskName ${psq(TASK)}
Set-Content -Path (Join-Path $dir 'configured.txt') -Value (Get-Date -Format o) -Encoding ASCII
`;
  const r = await ctx.powershellElevated(script);
  try { fs.unlinkSync(tmp); } catch (e) { /* 已被搬走 */ }
  let done = false;
  try { done = fs.statSync(path.join(RELAY_DIR, 'configured.txt')).mtimeMs > Date.now() - 60000; } catch (e) { /* 没做成 */ }
  if (!r.ok || !done) return { ok: false, message: '没有保存（可能取消了管理员确认）' };

  const s = ctx.readSettings();
  s.relay = { server, port, group, protocol: full.protocol, direct: full.direct };
  s.relay_autostart = true;
  ctx.writeSettings(s);

  // 等 frpc 登录结果（最多 25 秒）
  for (let i = 0; i < 25; i++) {
    await new Promise((res) => setTimeout(res, 1000));
    let text = '';
    try {
      const st = fs.statSync(FRPC_LOG);
      const from = st.size >= before ? before : 0;
      const fd = fs.openSync(FRPC_LOG, 'r');
      const buf = Buffer.alloc(Math.min(st.size - from, 256 * 1024));
      fs.readSync(fd, buf, 0, buf.length, from);
      fs.closeSync(fd);
      text = buf.toString('utf8');
    } catch (e) { /* 还没有日志 */ }
    const st = readLogState(text);
    if (st.proxyError) return { ok: false, saved: true, message: explain(st.proxyError, full) };
    if (st.connected && i >= 2) return { ok: true, message: `已连上中转服务器。手机在外面用的地址：${server}:${base}` };
    if (st.error && i >= 8) return { ok: false, saved: true, message: explain(st.error, full) };
  }
  return { ok: false, saved: true, message: `已保存，但 25 秒内没连上服务器：检查服务器是否开着、安全组是否放行 TCP 和 UDP ${port}` };
}

async function disable() {
  const script = `
Stop-ScheduledTask -TaskName ${psq(TASK)} -ErrorAction SilentlyContinue
Unregister-ScheduledTask -TaskName ${psq(TASK)} -Confirm:$false -ErrorAction SilentlyContinue
Get-CimInstance Win32_Process -Filter "Name='frpc.exe'" | Where-Object { $_.CommandLine -like '*RemoteDesk\\relay\\frpc.toml*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Get-CimInstance Win32_Process -Filter "Name='remotedesk-quic-relay.exe'" | Where-Object { $_.CommandLine -like '*31640*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Remove-Item ${psq(path.join(RELAY_DIR, 'relay.json'))} -Force -ErrorAction SilentlyContinue
Set-Content -Path ${psq(path.join(RELAY_DIR, 'disabled.txt'))} -Value (Get-Date -Format o) -Encoding ASCII
`;
  await ctx.powershellElevated(script);
  let done = false;
  try { done = fs.statSync(path.join(RELAY_DIR, 'disabled.txt')).mtimeMs > Date.now() - 60000; } catch (e) { /* 取消了 */ }
  if (!done) return false;
  const s = ctx.readSettings();
  delete s.relay;
  ctx.writeSettings(s);
  return true;
}

function taskName() {
  return legacyActive() ? LEGACY_TASK : TASK;
}

module.exports = { init, parseCode, publicConfig, status, phoneAddress, configure, disable, logPaths, taskName, groupBase, RELAY_DIR };
