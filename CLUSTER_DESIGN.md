# XMB（单主控 + 轻量 Agent 集群版）设计方案

> [!NOTE]
> 本文是 **v1** 的集群设计，仍然是 Agent 架构的基础说明。v2 重构见 [design/v2/PLAN.md](./design/v2/PLAN.md) 和 [design/v2/P0.md](./design/v2/P0.md)，两者冲突时以 v2 文档为准。

基线：从 `3x-ui-lite` `v3.6.6`（`ff200d44b`）独立分支初始化，仓库地址 `https://github.com/gzjacktang/xmb`，本地目录 `/Users/wl/Desktop/ai修图/xmb`。与原有单机项目 `3x-ui-lite`（`gzjacktang/3x-ui`）完全隔离，互不覆盖。

## 一、已确认需求边界

1. **部署形态**：仅在 **1 台主控机** 部署 Web 面板（主控机自身也继续运行本地 Xray，作为默认本机节点 `node_id = NULL`）；其余 **10–50 台被控节点** 不安装面板，仅安装极简无状态的 Go 守护进程 `xmb-agent` + `xray-linux-amd64`。
2. **连接方向**：走公网，由 **被控节点 Agent 主动外连主控**（WSS 反向长连接复用主控 HTTPS 端口，被控节点无需开放任何管理端口）。
3. **多节点共享用户与合并计费**：同一个客户端（`clients` + `client_inbounds`）可同时挂载到多台节点的入站上，流量、到期时间、在线 IP 限制跨所有节点合并计算。
4. **极简轻量订阅**：不恢复原版臃肿的独立订阅端口与复杂模板引擎；直接在主控现有 HTTPS 端口挂载单一只读路由 `GET /<subPath>/<subId>`，输出 Base64 编码的标准节点 URI 列表并附带 `Subscription-Userinfo` 流量/到期响应头，同时保留面板内一键复制全节点链接。
5. **安装目录隔离**：被控节点仅使用 `/usr/local/xmb-agent`、`/etc/xmb-agent` 与 `xmb-agent.service`，不触碰 `/usr/local/x-ui` 或 `/etc/x-ui`。
6. **测试规范**：遵循仓库约定，不在本机执行全量 `go test`（本机仅做 `go build` / `go vet` / `go test -c` 静态编译校验，完整测试交由 GitHub Actions CI 运行），新增/修改代码不使用 `//` 行注释。

## 二、现有可复用底座

- 数据模型已具备：`nodes`、`inbounds.node_id`、`clients`、`client_inbounds`、`node_client_traffics`、`node_client_ips`、`xray_traffic_receipts`。
- 服务层已具备：`port_conflict.go` 按 `NodeID` 隔离端口冲突与 `n<ID>-` 标签前缀；`internal/web/runtime` 抽象了 `Runtime` 接口与 `Manager`；前端 `share-links.ts` 支持按节点地址生成分享链接。

## 三、核心架构设计

1. **反向隧道（复用主控 HTTPS 端口，0 额外端口）**
   - Agent 通过 `wss://<主控地址>:<面板端口>/<agentPath>/ws` 主动连接主控，使用每节点唯一随机 `Bearer <NodeToken>` 鉴权（支持可选主控证书 SHA-256 指纹固定）。
   - 单条 WSS 连接双向复用：主控下发 RPC 指令（全量/增量配置同步、热增删入站与用户、重启 Xray、踢下线超限 IP、切换 Xray 版本），Agent 定时上报心跳、两阶段流量样本与在线 IP 快照。
2. **节点离线自治**
   - Agent 接收配置后先做 `xray run -test` 与端口占用预检，通过后原子落盘 `/etc/xmb-agent/config.json` 并应用到本机 `127.0.0.1` Xray gRPC API。主控重启或公网短暂中断不影响节点继续承载代理流量，重连后按 `configRev` 自动收敛。
3. **两阶段幂等流量汇总**
   - Agent 采集本机 Xray 增量生成 `(nodeGuid, sampleUuid)` 上报并暂存内存，主控写入 `inbounds`、`client_traffics` 与 `xray_traffic_receipts` 提交成功后回传 `TrafficAck(sampleUuid)`，Agent 收到确认后再清除暂存增量。
   - 客户端超额或到期时，主控并发通知所有关联在线节点即时移除用户并清理残留会话，离线节点标记 `configDirty` 待重连补推。
4. **跨节点全局 IP 限制与内联证书**
   - 主控汇总各节点每 10 秒上报的在线 IP，超出客户端 `limitIp` 时向对应节点 Agent 下发应用层临时断开（可选联动本地 `nftables`/`fail2ban`）。
   - 远程节点 TLS 入站优先使用 Xray 原生内联 PEM 证书数组（或由配置包自动下发），免去跨机手动上传证书文件。

## 四、分阶段实施计划

- **第 0 期（仓库与品牌隔离）** ✅ 已完成：更新 `xmb` 仓库内的安装/升级脚本默认仓库名、构建工作流与说明文档，确保与 `gzjacktang/3x-ui` 完全解耦。
- **第 1 期（Agent 守护进程 + 反向隧道 + 节点管理页）** ✅ 已完成：实现 `cmd/xmb-agent`、`install-agent.sh`、主控 WSS Hub、`AgentRuntime`，恢复精简「节点管理」页面及入站表单「所属节点」选择。
- **第 2 期（多机流量收据汇总 + 全局配额停用 + 极简订阅）** ✅ 已完成：打通 Agent 两阶段流量上报确认、跨机到期/超额自动停用续期，以及 `GET /s/:subId` Base64 极简订阅路由与前端复制/二维码入口。
- **第 3 期（全局 IP 限制执法 + 远程 Xray 版本升级 + 双产物发布）** ✅ 已完成：打通跨节点 `limitIp` 执法、远程一键升级节点 Xray-core 版本，GitHub Actions 同时构建发布主控包与 `xmb-agent-linux-amd64.tar.gz`。
