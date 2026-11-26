// 打安装包前：把远程服务（Apollo 官方安装器 + 我们改过的文件）放进 resources/apollo
//   resources/apollo/Apollo-Setup.exe          官方 Apollo 安装器（装驱动、服务、防火墙规则）
//   resources/apollo/overlay/sunshine.exe      我们编译的 Apollo（切换窗口、转屏不重连、电源、原屏幕…）
//   resources/apollo/overlay/assets/web/       中文管理网页
//   resources/apollo/overlay/tools/remotedesk-helper.exe
// 来源目录可以用环境变量覆盖：APOLLO_INSTALLER、APOLLO_BUILD、APOLLO_TOOLS
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const repo = path.join(root, '..');
const installer = process.env.APOLLO_INSTALLER || path.join(repo, 'downloads', 'apollo-0.4.6', 'Apollo-0.4.6.exe');
const build = process.env.APOLLO_BUILD || path.join(repo, 'apollo', 'build');
const tools = process.env.APOLLO_TOOLS || path.join(repo, 'apollo', 'tools');
const out = path.join(root, 'resources', 'apollo');

function must(p) {
  if (!fs.existsSync(p)) {
    console.error(`缺少文件：${p}`);
    process.exit(1);
  }
  return p;
}

fs.rmSync(path.join(out, 'overlay'), { recursive: true, force: true });
fs.mkdirSync(path.join(out, 'overlay', 'tools'), { recursive: true });
fs.copyFileSync(must(installer), path.join(out, 'Apollo-Setup.exe'));
fs.copyFileSync(must(path.join(build, 'sunshine.exe')), path.join(out, 'overlay', 'sunshine.exe'));
fs.cpSync(must(path.join(build, 'assets', 'web')), path.join(out, 'overlay', 'assets', 'web'), { recursive: true });
fs.copyFileSync(must(path.join(tools, 'remotedesk-helper.exe')), path.join(out, 'overlay', 'tools', 'remotedesk-helper.exe'));

// 一键配置服务器用：服务器脚本和 frp 服务端压缩包（SSH 上传到用户自己的服务器）
const serverSrc = process.env.SERVER_DIR || path.join(repo, 'release', '1-服务器');
const serverOut = path.join(root, 'resources', 'server');
fs.rmSync(serverOut, { recursive: true, force: true });
fs.mkdirSync(serverOut, { recursive: true });
for (const f of ['remotedesk-server.sh', 'frp_0.71.1_linux_amd64.tar.gz', 'frp_0.71.1_linux_arm64.tar.gz', 'frp-LICENSE.txt']) {
  // 脚本要在 Linux 上跑：换行统一成 LF
  if (f.endsWith('.sh')) fs.writeFileSync(path.join(serverOut, f), fs.readFileSync(must(path.join(serverSrc, f)), 'utf8').replace(/\r\n/g, '\n'));
  else fs.copyFileSync(must(path.join(serverSrc, f)), path.join(serverOut, f));
}

// 发布包里不能有开发者自己的东西
const forbidden = ['remotelog.key', 'frpc-remotedesk.toml', 'frpc-remotedesk-quic.toml', 'relay.json'];
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
const bad = walk(path.join(root, 'resources')).filter((f) => forbidden.includes(path.basename(f)));
if (bad.length) {
  console.error(`resources 里有不能发布的文件：\n${bad.join('\n')}`);
  process.exit(1);
}
console.log('resources/apollo、resources/server 已准备好');
