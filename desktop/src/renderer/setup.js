// 远程桌面电脑端：快速开始、外网中转、扫码添加手机（依赖 app.js 里的 $ / $$ / toast / showPage 等）

// ---------------------------------------------------------------------------------------------
// 快速开始（第一次用：管理账号 → 外网中转 → 添加手机）

let setupHidden = false;
try { setupHidden = localStorage.getItem('setupHidden') === '1'; } catch (e) { /* 读不了就显示 */ }

function renderSetup(s) {
  const loginDone = s.apollo.ok;
  const relayDone = s.relay.configured;
  const phoneDone = (pairedCount || 0) > 0;
  $('#setupCard').hidden = setupHidden || (loginDone && phoneDone);
  const mark = (id, done, doneText) => {
    const el = $(id);
    const btn = el.querySelector('button');
    if (!btn.dataset.label) btn.dataset.label = btn.textContent;
    el.classList.toggle('done', done);
    btn.textContent = done ? doneText : btn.dataset.label;
  };
  mark('#stepLogin', loginDone, '已完成');
  mark('#stepRelay', relayDone, '已设置');
  mark('#stepPhone', phoneDone, '再加一台');
}

$('#btnSetupHide').addEventListener('click', () => {
  setupHidden = true;
  try { localStorage.setItem('setupHidden', '1'); } catch (e) { /* 忽略 */ }
  $('#setupCard').hidden = true;
});

$$('#setupCard [data-go]').forEach((b) => b.addEventListener('click', () => {
  const go = b.dataset.go;
  if (go === 'login') {
    $('#loginCard').hidden = false;
    $('#loginUser').focus();
    $('#loginHint').className = 'hint';
    $('#loginHint').textContent = '第一次使用：填一个用户名和密码（密码至少 4 位），点“忘记密码？重设”即可创建；已经有账号就直接点“登录”。';
  } else if (go === 'devices') {
    showPage('devices');
    $('#btnQr').click();
  } else {
    showPage(go);
  }
}));

// ---------------------------------------------------------------------------------------------
// 外网中转

let relayParsed = null;
let relayProto = 'quic';
let relayCache = null;

function relayAddrPreview() {
  const server = relayParsed ? relayParsed.server
    : ($('#relayServer').value.trim() || (relayCache && relayCache.config ? relayCache.config.server : ''));
  const g = Number($('#relayGroup').value || 0);
  $('#relayAddrPreview').textContent = server ? `${server}:${31644 + 100 * g}` : '—';
}

function fillGroups(n, sel) {
  const s = $('#relayGroup');
  const count = Math.max(n || 1, (sel || 0) + 1, 2);
  s.innerHTML = '';
  for (let i = 0; i < count; i++) {
    const o = document.createElement('option');
    o.value = String(i);
    o.textContent = `第 ${i + 1} 台电脑`;
    s.appendChild(o);
  }
  s.value = String(sel || 0);
}

async function loadRelay() {
  const r = await window.rd.relayGet();
  relayCache = r;
  const st = r.status;
  const cfg = r.config;
  let title, sub;
  if (!st.configured) {
    title = '还没有设置外网中转';
    sub = '现在只能在家里（手机和电脑连同一个 Wi-Fi）使用。';
  } else if (st.connected) {
    title = `已连上中转服务器 ${st.server}`;
    sub = r.phoneAddress ? `手机在外面连接这台电脑的地址：${r.phoneAddress}（扫码添加手机时会自动带上）` : '';
  } else {
    title = st.frpc ? '正在连接中转服务器…' : '外网中转没有运行';
    sub = st.error || st.lastLog || '';
  }
  $('#relayPill').className = `state-pill ${!st.configured ? 'idle' : st.connected ? 'connected' : 'error'}`;
  $('#relayPillText').textContent = !st.configured ? '未设置' : st.connected ? '已连接' : '未连接';
  $('#relayTitle').textContent = title;
  $('#relaySub').textContent = sub;
  $('#btnRelayRestart').hidden = !st.configured;
  $('#btnRelayDisable').hidden = !cfg;
  $('#relayFormTitle').textContent = cfg ? '方式二：粘贴服务器连接码（修改设置要重新粘贴）' : '方式二：粘贴服务器连接码';
  if (!relayParsed) {
    if (cfg) {
      fillGroups(cfg.group + 1, cfg.group);
      $('#swDirect').checked = !!cfg.direct;
      relayProto = cfg.protocol || 'quic';
      $$('#segProto button').forEach((b) => b.classList.toggle('on', b.dataset.v === relayProto));
    } else if (!$('#relayGroup').options.length) {
      fillGroups(2, 0);
    }
  }
  relayAddrPreview();
}

