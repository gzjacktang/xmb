# XMB

XMB 是面向个人多机场景的**轻量多节点 [Xray-core](https://github.com/XTLS/Xray-core) 编排面板**，采用「**单主控面板 + 轻量 `xmb-agent` 反向 WSS 集群**」架构，与原有单机仓库 `gzjacktang/3x-ui` 完全隔离、互不覆盖。

主控本机作为受保护的本地节点（`mode = local`）统一纳入节点列表管理；被控节点仅部署静态单二进制 `xmb-agent`（独立使用 `/usr/local/xmb-agent`、`/etc/xmb-agent` 与 `xmb-agent.service`），通过主控现有 HTTPS 端口主动建立反向 WSS 长连接，被控端零监听管理端口，断网期间本地 Xray 自治运行。

面板仅提供**简体中文**界面，采用 Komari 风格的毛玻璃（Glassmorphism）设计（默认浅色，支持深色切换），专注代理节点、流量配额与订阅编排，**不包含 CPU / 内存 / 硬盘等主机探针监控**。

> [!IMPORTANT]
> 本项目仅供个人学习与研究使用，请勿用于任何违法违规用途。

## 核心特性

- **统一节点模型**：主控本机与远端 `xmb-agent` 节点共享统一的节点卡片、角色标记（落地 / 中转 / 混合）、地区国旗、月度流量额度与同步状态追踪。
- **主流协议与传输**：支持 VLESS、VMess、Trojan、Shadowsocks（含 2022）、Hysteria2 入站，搭配 TCP、WebSocket、gRPC、HTTPUpgrade、XHTTP（SplitHTTP）以及 TLS / REALITY（支持一键生成 X25519 密钥对）。
- **跨节点全局用户与订阅**：单个用户自动持有统一 UUID、密码与 `SubID`，可同时挂载到任意多台节点的入站；Agent 按 `(nodeGuid, sampleUuid)` 两阶段幂等上报流量，跨节点合并配额、到期时间与全局 `limitIp` 在线限制。
- **聚合订阅分发**：复用主控端口提供 `GET /s/:subId` 订阅接口，附带 `Subscription-Userinfo` 流量与到期响应头，并支持二维码与单节点分享链接一键复制。
- **v2 演进路线**（详见 [`design/v2/PLAN.md`](design/v2/PLAN.md) 与 [`design/v2/P0.md`](design/v2/P0.md)）：
  - **P1（已完成）**：裁剪冗余功能、Agent 协议 v2、主控本机节点化、Tailwind CSS v4 + Radix UI 新面板。
  - **P2**：按节点独立配置出站与分流路由（如 SOCKS5 / WARP AI 域名分流）、节点本机视角 REALITY 目标探测、实时日志与远程 Xray 升级。
  - **P3**：基于 `nftables`（`inet xmb` 表）的节点防火墙管理与 60 秒断连/超时自动回滚防锁死机制。
  - **P4**：中转到落地的 `dokodemo-door` 端口转发、React Flow 拓扑画布拖线建转发、中转线路 TCPing 延迟火柴条与订阅自动展开。
  - **P5**：节点月度配额定时重置、面板实时告警流打磨与 `v2.0.0` 正式版发布。

## 支持平台

- **仅支持 Linux `amd64`（x86_64），操作系统仅支持 Debian / Ubuntu**。
- 不支持其他架构、其他发行版、Windows 或 Docker 部署，安装脚本在非目标环境会直接退出。

## 快速开始

### 1. 安装或升级主控面板

正式稳定版与开发版（`dev-latest`）安装包均附带 `.sha256` 校验文件，校验通过后才会替换程序并执行数据库迁移：

```bash
# 安装 / 升级最新正式稳定版
bash <(curl -Ls https://raw.githubusercontent.com/gzjacktang/xmb/main/install.sh)

# 安装 / 升级主分支开发版（dev-latest）
bash <(curl -Ls https://raw.githubusercontent.com/gzjacktang/xmb/main/install.sh) dev

# 无人值守安装
XUI_NONINTERACTIVE=1 bash <(curl -Ls https://raw.githubusercontent.com/gzjacktang/xmb/main/install.sh)
```

安装完成后可执行 `x-ui` 打开终端管理菜单；全新安装的随机管理员凭据保存在 `/etc/x-ui/install-result.env`。

### 2. 接入 `xmb-agent` 被控节点

1. 登录主控面板（强烈建议先在「系统设置 → 面板与网络」配置域名与 TLS 证书）。
2. 进入「节点 → 新增节点」，填写名称、角色（落地 / 中转）与地区代码，点击保存。
3. 复制弹出的一键安装命令，在目标 Debian / Ubuntu 服务器上以 `root` 执行：

```bash
curl -fsSL https://raw.githubusercontent.com/gzjacktang/xmb/main/install-agent.sh | sudo bash -s -- \
  --master 'wss://panel.example.com:2053/xmb-agent/ws' \
  --token 'xmbt_...' \
  --pin '<SHA256_BASE64>'
```

节点上线后即可进入节点详情创建入站，并在「用户」页勾选挂载、复制订阅地址。

## 存储配置

默认使用 SQLite（`/etc/x-ui/x-ui.db`）。如需切换 PostgreSQL，设置环境变量：

```bash
XUI_DB_TYPE=postgres
XUI_DB_DSN=postgres://xui:password@127.0.0.1:5432/xui?sslmode=disable
```

## 文档与本地开发

- [v2 产品规划与决策记录](design/v2/PLAN.md)
- [v2 界面设计规范](design/v2/UI.md)
- [v2 技术设计与分期清单](design/v2/P0.md)
- [后端架构与请求生命周期](design/architecture.md)
- [v1 集群架构归档](CLUSTER_DESIGN.md)
- [历史升级记录归档](design/archive/UPGRADE_PROGRESS.md)
- [AI 协作与开发规范](AGENTS.md)

本地构建与静态检查（完整测试套件由 GitHub Actions CI 执行）：

```bash
cd frontend && npm ci && npm run lint && npm run typecheck && npm test && npm run build
cd .. && go vet ./... && go build ./...
```

## 许可证

本项目基于 GPL-3.0 许可证开源。Xray-core 及其他第三方依赖遵循其各自许可证。
