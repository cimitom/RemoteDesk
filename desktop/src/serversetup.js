// 远程桌面电脑端：一键配置中转服务器
//   用 SSH 登录用户自己的 Linux 服务器 → 上传 remotedesk-server.sh（和需要的 frp 压缩包）→ 运行 install
//   → 读出连接码和分到的“第几台电脑”编号。SSH 密码只在这一次里用，不保存。

const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const crypto = require('crypto');
const { Client } = require('ssh2');

const FRP_VERSION = '0.71.1';
const stripAnsi = (s) => s.replace(/\x1b\[[0-9;]*m/g, '');

// 这台电脑在服务器上登记用的名字（只留服务器脚本接受的字符）
function pcName() {
  return (os.hostname() || 'pc').replace(/[^A-Za-z0-9._-]/g, '').slice(0, 64) || 'pc';
}

function friendlySshError(e, opts) {
  const m = String((e && e.message) || e);
  if (/authentication|auth methods|All configured authentication/i.test(m)) {
    return opts.keyPath ? '登录失败：用户名或私钥不对（私钥有密码的话也要填上）' : '登录失败：用户名或密码不对';
  }
  if (/ETIMEDOUT|Timed out|timeout/i.test(m)) return `连不上服务器的 SSH（${opts.host}:${opts.sshPort}）：检查 IP 是否正确、服务器是否开机、安全组是否放行了 SSH 端口`;
  if (/ECONNREFUSED/i.test(m)) return `服务器拒绝连接 SSH 端口 ${opts.sshPort}：端口填错了，或者服务器没开 SSH`;
  if (/ENOTFOUND|EAI_AGAIN/i.test(m)) return `找不到服务器 ${opts.host}：检查地址有没有写错`;
  if (/passphrase|Encrypted private key|Cannot parse privateKey/i.test(m)) return '私钥读不了：私钥有密码的话要填上，或者换一个私钥文件';
  return `SSH 出错：${m}`;
}

function connect(opts, log) {
  return new Promise((resolve, reject) => {
    const c = new Client();
    const cfg = {
      host: opts.host,
      port: opts.sshPort,
      username: opts.user,
      readyTimeout: 20000,
      keepaliveInterval: 10000,
      tryKeyboard: true,
      hostVerifier: (key) => {
        log(`服务器指纹 SHA256:${crypto.createHash('sha256').update(key).digest('base64').replace(/=+$/, '')}`);
        return true;
      },
    };
    if (opts.keyPath) {
      cfg.privateKey = fs.readFileSync(opts.keyPath);
      if (opts.password) cfg.passphrase = opts.password;
    } else {
      cfg.password = opts.password;
    }
    c.on('keyboard-interactive', (name, instr, lang, prompts, finish) => finish(prompts.map(() => opts.password || '')));
    c.once('ready', () => resolve(c));
    c.once('error', reject);
    c.connect(cfg);
  });
}

// 运行一条命令；输出一行一行交给 onLine。stdin 不为空时先写进去（给 sudo -S 用）
function exec(c, cmd, { stdin, onLine } = {}) {
  return new Promise((resolve, reject) => {
    c.exec(cmd, (err, stream) => {
      if (err) return reject(err);
      let out = '';
      let buf = '';
      const feed = (d) => {
        const s = stripAnsi(d.toString('utf8'));
        out += s;
        if (!onLine) return;
        buf += s;
        const parts = buf.split(/\r?\n/);
        buf = parts.pop();
        parts.forEach((l) => l.trim() && onLine(l));
      };
      stream.on('data', feed);
      stream.stderr.on('data', feed);
      stream.on('close', (code) => {
        if (onLine && buf.trim()) onLine(buf);
        resolve({ code, out });
      });
      if (stdin) stream.write(stdin);
      stream.end();
    });
  });
}

function upload(c, files) {
  return new Promise((resolve, reject) => {
    c.sftp((err, sftp) => {
      if (err) return reject(err);
      let i = 0;
      const next = () => {
        if (i >= files.length) { sftp.end(); return resolve(); }
        const [local, remote, mode] = files[i++];
        sftp.fastPut(local, remote, { mode }, (e) => (e ? reject(e) : next()));
      };
      next();
    });
  });
}

// 从这台电脑试连服务器的某个 TCP 端口，用来判断云服务器安全组有没有放行
function tcpReachable(host, port, timeout = 6000) {
  return new Promise((resolve) => {
    const s = net.connect({ host, port });
    const done = (ok) => { s.destroy(); resolve(ok); };
    s.setTimeout(timeout, () => done(false));
    s.once('connect', () => done(true));
    s.once('error', () => done(false));
  });
}

// opts: { host, sshPort, user, password, keyPath }；log(line) 显示进度
async function setupServer(opts, serverDir, log) {
  const host = String(opts.host || '').trim();
  const user = String(opts.user || 'root').trim() || 'root';
  const sshPort = Number(opts.sshPort) || 22;
  if (!/^[A-Za-z0-9.-]+$/.test(host)) return { ok: false, message: '服务器地址只能是 IP 或域名（例如 123.45.67.89）' };
  if (!/^[A-Za-z0-9._-]+$/.test(user)) return { ok: false, message: '用户名不对' };
  if (!opts.password && !opts.keyPath) return { ok: false, message: '要填 SSH 密码，或者选一个私钥文件' };
  const o = { ...opts, host, user, sshPort };

  log(`正在登录 ${user}@${host}:${sshPort} …`);
  let c;
  try {
    c = await connect(o, log);
  } catch (e) {
    return { ok: false, message: friendlySshError(e, o) };
  }
  try {
    log('已登录，检查服务器环境…');
    const probe = await exec(c, `uname -m; id -u; command -v systemctl >/dev/null && echo has-systemd || echo no-systemd; /opt/remotedesk-frp/frps --version 2>/dev/null || echo no-frps; command -v sudo >/dev/null && echo has-sudo || echo no-sudo`);
    const [arch, uid, sysd, frpsVer, sudo] = probe.out.trim().split(/\r?\n/).map((s) => s.trim());
    if (sysd !== 'has-systemd') return { ok: false, message: '这台服务器没有 systemd，脚本装不了。请换常见的 Ubuntu / Debian / CentOS / Rocky / Alibaba Cloud Linux 系统' };

    // 不是 root：用 sudo（免密的直接用，要密码的把 SSH 密码交给 sudo）
    let prefix = '';
    let stdin = '';
    if (uid !== '0') {
      if (sudo !== 'has-sudo') return { ok: false, message: `用户 ${user} 不是 root，服务器上也没有 sudo：请用 root 登录` };
      const nopass = await exec(c, 'sudo -n true 2>/dev/null && echo ok');
      if (nopass.out.includes('ok')) {
        prefix = 'sudo -n ';
      } else if (!o.keyPath && o.password) {
        prefix = "sudo -S -p '' ";
        stdin = `${o.password}\n`;
      } else {
        return { ok: false, message: `用户 ${user} 用 sudo 要输密码：请改用 root 登录，或者用密码登录（会用同一个密码执行 sudo）` };
      }
      log(`用户 ${user} 不是 root，用 sudo 安装`);
    }

    const tmp = (await exec(c, 'mktemp -d /tmp/remotedesk-setup.XXXXXX')).out.trim();
    if (!tmp.startsWith('/tmp/remotedesk-setup.')) return { ok: false, message: '服务器上建不了临时目录（/tmp）' };
    const files = [[path.join(serverDir, 'remotedesk-server.sh'), `${tmp}/remotedesk-server.sh`, 0o755]];
    const archName = /^(x86_64|amd64)$/.test(arch) ? 'amd64' : /^(aarch64|arm64)$/.test(arch) ? 'arm64' : '';
    if (frpsVer !== FRP_VERSION && archName) {
      const tar = `frp_${FRP_VERSION}_linux_${archName}.tar.gz`;
      if (fs.existsSync(path.join(serverDir, tar))) files.push([path.join(serverDir, tar), `${tmp}/${tar}`, 0o644]);
    }
    log(files.length > 1 ? '上传安装脚本和中转程序（约 14 MB）…' : '上传安装脚本…');
    await upload(c, files);

    log('在服务器上安装中转服务…');
    let result = null;
    const run = await exec(c, `${prefix}bash ${tmp}/remotedesk-server.sh install --host ${host} --pc-name ${pcName()} --machine; rc=$?; rm -rf ${tmp}; exit $rc`, {
      stdin,
      onLine: (l) => {
        const m = /^RDRESULT (\{.*\})\s*$/.exec(l.trim());
        if (m) { try { result = JSON.parse(m[1]); } catch (e) { /* 下面按失败处理 */ } return; }
        if (/RD1:/.test(l)) return;  // 连接码里有口令，不显示在窗口里
        log(l);
      },
    });
    if (run.code !== 0 || !result) {
      const err = /错误：(.*)/.exec(run.out);
      if (/incorrect password|Sorry, try again/i.test(run.out)) return { ok: false, message: 'sudo 密码不对' };
      return { ok: false, message: err ? err[1].trim() : `安装没有完成（退出码 ${run.code}），看上面的记录` };
    }
    return { ok: true, ...result };
  } catch (e) {
    return { ok: false, message: friendlySshError(e, o) };
  } finally {
    c.end();
  }
}

module.exports = { setupServer, tcpReachable, pcName };
