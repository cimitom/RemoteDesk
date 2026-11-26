#!/bin/bash
# =============================================================================================
#  远程桌面 · 手机 App 重签名（在 Mac 上运行，用你自己的苹果开发者证书）
#
#  用法：
#    bash resign-ipa.sh -c 证书.p12 -p 描述文件.mobileprovision [-b 包名] [-i RemoteDesk-1.0.1-ios-arm64-unsigned.ipa]
#  参数：
#    -c  开发 / 发布证书（.p12），运行时会问证书密码（不会显示、不会保存）
#    -p  描述文件（.mobileprovision）：开发版或 Ad Hoc 版都可以；手机的 UDID 要在描述文件里
#    -b  App 的包名（Bundle ID）。描述文件是通配的（*）时可以随便起，比如 com.你的名字.remotedesk；
#        描述文件写死了包名时不用填，自动用描述文件里的
#    -i  未签名的安装包，默认是同目录下的 RemoteDesk-<版本>-ios-arm64-unsigned.ipa（有多个时取版本最新的）
#    -o  输出文件，默认是把文件名里的 unsigned 换成 signed，例如 RemoteDesk-1.0.1-ios-arm64-signed.ipa
#  签好后：用 Xcode（窗口 → 设备与模拟器，把 ipa 拖进去）、Apple Configurator 或爱思助手装到手机上。
#  App 不需要任何特殊权限（推送、iCloud 等都不用），普通的开发证书 + 描述文件就能签。
# =============================================================================================
set -e

IN=""; CERT=""; PROF=""; BUNDLE=""; OUT=""
HERE="$(cd "$(dirname "$0")" && pwd)"
while getopts "i:c:p:b:o:h" opt; do
  case $opt in
    i) IN="$OPTARG" ;;
    c) CERT="$OPTARG" ;;
    p) PROF="$OPTARG" ;;
    b) BUNDLE="$OPTARG" ;;
    o) OUT="$OPTARG" ;;
    *) sed -n '2,18p' "$0" | sed 's/^# \{0,1\}//'; exit 1 ;;
  esac
done
if [ -z "$IN" ]; then
  IN=$(ls "$HERE"/RemoteDesk-*-unsigned.ipa "$HERE"/RemoteDesk-unsigned.ipa 2>/dev/null | sort -V | tail -1)
  IN="${IN:-$HERE/RemoteDesk-unsigned.ipa}"
fi
if [ -z "$OUT" ]; then
  b=$(basename "$IN")
  case "$b" in
    *unsigned*) OUT="${b/unsigned/signed}" ;;
    *) OUT="${b%.ipa}-signed.ipa" ;;
  esac
fi
abs() { case "$1" in /*) echo "$1" ;; *) echo "$PWD/$1" ;; esac; }
IN=$(abs "$IN"); OUT=$(abs "$OUT"); [ -z "$CERT" ] || CERT=$(abs "$CERT"); [ -z "$PROF" ] || PROF=$(abs "$PROF")
die() { echo "错误：$*" >&2; exit 1; }
[ "$(uname)" = "Darwin" ] || die "这个脚本要在 Mac 上运行（Windows 上可以用爱思助手的“IPA 签名”或 Sideloadly，见《部署说明》）"
[ -f "$IN" ] || die "找不到安装包：$IN"
[ -f "$CERT" ] || die "用 -c 指定证书文件（.p12）"
[ -f "$PROF" ] || die "用 -p 指定描述文件（.mobileprovision）"

WORK=$(mktemp -d)
KC="$WORK/sign.keychain-db"
KCPASS=$(head -c 16 /dev/urandom | od -An -tx1 | tr -d ' \n')
cleanup() {
  security delete-keychain "$KC" >/dev/null 2>&1 || true
  rm -rf "$WORK"
}
trap cleanup EXIT

# 描述文件
security cms -D -i "$PROF" > "$WORK/prof.plist" || die "描述文件读不了"
pb() { /usr/libexec/PlistBuddy -c "Print :$1" "$WORK/prof.plist" 2>/dev/null; }
TEAM=$(pb Entitlements:com.apple.developer.team-identifier)
APPID=$(pb Entitlements:application-identifier)
TASK_ALLOW=$(pb Entitlements:get-task-allow || echo false)
PROF_BUNDLE="${APPID#"$TEAM".}"
if [ "$PROF_BUNDLE" = "*" ] || [[ "$PROF_BUNDLE" == *"*" ]]; then
  [ -n "$BUNDLE" ] || BUNDLE="com.remotedesk.iphone"
  [[ "$PROF_BUNDLE" == "*" || "$BUNDLE" == ${PROF_BUNDLE%\*}* ]] || die "包名 $BUNDLE 和描述文件的 $PROF_BUNDLE 对不上"
else
  [ -z "$BUNDLE" ] || [ "$BUNDLE" = "$PROF_BUNDLE" ] || die "描述文件只能签 $PROF_BUNDLE，不能用 -b $BUNDLE"
  BUNDLE="$PROF_BUNDLE"
fi
echo "团队：$TEAM    包名：$BUNDLE"

# 证书：导入一个临时钥匙串，签完就删
read -r -s -p "证书（.p12）密码：" P12PASS; echo
security create-keychain -p "$KCPASS" "$KC"
security set-keychain-settings "$KC"
security unlock-keychain -p "$KCPASS" "$KC"
security import "$CERT" -k "$KC" -P "$P12PASS" -T /usr/bin/codesign >/dev/null || die "证书导入失败（密码不对？）"
unset P12PASS
security set-key-partition-list -S apple-tool:,apple: -s -k "$KCPASS" "$KC" >/dev/null
security list-keychains -d user -s "$KC" $(security list-keychains -d user | tr -d '"')
ID=$(security find-identity -v -p codesigning "$KC" | awk 'NR==1{print $2}')
[ -n "$ID" ] || die "证书里没有可用的签名身份"

# 解包、改包名、签名
mkdir -p "$WORK/x"
(cd "$WORK/x" && unzip -q "$IN")
APP=$(ls -d "$WORK"/x/Payload/*.app | head -n 1)
/usr/libexec/PlistBuddy -c "Set :CFBundleIdentifier $BUNDLE" "$APP/Info.plist"
cp "$PROF" "$APP/embedded.mobileprovision"
cat > "$WORK/ent.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>application-identifier</key><string>$TEAM.$BUNDLE</string>
<key>com.apple.developer.team-identifier</key><string>$TEAM</string>
<key>get-task-allow</key><$TASK_ALLOW/>
<key>keychain-access-groups</key><array><string>$TEAM.$BUNDLE</string></array>
</dict></plist>
PLIST
for f in "$APP"/Frameworks/*.framework "$APP"/Frameworks/*.dylib; do
  [ -e "$f" ] && codesign -f -s "$ID" --keychain "$KC" "$f"
done
codesign -f -s "$ID" --keychain "$KC" --entitlements "$WORK/ent.plist" --generate-entitlement-der "$APP"
codesign --verify --deep --strict "$APP" || die "签名校验没通过"
(cd "$WORK/x" && zip -qry "$OUT" Payload)
echo "签好了：$OUT"
