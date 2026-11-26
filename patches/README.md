# 源码说明

远程桌面的手机 App 和远程服务基于 GPLv3 开源项目修改。按照 GPLv3 的要求，修改后的源码以补丁的形式放在这里。

| 补丁 | 上游项目 | 基于的版本（commit） |
|---|---|---|
| `apollo.patch` | https://github.com/ClassicOldSong/Apollo | `adc5c5a0bd80831ce495434bb16aee2cd4175fb8` |
| `moonlight-ios.patch` | https://github.com/moonlight-stream/moonlight-ios | `02dc9780496eeeac6d01c8bbdccb8b6fe71ef28a` |
| `moonlight-common-c.patch` | https://github.com/ClassicOldSong/moonlight-common-c（`moonlight-ios` 的子模块 `moonlight-common/moonlight-common-c`） | `f900dd4767759c7b9d0e93bcea666b55c69ea62f` |

## 还原源码

```bash
git clone --recursive https://github.com/ClassicOldSong/Apollo.git && cd Apollo
git checkout adc5c5a0bd80831ce495434bb16aee2cd4175fb8 && git submodule update --init --recursive
git apply ../apollo.patch
cd ..

git clone --recursive https://github.com/moonlight-stream/moonlight-ios.git && cd moonlight-ios
git checkout 02dc9780496eeeac6d01c8bbdccb8b6fe71ef28a && git submodule update --init --recursive
git -C moonlight-common/moonlight-common-c remote add apollo https://github.com/ClassicOldSong/moonlight-common-c.git
git -C moonlight-common/moonlight-common-c fetch apollo
git -C moonlight-common/moonlight-common-c checkout f900dd4767759c7b9d0e93bcea666b55c69ea62f
git apply ../moonlight-ios.patch
git -C moonlight-common/moonlight-common-c apply ../../../moonlight-common-c.patch
```

## 编译要点

**Apollo（远程服务）**
- 按 Apollo / Sunshine 的 Windows 编译文档，用 MSYS2 UCRT64 环境编译。
- `tools/remotedesk-helper.cpp` 是远程桌面助手，用下面的命令单独编译：

  ```bash
  g++ -O2 -municode -static -o remotedesk-helper.exe remotedesk-helper.cpp \
    -luser32 -lole32 -loleaut32 -lshell32 -luuid -lwindowscodecs -lgdi32
  ```

**手机 App**
- 先运行 `python BuildScripts/add_remotedesk_files.py`，把 `Limelight/RemoteDesk` 下的文件登记进 Xcode 工程。
- 再用 Xcode 打开 `Moonlight.xcodeproj` 编译。
- 远程日志默认关闭：源码里的日志口令是占位符，不会上传任何日志。

**电脑端界面程序和服务器脚本**

电脑端界面程序（Electron）、服务器脚本、签名脚本是另外编写的，源码就在本仓库的 `desktop/`、`server/`、`ios/` 目录，同样以 GPLv3 发布。
