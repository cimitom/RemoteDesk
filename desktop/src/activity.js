// 从风哥远程服务的日志里整理出总览页要用的信息：
//   会话细节（分辨率、帧率、编码、码率、连上的时间）、断开后的保留倒计时、今日动态
const fs = require('fs');

function readTail(file, bytes = 768 * 1024) {
  try {
    const st = fs.statSync(file);
    const size = Math.min(st.size, bytes);
    const fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(size);
    fs.readSync(fd, buf, 0, size, st.size - size);
    fs.closeSync(fd);
    const lines = buf.toString('utf8').split(/\r?\n/);
    if (size < st.size) lines.shift();
    return lines;
  } catch (e) {
    return [];
  }
}

const LINE = /^\[(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})\.(\d{3})\]: (\w+): (.*)$/;

function parse(line) {
  const m = LINE.exec(line);
  if (!m) return null;
  const t = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6], +m[7]).getTime();
  return { t, level: m[8], msg: m[9] };
}

function baseName(p) {
  return String(p).split(/[\\/]/).pop();
}

function analyze(logFile) {
  const out = {
    resolution: '', fps: '', encoder: '', bitrate: '',
    connectedAt: 0, lastDisconnectAt: 0,
    graceUntil: 0, graceSeconds: 0,
    sessionEndedAt: 0,
    events: [],
  };
  const today = new Date(); today.setHours(0, 0, 0, 0);
  let m;
  for (const raw of readTail(logFile)) {
    const e = parse(raw);
    if (!e) continue;
    const msg = e.msg;
    if ((m = /^Desktop resolution \[(\d+)x(\d+)\]/.exec(msg))) out.resolution = `${m[1]} × ${m[2]}`;
    else if ((m = /^Requested frame rate \[(\d+)fps\]/.exec(msg))) out.fps = m[1];
    else if ((m = /^Creating encoder \[(\w+)\]/.exec(msg))) out.encoder = m[1].replace('_nvenc', '（NVIDIA 硬件编码）').replace('hevc', 'HEVC').replace('h264', 'H.264').replace('av1', 'AV1');
    else if ((m = /^Client Requested bitrate is \[(\d+)kbps\]/.exec(msg))) out.bitrate = `${Math.round(+m[1] / 1000)} Mbps`;

    let ev = null;
    if (msg === 'CLIENT CONNECTED') {
      out.connectedAt = e.t;
      out.graceUntil = 0;
      ev = { kind: 'connect', text: '手机连接' };
    } else if (msg === 'CLIENT DISCONNECTED') {
      out.lastDisconnectAt = e.t;
      ev = { kind: 'disconnect', text: '手机断开' };
    } else if ((m = /^All clients disconnected; keeping app \[(.*)\] for (\d+)s/.exec(msg))) {
      out.graceSeconds = +m[2];
      out.graceUntil = e.t + (+m[2]) * 1000;
      ev = { kind: 'grace', text: `会话保留 ${Math.round(+m[2] / 60)} 分钟，等手机回来` };
    } else if (/^Session resuming for app/.test(msg)) {
      ev = { kind: 'resume', text: '手机回来，接着上次的桌面' };
    } else if (/^Nobody resumed within the grace period/.test(msg)) {
      ev = { kind: 'end', text: '手机没回来，电脑恢复原来的屏幕' };
    } else if (msg === 'Process terminated') {
      out.sessionEndedAt = e.t;
      out.graceUntil = 0;
      ev = { kind: 'end', text: '远程结束，电脑恢复原来的屏幕' };
    } else if ((m = /^File from phone: (.*) \((\d+) bytes\) ok/.exec(msg))) {
      ev = { kind: 'file-in', text: `收到手机文件 ${baseName(m[1])}` };
    } else if ((m = /^File to phone: (.*) \((\d+) bytes\)/.exec(msg))) {
      ev = { kind: 'file-out', text: `手机取走文件 ${baseName(m[1])}` };
    } else if (/^Virtual Display created at/.test(msg)) {
      ev = { kind: 'display', text: '为手机建好虚拟屏' };
    } else if (/^Original screen: streaming at the monitor's size/.test(msg)) {
      ev = { kind: 'display', text: '手机在看电脑原屏幕' };
    } else if (/^Phone left \(.*\); locking the PC/.test(msg)) {
      ev = { kind: 'end', text: '手机已离开，电脑自动锁屏' };
    } else if ((m = /^Power (\w+) requested by \[(.*)\]/.exec(msg))) {
      const op = { lock: '锁屏', sleep: '睡眠', restart: '重启', shutdown: '关机' }[m[1]] || m[1];
      ev = { kind: 'end', text: `${m[2] || '手机'} 让电脑${op}` };
    }
    if (ev && e.t >= today.getTime()) {
      ev.t = e.t;
      out.events.push(ev);
    }
  }
  // 连续的“为手机建好虚拟屏 / 手机连接”合并，只保留最近 30 条
  out.events = out.events.slice(-30).reverse();
  return out;
}

module.exports = { analyze };
