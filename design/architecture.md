# XMB 架构速览

XMB 是面向 Debian/Ubuntu（Linux amd64）的轻量多节点 Xray 集群控制面板，由单主控面板（`x-ui`）与多个被控节点守护进程（`xmb-agent`）组成。主控与被控节点在路径、systemd 服务和数据库上完全隔离。

## 1. 运行时形态

- **主控进程（`main.go`）**：Go + Gin + GORM（SQLite 默认，可选 PostgreSQL），内嵌 Vite 构建产物（`internal/web/dist/`）和简体中文翻译（`internal/web/translation/zh-CN.json`），管理本机 Xray 子进程并通过 WebSocket（`/xmb-agent/ws`）接受被控节点外连。
- **被控节点（`cmd/xmb-agent/`）**：纯静态编译守护进程，独立使用 `/usr/local/xmb-agent`、`/etc/xmb-agent` 与 `xmb-agent.service`，主动通过 WSS 连接主控上报心跳与流量增量，并接收配置同步与按入站/客户端的增量 RPC。

## 2. 请求与同步链路

### 面板 HTTP API
前端访问 `/panel/api/*`，经会话或 Bearer API Token 鉴权及 CSRF 中间件后分发至控制器：
- `internal/web/controller/node.go`：节点管理、Agent 安装命令、Token 轮换、配置同步、Xray 升级
- `internal/web/controller/inbound.go`：入站增删改查、REALITY 密钥与远端探测
- `internal/web/controller/client.go`：全局客户端管理、流量配额与到期时间、订阅信息
- `internal/web/controller/setting.go` / `xray_setting.go` / `server.go`：面板设置、Xray 配置、证书与备份
- `internal/web/controller/sub_controller.go`：客户端统一订阅下发（`/<subPath>/<subId>`）

### Agent 集群协议
- 协议定义：`internal/agentproto/`（`ProtocolVersion = 2`）
- 主控连接池：`internal/web/agenthub/` 与 `internal/web/controller/agent_ws.go`
- 运行时抽象：`internal/web/runtime/`（主控本机节点走 `Local`，远端被控节点走 `AgentRuntime`）
- 节点收敛与流量去重：`internal/web/service/node_agent.go`（`config_rev` / `applied_rev` 幂等收敛，`SampleUUID` 两阶段确认防重计）

## 3. 后台任务

`internal/web/web.go` 注册的定时任务：

| 周期 | 职责 |
|---|---|
| 1 秒 | 检查本机 Xray 运行状态 |
| 5 秒 | 采集本机 Xray 流量并推送脏配置到在线 Agent |
| 10 秒 | 扫描客户端连接 IP 日志并执行限流检查 |
| 30 秒 | 应用挂起的本机 Xray 重启 |
| 10 分钟 | 清理过期 Xray 访问日志 |
| 每小时 / 每日 / 每周 / 每月 | WARP IP 刷新与客户端周期流量重置 |

## 4. 前端与类型契约

- `tools/openapigen` 从 Go 结构体生成 `frontend/src/generated/`（TypeScript 类型与 Zod schema）。
- `frontend/` 构建输出至 `internal/web/dist/`：`login.html`（登录与 2FA）与 `index.html`（主控面板）。

## 5. 按症状定位文件

| 症状 | 优先排查路径 |
|---|---|
| Agent 无法上线或频繁断连 | `internal/web/controller/agent_ws.go`、`internal/web/agenthub/hub.go`、`cmd/xmb-agent/client.go` |
| 节点配置未生效或 `configDirty` 不消除 | `internal/web/service/node_agent.go`、`internal/web/runtime/agent.go`、`cmd/xmb-agent/supervisor.go` |
| 流量统计异常或配额未停用 | `internal/web/service/inbound.go`、`internal/web/service/node_agent.go`、`internal/web/job/xray_traffic_job.go` |
| 订阅链接缺失或地址不对 | `internal/web/service/sub_service.go`、`frontend/src/lib/xray/` |
| 入站端口冲突校验误报 | `internal/web/service/port_conflict.go` |
