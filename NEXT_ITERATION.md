# XMB 下一版（v2）交接入口

> 更新：2026-12-02。v1.1 小修计划已经并入 v2 重构，不单独发版。

## 一、项目状态与硬性约束

- **本地路径**：`/Users/wl/Documents/xmb`。严禁读取或修改旧目录 `/Users/wl/Desktop/ai修图/3x-ui-lite`。
- **远程仓库**：`https://github.com/gzjacktang/xmb`。`main`、`v1.0.0`、`dev-latest` 都已发布，CI 全绿。
- **AI 协作规则**：以根目录 [AGENTS.md](./AGENTS.md) 为准，Gemini / Antigravity 会自动加载；`CLAUDE.md` 和 `GEMINI.md` 只是指向它的入口。

## 二、v2 设计文档（必读，按顺序）

1. [design/v2/PLAN.md](./design/v2/PLAN.md)：产品定位、功能模块、**决策记录**
2. [design/v2/UI.md](./design/v2/UI.md)：新面板设计（视觉参考 Komari，不做探针功能）
3. [design/v2/P0.md](./design/v2/P0.md)：技术设计，包括删除清单、数据模型、Agent 协议 v2、防火墙、前端骨架、分期任务和验收标准

## 三、v1 已登记的需求在 v2 中的位置

| v1 需求 | v2 中的位置 |
|---|---|
| #1 按节点独立配置出站与分流路由（如 SOCKS5 AI 分流） | PLAN M2 / P0 3.3、5.1 / P2 |
| #2 REALITY 目标扫描改由远端节点本机执行 | PLAN M3 / P0 4.2 `scan_reality` / P2 |

## 四、开工状态

- **P1 已全部完成**（2026-12-03）：遗留模块分批清理、Agent 协议 v2（移除探针指标）、主控本机节点化（`mode = local`）与 `nodes` 扩列、仅保留简体中文翻译、Tailwind CSS v4 + Radix UI 毛玻璃新面板（含登录/2FA、总览、节点与入站编排、用户与订阅、设置）均已落地并通过本地全套门禁。
- **下一步**：从 [design/v2/P0.md](./design/v2/P0.md) 第 8 节的 **P2（节点详情：按节点独立出站与分流路由、节点侧 REALITY 探测、实时日志与远程 Xray 升级）** 开始施工。

## 五、执行方式

按 P0 第 8 节的分期顺序执行，每期结束都要满足 AGENTS.md 里的完成标准，然后发 `v2.0.0-alpha.N`。新需求先追加到 PLAN.md 的决策记录，再动代码。
