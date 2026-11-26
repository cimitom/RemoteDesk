// 远程桌面专用的 UDP 直连转发器（只给远程桌面的 frpc 用）
//
// 电脑开着 Clash 之类的全局代理（TUN 模式）时，所有流量默认先绕代理节点。frpc 的 QUIC 模式不能绑定网卡，
// 所以让 frpc 连本机 127.0.0.1:<监听端口>，由这里从指定网卡的 IP 发往中转服务器。
// Windows 默认“强主机”发送模式：源地址绑定在哪块网卡，包就只从哪块网卡出去，不进 TUN。
// 只有远程桌面这一路走直连；其他程序仍按原来的方式走代理。
// 电脑端“外网中转 → 连接选项 → 绕过本机代理直连服务器”打开时才会用到它。
//
// 用法：remotedesk-quic-relay.exe <监听端口> <服务器 IP> <服务器端口> <本机网卡 IP>
// 任何一边出错就退出（返回非 0），由启动脚本重新拉起。
//
// 编译（MSYS2 UCRT64）：g++ -O2 -static -o remotedesk-quic-relay.exe quic-relay.cpp -lws2_32

#include <winsock2.h>
#include <ws2tcpip.h>
#include <mstcpip.h>
#include <atomic>
#include <cstdio>
#include <cstdlib>
#include <thread>

#ifndef SIO_UDP_CONNRESET
#define SIO_UDP_CONNRESET _WSAIOW(IOC_VENDOR, 12)
#endif

static SOCKET g_local = INVALID_SOCKET;
static SOCKET g_remote = INVALID_SOCKET;
static std::atomic<bool> g_haveClient{false};
static sockaddr_in g_client;  // frpc 的本机地址（收到它的第一个包后才知道）
static CRITICAL_SECTION g_lock;

static void fail(const char* what) {
    fprintf(stderr, "relay: %s failed (%d)\n", what, WSAGetLastError());
    fflush(stderr);
    ExitProcess(1);
}

// UDP 收到 ICMP“端口不可达”后 Windows 会让下一次 recv 报 WSAECONNRESET，关掉这个行为
static void noConnReset(SOCKET s) {
    BOOL off = FALSE;
    DWORD ret = 0;
    WSAIoctl(s, SIO_UDP_CONNRESET, &off, sizeof(off), nullptr, 0, &ret, nullptr, nullptr);
}

static void bigBuffers(SOCKET s) {
    int sz = 4 * 1024 * 1024;
    setsockopt(s, SOL_SOCKET, SO_RCVBUF, (const char*)&sz, sizeof(sz));
    setsockopt(s, SOL_SOCKET, SO_SNDBUF, (const char*)&sz, sizeof(sz));
}

// 本机 frpc → 服务器
static void upstream() {
    static char buf[65536];
    for (;;) {
        sockaddr_in from{};
        int fl = sizeof(from);
        int n = recvfrom(g_local, buf, sizeof(buf), 0, (sockaddr*)&from, &fl);
        if (n == SOCKET_ERROR) {
            int e = WSAGetLastError();
            if (e == WSAEMSGSIZE || e == WSAECONNRESET) continue;
            fail("recv from frpc");
        }
        EnterCriticalSection(&g_lock);
        g_client = from;  // frpc 重启换了端口也能跟上
        LeaveCriticalSection(&g_lock);
        g_haveClient = true;
        if (send(g_remote, buf, n, 0) == SOCKET_ERROR) {
            int e = WSAGetLastError();
            if (e == WSAECONNRESET || e == WSAENOBUFS || e == WSAEWOULDBLOCK) continue;
            fail("send to server");
        }
    }
}

// 服务器 → 本机 frpc
static void downstream() {
    static char buf[65536];
    for (;;) {
        int n = recv(g_remote, buf, sizeof(buf), 0);
        if (n == SOCKET_ERROR) {
            int e = WSAGetLastError();
            if (e == WSAEMSGSIZE || e == WSAECONNRESET) continue;
            fail("recv from server");
        }
        if (!g_haveClient) continue;
        sockaddr_in to;
        EnterCriticalSection(&g_lock);
        to = g_client;
        LeaveCriticalSection(&g_lock);
        if (sendto(g_local, buf, n, 0, (sockaddr*)&to, sizeof(to)) == SOCKET_ERROR) {
            int e = WSAGetLastError();
            if (e == WSAECONNRESET || e == WSAENOBUFS || e == WSAEWOULDBLOCK) continue;
            fail("send to frpc");
        }
    }
}

int main(int argc, char** argv) {
    if (argc != 5) {
        fprintf(stderr, "usage: %s <listenPort> <serverIP> <serverPort> <bindIP>\n", argv[0]);
        return 2;
    }
    WSADATA wsa;
    if (WSAStartup(MAKEWORD(2, 2), &wsa) != 0) return 1;
    InitializeCriticalSection(&g_lock);

    sockaddr_in listenAddr{};
    listenAddr.sin_family = AF_INET;
    listenAddr.sin_port = htons((u_short)atoi(argv[1]));
    inet_pton(AF_INET, "127.0.0.1", &listenAddr.sin_addr);

    sockaddr_in server{};
    server.sin_family = AF_INET;
    server.sin_port = htons((u_short)atoi(argv[3]));
    if (inet_pton(AF_INET, argv[2], &server.sin_addr) != 1) fail("server ip");

    sockaddr_in bindAddr{};
    bindAddr.sin_family = AF_INET;
    bindAddr.sin_port = 0;
    if (inet_pton(AF_INET, argv[4], &bindAddr.sin_addr) != 1) fail("bind ip");

    g_local = socket(AF_INET, SOCK_DGRAM, IPPROTO_UDP);
    if (g_local == INVALID_SOCKET) fail("socket");
    BOOL excl = TRUE;
    setsockopt(g_local, SOL_SOCKET, SO_EXCLUSIVEADDRUSE, (const char*)&excl, sizeof(excl));
    if (bind(g_local, (sockaddr*)&listenAddr, sizeof(listenAddr)) == SOCKET_ERROR) fail("bind listen");

    g_remote = socket(AF_INET, SOCK_DGRAM, IPPROTO_UDP);
    if (g_remote == INVALID_SOCKET) fail("socket");
    if (bind(g_remote, (sockaddr*)&bindAddr, sizeof(bindAddr)) == SOCKET_ERROR) fail("bind nic");
    if (connect(g_remote, (sockaddr*)&server, sizeof(server)) == SOCKET_ERROR) fail("connect");

    noConnReset(g_local);
    noConnReset(g_remote);
    bigBuffers(g_local);
    bigBuffers(g_remote);

    printf("relay: 127.0.0.1:%s -> %s:%s via %s\n", argv[1], argv[2], argv[3], argv[4]);
    fflush(stdout);
    std::thread up(upstream);
    std::thread down(downstream);
    up.join();
    down.join();
    return 0;
}