$('#relayCode').addEventListener('input', async () => {
  const code = $('#relayCode').value.trim();
  const hint = $('#relayCodeHint');
  if (!code) { relayParsed = null; hint.textContent = ''; relayAddrPreview(); return; }
  const r = await window.rd.relayParse(code);
  if (r.ok) {
    relayParsed = r;
    hint.className = 'hint ok';
    hint.textContent = `✓ 服务器 ${r.server}，端口 ${r.port}，最多 ${r.pcs} 台电脑`;
    fillGroups(r.pcs, Math.min(Number($('#relayGroup').value || 0), r.pcs - 1));
  } else {
    relayParsed = null;
    hint.className = 'hint err';
    hint.textContent = r.message;
  }
  relayAddrPreview();
});
$('#relayGroup').addEventListener('change', relayAddrPreview);
$('#relayServer').addEventListener('input', relayAddrPreview);
$('#btnRelayManual').addEventListener('click', () => { $('#relayManual').hidden = !$('#relayManual').hidden; });
$$('#segProto button').forEach((b) => b.addEventListener('click', () => {
  relayProto = b.dataset.v;
  $$('#segProto button').forEach((x) => x.classList.toggle('on', x === b));
}));

$('#btnRelaySave').addEventListener('click', async () => {
  const hint = $('#relaySaveHint');
  const opts = { group: Number($('#relayGroup').value || 0), protocol: relayProto, direct: $('#swDirect').checked };
  const code = $('#relayCode').value.trim();
  if (code) {
    if (!relayParsed) { hint.className = 'hint err'; hint.textContent = '连接码不对，看上面的提示'; return; }
    opts.code = code;
  } else if (!$('#relayManual').hidden) {
    opts.server = $('#relayServer').value.trim();
    opts.port = Number($('#relayPort').value.trim() || 31641);
    opts.token = $('#relayToken').value;
    if (!opts.server || !opts.token) { hint.className = 'hint err'; hint.textContent = '服务器地址和口令都要填'; return; }
  } else {
    hint.className = 'hint err';
    hint.textContent = '先粘贴服务器连接码';
    return;
  }
  const btn = $('#btnRelaySave');
  btn.disabled = true;
  hint.className = 'hint';
  hint.textContent = '请在弹出的管理员确认里点“是”，然后等待连接结果（最多半分钟）…';
  const r = await window.rd.relayConfigure(opts);
  btn.disabled = false;
  hint.className = r.ok ? 'hint ok' : 'hint err';
  hint.textContent = r.message;
  if (r.ok || r.saved) {
    $('#relayCode').value = '';
    $('#relayToken').value = '';
    relayParsed = null;
    $('#relayCodeHint').textContent = '';
  }
  loadRelay();
});

$('#btnRelayRestart').addEventListener('click', async () => {
  toast('正在重启外网中转（会弹出管理员确认）…');
  toast((await window.rd.restartRelay()) ? '中转已重启' : '没有重启（可能取消了管理员确认）');
  setTimeout(loadRelay, 4000);
});

$('#btnRelayDisable').addEventListener('click', async () => {
  if (!confirm('停用外网中转？停用后手机只能在家里连接这台电脑。会弹出管理员确认。')) return;
  toast((await window.rd.relayDisable()) ? '已停用外网中转' : '没有停用（可能取消了管理员确认）');
  loadRelay();
});

setInterval(() => { if ($('#page-relay').classList.contains('active')) loadRelay(); }, 4000);

// ---------------------------------------------------------------------------------------------
// 一键配置服务器（SSH 登录服务器自动安装，密码不保存）

let ocKey = '';
let ocBusy = false;
let ocLast = null;

(async () => {
  const d = await window.rd.serverDefaults();
  if (d.host) $('#ocHost').value = d.host;
  $('#ocPort').value = String(d.sshPort || 22);
  $('#ocUser').value = d.user || 'root';
})();

function ocSetKey(p) {
  ocKey = p || '';
  $('#ocKeyFile').hidden = !ocKey;
  $('#ocKeyFile').textContent = ocKey;
  $('#btnOcKeyClear').hidden = !ocKey;
  $('#btnOcKey').hidden = !!ocKey;
  $('#ocPassLabel').textContent = ocKey ? '私钥密码（没有就空着）' : '密码';
  $('#ocPass').placeholder = ocKey ? '私钥没设密码就空着' : '服务器的登录密码';
}
$('#btnOcKey').addEventListener('click', async () => ocSetKey(await window.rd.serverPickKey()));
$('#btnOcKeyClear').addEventListener('click', () => ocSetKey(''));

window.rd.onServerLog((line) => {
  const el = $('#ocLog');
  el.hidden = false;
  el.textContent += `${line}\n`;
  el.scrollTop = el.scrollHeight;
});

