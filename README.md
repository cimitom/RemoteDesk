# 远程桌面 RemoteDesk

用 iPhone 远程查看和操作自己的 Windows 电脑：

- **在家**：手机和电脑连同一个 Wi-Fi 就能用。
- **在外面**（4G/5G、别人家的 Wi-Fi）：通过**你自己的云服务器**中转连回家里的电脑。在电脑端填上服务器的 IP 和密码，点“一键配置”就能装好。
- **加手机**：电脑端显示二维码，手机一扫就自动添加、配对、连接。

这套软件不依赖任何第三方服务器，所有东西都由你自己部署、自己掌控。

```
 iPhone（远程桌面 App）
    │  在家：局域网直连
    │  在外面：手机 ──→ 你的云服务器（中转） ←── 家里的电脑主动连上去
    ▼
 Windows 电脑（远程桌面电脑端 + 远程服务）
```

## 下载和使用

到 [Releases](../../releases) 下载最新的 `RemoteDesk-Release-*.zip`（里面是全部安装文件），然后照着 **[部署说明](docs/部署说明.md)** 一步步做：

1. **电脑**：运行安装包。远程服务会一起装好，然后按“快速开始”设置管理账号。
2. **外网中转**（只在外面用才需要）：在电脑端“外网中转”页填上服务器 IP、用户名和密码，点“**一键配置**”；再按提示在云控制台的安全组里放行端口。
3. **手机**：用你自己的苹果证书给 IPA 签名后安装（iOS 15+）。没有上架 App Store。
4. **扫码**：电脑端“设备与配对 → 显示二维码”，用手机扫一下。

Releases 里也单独提供了电脑端安装包、未签名的 IPA 和服务器脚本。

## 需要准备

- Windows 10 / 11（64 位）电脑，NVIDIA、AMD、Intel 显卡都可以。
- iPhone（iOS 15 及以上），加一份苹果开发者证书（`.p12` + `.mobileprovision`）用来签名。
- （可选）一台有公网 IP 的 Linux 云服务器，1 核 1G 就够，用来在外面连接。

## 仓库里有什么

| 目录 | 内容 |
|---|---|
| `desktop/` | 电脑端（Electron）：状态、外网中转、一键配置服务器、扫码添加手机、设备、文件互传、设置、日志；以及安装程序脚本 |
| `server/` | `remotedesk-server.sh`：在 Linux 服务器上装中转（frp 服务端）的脚本。电脑端的“一键配置”就是自动上传并运行它 |
| `ios/` | `resign-ipa.sh`：在 Mac 上用你自己的证书给 IPA 签名 |
| `patches/` | 手机 App 和远程服务的修改：基于开源项目 [moonlight-ios](https://github.com/moonlight-stream/moonlight-ios) 和 [Apollo](https://github.com/ClassicOldSong/Apollo) 的补丁，以及还原和编译方法 |
| `docs/` | 部署说明 |

## 自己编译

**电脑端安装包**（Windows，Node.js 20+）：

```bash
cd desktop
npm install
npm run dist        # 输出 dist/RemoteDesk-Setup-<版本>.exe
```

打包前需要准备这些文件。仓库里不放二进制文件，路径可以用环境变量改，见 `desktop/scripts/prepare-resources.js`：

- `desktop/resources/relay/frpc.exe`：[frp](https://github.com/fatedier/frp/releases) 0.71.1 的 Windows 客户端。
- `desktop/resources/relay/remotedesk-quic-relay.exe`：由 `desktop/tools/quic-relay.cpp` 编译，编译命令写在文件开头。
- 官方 Apollo 0.4.6 安装器，以及按 `patches/` 编译出的 `sunshine.exe`、网页文件和 `remotedesk-helper.exe`。
- 一键配置用的服务器文件：把 frp 0.71.1 的 `linux_amd64`、`linux_arm64` 压缩包和 frp 的 LICENSE（改名为 `frp-LICENSE.txt`）放进仓库的 `server/` 目录，打包时设置环境变量 `SERVER_DIR` 指向 `server/`。

**手机 App 和远程服务**：见 [patches/README.md](patches/README.md)。

## 开源许可

- 本仓库以 [GPLv3](LICENSE) 发布。
- 手机 App 基于 [moonlight-ios](https://github.com/moonlight-stream/moonlight-ios)（GPLv3），远程服务基于 [Apollo](https://github.com/ClassicOldSong/Apollo) / [Sunshine](https://github.com/LizardByte/Sunshine)（GPLv3）。
- 外网中转使用 [frp](https://github.com/fatedier/frp)（Apache-2.0）。
