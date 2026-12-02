# 非交互安装验证

`install.sh` 支持在 Debian / Ubuntu（Linux amd64）上通过环境变量执行无人值守安装（`XUI_NONINTERACTIVE=1` 或非 TTY 标准输入），自动生成随机凭据并写入 `/etc/x-ui/install-result.env`（权限 `0600`）。

- 容器冒烟脚本：[`test/smoke-noninteractive.sh`](test/smoke-noninteractive.sh)

常用环境变量（均可选）：
`XUI_USERNAME`、`XUI_PASSWORD`、`XUI_PANEL_PORT`、`XUI_WEB_BASE_PATH`、`XUI_SSL_MODE`（`none`|`ip`|`domain`）、`XUI_DOMAIN`、`XUI_ACME_EMAIL`、`XUI_ACME_HTTP_PORT`、`XUI_SSL_IPV6`、`XUI_SERVER_IP`、`XUI_DB_TYPE`（`sqlite`|`postgres`）、`XUI_DB_DSN`。