const portList = (s) => String(s || '').trim().split(/\s+/).filter(Boolean).join(',');

function ocShowResult(r) {
  const hint = $('#ocHint');
  hint.className = r.ok ? 'hint ok' : 'hint err';
  hint.textContent = r.message || '';
  $('#ocPorts').hidden = !(!r.ok && r.needPorts);
  if (r.tcp) {
    $('#ocTcp').textContent = portList(r.tcp);
    $('#ocUdp').textContent = portList(r.udp);
  }
  if (r.ok) toast('外网中转配好了，可以去“设备与配对”扫码添加手机');
}

$('#btnOcGo').addEventListener('click', async () => {
  if (ocBusy) return;
  const opts = {
    host: $('#ocHost').value.trim(),
    sshPort: Number($('#ocPort').value.trim() || 22),
    user: $('#ocUser').value.trim() || 'root',
    password: $('#ocPass').value,
    keyPath: ocKey,
    protocol: relayProto,
    direct: $('#swDirect').checked,
  };
  const hint = $('#ocHint');
  if (!opts.host) { hint.className = 'hint err'; hint.textContent = '先填服务器公网 IP'; $('#ocHost').focus(); return; }
  if (!opts.password && !opts.keyPath) { hint.className = 'hint err'; hint.textContent = '要填服务器的登录密码'; $('#ocPass').focus(); return; }
  ocBusy = true;
  $('#btnOcGo').disabled = true;
  $('#ocPorts').hidden = true;
  $('#ocLog').textContent = '';
  $('#ocLog').hidden = false;
  hint.className = 'hint';
  hint.textContent = '正在配置，大约需要半分钟到一分钟…';
  let r;
  try {
    r = await window.rd.serverSetup(opts);
  } catch (e) {
    r = { ok: false, message: String(e.message || e) };
  }
  ocBusy = false;
  $('#btnOcGo').disabled = false;
  $('#ocPass').value = '';
  ocLast = r;
  ocShowResult(r);
  loadRelay();
});

// 放行安全组之后重新检查：中转连上没有、手机外网地址能不能打开
$('#btnOcRecheck').addEventListener('click', async () => {
  const hint = $('#ocHint');
  hint.className = 'hint';
  hint.textContent = '检查中…';
  const r = await window.rd.relayCheck();
  if (ocLast && !r.tcp) { r.tcp = ocLast.tcp; r.udp = ocLast.udp; }
  ocShowResult(r);
  loadRelay();
});

$$('[data-copy]').forEach((b) => b.addEventListener('click', () => {
  navigator.clipboard.writeText($(`#${b.dataset.copy}`).textContent);
  toast('已复制');
}));

// ---------------------------------------------------------------------------------------------
// 扫码添加手机

let qrTimer = null;
$('#btnQr').addEventListener('click', async () => {
  const hint = $('#qrHint');
  hint.className = 'hint';
  hint.textContent = '正在生成…';
  const r = await window.rd.pairQr();
  if (!r.ok) {
    hint.className = 'hint err';
    hint.textContent = r.message;
    return;
  }
  $('#qrImg').src = r.image;
  $('#qrImg').hidden = false;
  $('#qrPlaceholder').hidden = true;
  $('#qrBox').classList.remove('expired');
  $('#btnQr').textContent = '换一个二维码';
  $('#qrMeta').innerHTML = [
    r.lan ? `<span class="ok">在家：${escapeHtml(r.lan)}</span>` : '<span class="bad">没找到局域网地址</span>',
    r.wan ? `<span class="ok">外网：${escapeHtml(r.wan)}</span>` : '<span>外网中转未设置（只能在家用）</span>',
  ].join('');
  const before = pairedCount || 0;
  clearInterval(qrTimer);
  const tick = async () => {
    const left = Math.max(0, Math.round((r.expiresAt - Date.now()) / 1000));
    if (left % 3 === 0) {
      // 手机扫完配对成功：二维码收起，刷新设备列表
      await refreshPairedCount();
      if ((pairedCount || 0) > before) {
        clearInterval(qrTimer);
        $('#qrBox').classList.add('expired');
        hint.className = 'hint ok';
        hint.textContent = '手机已添加并配对成功！';
        loadDevices();
        return;
      }
    }
    if (left === 0) {
      clearInterval(qrTimer);
      $('#qrBox').classList.add('expired');
      hint.className = 'hint err';
      hint.textContent = '二维码已过期，点“换一个二维码”';
      return;
    }
    hint.className = 'hint';
    hint.textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')} 内有效，只能用一次`;
  };
  tick();
  qrTimer = setInterval(tick, 1000);
});
