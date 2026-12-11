import { useCallback, useEffect, useState, type ChangeEvent } from 'react';
import * as OTPAuth from 'otpauth';
import QRCode from 'qrcode';
import {
  Copy,
  Download,
  KeyRound,
  Plus,
  RefreshCw,
  RotateCw,
  Save,
  Shield,
  Trash2,
  Upload,
} from 'lucide-react';
import { useAllSettings } from '@/api/queries/useAllSettings';
import { buildClientSubUrl } from '@/lib/clients/share-links';
import { AllSettingSchema } from '@/schemas/setting';
import { TotpCodeSchema } from '@/schemas/login';
import { ClipboardManager, HttpUtil, IntlUtil, PromiseUtil, RandomUtil } from '@/utils';
import { getMessage } from '@/utils/messageBus';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Modal } from '@/components/ui/dialog';
import { GlassCard, InnerTile } from '@/components/xmb/GlassCard';

interface ApiTokenRow {
  id: number;
  name: string;
  enabled: boolean;
  createdAt: number;
}

export default function SettingsPage() {
  const {
    allSetting,
    updateSetting,
    fetched,
    spinning,
    saveDisabled,
    saveAll,
    savePayload,
  } = useAllSettings();

  const [restarting, setRestarting] = useState(false);

  const [creds, setCreds] = useState({
    oldUsername: '',
    oldPassword: '',
    newUsername: '',
    newPassword: '',
    twoFactorCode: '',
  });
  const [updatingCreds, setUpdatingCreds] = useState(false);

  const [tfaModalOpen, setTfaModalOpen] = useState(false);
  const [tfaMode, setTfaMode] = useState<'enable' | 'disable'>('enable');
  const [tfaSecret, setTfaSecret] = useState('');
  const [tfaQrSvg, setTfaQrSvg] = useState('');
  const [tfaCode, setTfaCode] = useState('');

  const [tokens, setTokens] = useState<ApiTokenRow[]>([]);
  const [newTokenName, setNewTokenName] = useState('');
  const [createdTokenPlain, setCreatedTokenPlain] = useState('');
  const [geoUpdating, setGeoUpdating] = useState(false);

  const loadTokens = useCallback(async () => {
    const msg = await HttpUtil.get<ApiTokenRow[]>('/panel/api/setting/apiTokens', undefined, {
      silent: true,
    });
    if (msg.success && Array.isArray(msg.obj)) {
      setTokens(msg.obj);
    }
  }, []);

  useEffect(() => {
    void loadTokens();
  }, [loadTokens]);

  const handleSaveSettings = async () => {
    const parsed = AllSettingSchema.safeParse(allSetting);
    if (!parsed.success) {
      const first = parsed.error.issues[0];
      getMessage().error(`${first?.path.join('.') || '配置'}: ${first?.message || '格式有误'}`);
      return;
    }
    await saveAll();
  };

  const handleRestartPanel = async () => {
    setRestarting(true);
    try {
      const msg = await HttpUtil.post('/panel/api/setting/restartPanel');
      if (msg.success) {
        await PromiseUtil.sleep(4500);
        window.location.reload();
      }
    } finally {
      setRestarting(false);
    }
  };

  const handleUpdateCredentials = async () => {
    if (!creds.oldUsername || !creds.oldPassword || !creds.newUsername || !creds.newPassword) {
      getMessage().error('请完整填写旧凭据与新用户名密码');
      return;
    }
    setUpdatingCreds(true);
    try {
      const msg = await HttpUtil.post('/panel/api/setting/updateUser', creds);
      if (msg.success) {
        await HttpUtil.post('/logout', undefined, { silent: true });
        window.location.replace(window.X_UI_BASE_PATH || '/');
      }
    } finally {
      setUpdatingCreds(false);
    }
  };

  const openSetupTfa = async () => {
    const secret = RandomUtil.randomBase32String(16);
    const totp = new OTPAuth.TOTP({
      issuer: 'XMB',
      label: 'Admin',
      algorithm: 'SHA1',
      digits: 6,
      period: 30,
      secret,
    });
    const svg = await QRCode.toString(totp.toString(), { type: 'svg', margin: 1, width: 190 });
    setTfaSecret(secret);
    setTfaQrSvg(svg);
    setTfaCode('');
    setTfaMode('enable');
    setTfaModalOpen(true);
  };

  const openDisableTfa = () => {
    setTfaSecret('');
    setTfaQrSvg('');
    setTfaCode('');
    setTfaMode('disable');
    setTfaModalOpen(true);
  };

  const confirmTfaModal = async () => {
    const okCode = TotpCodeSchema.safeParse(tfaCode);
    if (!okCode.success) {
      getMessage().error('请输入 6 位动态验证码');
      return;
    }
    if (tfaMode === 'enable') {
      const totp = new OTPAuth.TOTP({
        issuer: 'XMB',
        label: 'Admin',
        algorithm: 'SHA1',
        digits: 6,
        period: 30,
        secret: tfaSecret,
      });
      if (totp.generate() !== okCode.data) {
        getMessage().error('验证码不匹配，请校对系统时间后重试');
        return;
      }
      const msg = await savePayload({
        ...allSetting,
        twoFactorEnable: true,
        twoFactorToken: tfaSecret,
      });
      if (msg.success) setTfaModalOpen(false);
    } else {
      const msg = await savePayload({
        ...allSetting,
        twoFactorEnable: false,
        twoFactorToken: '',
        twoFactorCode: okCode.data,
      });
      if (msg.success) setTfaModalOpen(false);
    }
  };

  const handleCreateToken = async () => {
    const name = newTokenName.trim();
    if (!name) {
      getMessage().error('请输入 API 令牌名称');
      return;
    }
    const msg = await HttpUtil.post<{ token?: string }>('/panel/api/setting/apiTokens/create', {
      name,
    });
    if (msg.success) {
      setNewTokenName('');
      if (msg.obj?.token) setCreatedTokenPlain(msg.obj.token);
      await loadTokens();
    }
  };

  const handleToggleToken = async (row: ApiTokenRow, enabled: boolean) => {
    const msg = await HttpUtil.post(`/panel/api/setting/apiTokens/setEnabled/${row.id}`, {
      enabled,
    });
    if (msg.success) await loadTokens();
  };

  const handleDeleteToken = async (row: ApiTokenRow) => {
    const msg = await HttpUtil.post(`/panel/api/setting/apiTokens/delete/${row.id}`);
    if (msg.success) await loadTokens();
  };

  const handleExportDb = () => {
    const base = (window.X_UI_BASE_PATH || '/').replace(/\/+$/, '');
    window.open(`${base}/panel/api/server/getDb`, '_blank', 'noopener,noreferrer');
  };

  const handleImportDb = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const fd = new FormData();
    fd.append('db', file);
    const msg = await HttpUtil.post('/panel/api/server/importDB', fd);
    if (msg.success) {
      getMessage().success('数据库导入成功，正在刷新面板');
      await PromiseUtil.sleep(1500);
      window.location.reload();
    }
  };

  const handleUpdateGeo = async () => {
    setGeoUpdating(true);
    try {
      await HttpUtil.post('/panel/api/server/updateGeofile');
    } finally {
      setGeoUpdating(false);
    }
  };

  if (!fetched) {
    return (
      <GlassCard className="py-12 text-center text-sm text-[color:var(--xmb-text-muted)]">
        正在加载系统设置…
      </GlassCard>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-[color:var(--xmb-text)]">系统设置</h1>
          <p className="text-xs text-[color:var(--xmb-text-muted)]">
            配置面板网络与 TLS 证书、订阅入口、管理员安全凭据与数据库备份（修改端口或路径后需重启面板生效）
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            disabled={restarting}
            onClick={handleRestartPanel}
          >
            <RotateCw className={`h-3.5 w-3.5 ${restarting ? 'animate-spin' : ''}`} />
            重启面板
          </Button>
          <Button size="sm" disabled={saveDisabled || spinning} onClick={handleSaveSettings}>
            <Save className="h-3.5 w-3.5" />
            {spinning ? '正在保存…' : '保存配置'}
          </Button>
        </div>
      </div>

      <Tabs defaultValue="panel">
        <TabsList>
          <TabsTrigger value="panel">面板与网络</TabsTrigger>
          <TabsTrigger value="general">常规与告警阈值</TabsTrigger>
          <TabsTrigger value="security">账户与安全</TabsTrigger>
          <TabsTrigger value="backup">备份与维护</TabsTrigger>
        </TabsList>

        <TabsContent value="panel">
          <div className="space-y-4">
            <GlassCard className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <label className="block space-y-1">
                <span className="text-xs font-medium text-[color:var(--xmb-text-muted)]">
                  面板监听 IP（留空监听全部网卡）
                </span>
                <Input
                  value={allSetting.webListen}
                  onChange={(e) => updateSetting({ webListen: e.target.value })}
                  placeholder="0.0.0.0"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-medium text-[color:var(--xmb-text-muted)]">
                  面板监听端口
                </span>
                <Input
                  type="number"
                  min={1}
                  max={65535}
                  value={allSetting.webPort}
                  onChange={(e) => updateSetting({ webPort: Number(e.target.value) || 2053 })}
                  className="tabular-nums"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-medium text-[color:var(--xmb-text-muted)]">
                  面板对外域名（同时用于 Agent WSS 地址拼接）
                </span>
                <Input
                  value={allSetting.webDomain}
                  onChange={(e) => updateSetting({ webDomain: e.target.value })}
                  placeholder="panel.example.com"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-medium text-[color:var(--xmb-text-muted)]">
                  面板根路径 BasePath
                </span>
                <Input
                  value={allSetting.webBasePath}
                  onChange={(e) => updateSetting({ webBasePath: e.target.value })}
                  placeholder="/"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-medium text-[color:var(--xmb-text-muted)]">
                  面板公钥证书路径（强烈建议启用 HTTPS 供 Agent WSS 连接）
                </span>
                <Input
                  value={allSetting.webCertFile}
                  onChange={(e) => updateSetting({ webCertFile: e.target.value })}
                  placeholder="/root/cert/fullchain.pem"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-medium text-[color:var(--xmb-text-muted)]">
                  面板私钥文件路径
                </span>
                <Input
                  value={allSetting.webKeyFile}
                  onChange={(e) => updateSetting({ webKeyFile: e.target.value })}
                  placeholder="/root/cert/privkey.pem"
                />
              </label>
            </GlassCard>

            <GlassCard className="space-y-4">
              <div>
                <div className="text-sm font-semibold text-[color:var(--xmb-text)]">
                  对外订阅链接配置
                </div>
                <p className="text-xs text-[color:var(--xmb-text-muted)]">
                  面板套 Cloudflare 小黄云（Origin Rules 回源非标端口）或 Nginx 443 反代时，可开启「省略端口」或指定独立的对外订阅基址（修改订阅路径前缀后需重启面板生效）
                </p>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-[color:var(--xmb-text-muted)]">
                    订阅路径前缀（subPath）
                  </span>
                  <Input
                    aria-label="订阅路径前缀"
                    value={allSetting.subPath}
                    onChange={(e) => updateSetting({ subPath: e.target.value })}
                    placeholder="s"
                    className="font-mono text-xs"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-medium text-[color:var(--xmb-text-muted)]">
                    自定义对外订阅基址（可选，优先于上方域名与端口）
                  </span>
                  <Input
                    aria-label="自定义对外订阅基址"
                    value={allSetting.subURI}
                    onChange={(e) => updateSetting({ subURI: e.target.value })}
                    placeholder="https://sub.example.com"
                    className="font-mono text-xs"
                  />
                </label>
              </div>

              <div className="xmb-inner flex items-center justify-between gap-3 px-3.5 py-2.5">
                <div>
                  <div className="text-sm font-medium text-[color:var(--xmb-text)]">
                    订阅地址省略端口
                  </div>
                  <div className="text-xs text-[color:var(--xmb-text-muted)]">
                    开启后生成与复制订阅链接时自动隐藏面板端口（直接使用标准 80 / 443 端口）
                  </div>
                </div>
                <Switch
                  checked={allSetting.subNoPort}
                  onCheckedChange={(checked) => updateSetting({ subNoPort: checked })}
                  aria-label="订阅地址省略端口"
                />
              </div>

              <div className="xmb-inner px-3.5 py-2.5 text-xs">
                <span className="text-[color:var(--xmb-text-muted)]">订阅地址预览：</span>
                <code className="ml-1.5 break-all font-mono text-[color:var(--xmb-text)]">
                  {buildClientSubUrl('<SubID>', {
                    subPath: allSetting.subPath,
                    webDomain: allSetting.webDomain,
                    subNoPort: allSetting.subNoPort,
                    subURI: allSetting.subURI,
                  }).replace('%3CSubID%3E', '<SubID>')}
                </code>
              </div>
            </GlassCard>
          </div>
        </TabsContent>

        <TabsContent value="general">
          <GlassCard className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <label className="block space-y-1">
              <span className="text-xs font-medium text-[color:var(--xmb-text-muted)]">
                时区 TimeLocation
              </span>
              <Input
                value={allSetting.timeLocation}
                onChange={(e) => updateSetting({ timeLocation: e.target.value })}
                placeholder="Asia/Shanghai"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-xs font-medium text-[color:var(--xmb-text-muted)]">
                登录会话有效期（分钟）
              </span>
              <Input
                type="number"
                min={5}
                value={allSetting.sessionMaxAge}
                onChange={(e) => updateSetting({ sessionMaxAge: Number(e.target.value) || 360 })}
                className="tabular-nums"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-xs font-medium text-[color:var(--xmb-text-muted)]">
                到期提前预警天数
              </span>
              <Input
                type="number"
                min={0}
                value={allSetting.expireDiff}
                onChange={(e) => updateSetting({ expireDiff: Number(e.target.value) || 0 })}
                className="tabular-nums"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-xs font-medium text-[color:var(--xmb-text-muted)]">
                流量耗尽预警阈值（GB）
              </span>
              <Input
                type="number"
                min={0}
                value={allSetting.trafficDiff}
                onChange={(e) => updateSetting({ trafficDiff: Number(e.target.value) || 0 })}
                className="tabular-nums"
              />
            </label>

            <label className="block space-y-1 sm:col-span-2">
              <span className="text-xs font-medium text-[color:var(--xmb-text-muted)]">
                受信任反向代理网段（Trusted Proxy CIDRs）
              </span>
              <Input
                value={allSetting.trustedProxyCIDRs}
                onChange={(e) => updateSetting({ trustedProxyCIDRs: e.target.value })}
                placeholder="127.0.0.1/32,::1/128"
              />
            </label>

            <div className="xmb-inner flex items-center justify-between gap-3 px-3.5 py-2.5 sm:col-span-2">
              <div>
                <div className="text-sm font-medium text-[color:var(--xmb-text)]">自动升级被控端</div>
                <div className="text-xs text-[color:var(--xmb-text-muted)]">
                  主控升级后，被控节点 xmb-agent 重连时自动下载同版本并替换重启；失败会自动回滚
                </div>
              </div>
              <Switch
                checked={allSetting.agentAutoUpgrade}
                onCheckedChange={(checked) => updateSetting({ agentAutoUpgrade: checked })}
                aria-label="自动升级被控端"
              />
            </div>
          </GlassCard>
        </TabsContent>

        <TabsContent value="security">
          <div className="space-y-4">
            <GlassCard className="space-y-4">
              <div className="text-sm font-semibold text-[color:var(--xmb-text)]">修改管理员凭据</div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="block space-y-1">
                  <span className="text-xs text-[color:var(--xmb-text-muted)]">当前用户名</span>
                  <Input
                    value={creds.oldUsername}
                    onChange={(e) => setCreds((p) => ({ ...p, oldUsername: e.target.value }))}
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs text-[color:var(--xmb-text-muted)]">当前密码</span>
                  <Input
                    type="password"
                    value={creds.oldPassword}
                    onChange={(e) => setCreds((p) => ({ ...p, oldPassword: e.target.value }))}
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs text-[color:var(--xmb-text-muted)]">新用户名</span>
                  <Input
                    value={creds.newUsername}
                    onChange={(e) => setCreds((p) => ({ ...p, newUsername: e.target.value }))}
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs text-[color:var(--xmb-text-muted)]">新密码</span>
                  <Input
                    type="password"
                    value={creds.newPassword}
                    onChange={(e) => setCreds((p) => ({ ...p, newPassword: e.target.value }))}
                  />
                </label>
              </div>
              {allSetting.twoFactorEnable ? (
                <label className="block max-w-xs space-y-1">
                  <span className="text-xs text-[color:var(--xmb-text-muted)]">两步验证码</span>
                  <Input
                    maxLength={6}
                    value={creds.twoFactorCode}
                    onChange={(e) => setCreds((p) => ({ ...p, twoFactorCode: e.target.value }))}
                    placeholder="6 位动态码"
                  />
                </label>
              ) : null}
              <div>
                <Button size="sm" disabled={updatingCreds} onClick={handleUpdateCredentials}>
                  <KeyRound className="h-3.5 w-3.5" />
                  {updatingCreds ? '正在更新…' : '更新登录账号密码'}
                </Button>
              </div>
            </GlassCard>

            <GlassCard className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <Shield className="h-5 w-5 text-[color:var(--xmb-inbound)]" />
                <div>
                  <div className="text-sm font-semibold text-[color:var(--xmb-text)]">
                    两步验证（TOTP）
                  </div>
                  <div className="text-xs text-[color:var(--xmb-text-muted)]">
                    {allSetting.twoFactorEnable
                      ? '当前已启用登录动态口令保护'
                      : '启用后每次登录需输入验证器 App 的 6 位验证码'}
                  </div>
                </div>
              </div>
              {allSetting.twoFactorEnable ? (
                <Button variant="danger" size="sm" onClick={openDisableTfa}>
                  关闭两步验证
                </Button>
              ) : (
                <Button size="sm" onClick={() => void openSetupTfa()}>
                  绑定两步验证
                </Button>
              )}
            </GlassCard>

            <GlassCard className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-sm font-semibold text-[color:var(--xmb-text)]">
                    API 访问令牌
                  </div>
                  <div className="text-xs text-[color:var(--xmb-text-muted)]">
                    通过 `Authorization: Bearer &lt;token&gt;` 调用 `/panel/api/*`
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <Input
                    value={newTokenName}
                    onChange={(e) => setNewTokenName(e.target.value)}
                    placeholder="令牌备注名称"
                    className="h-8 w-44 text-xs"
                  />
                  <Button size="sm" onClick={handleCreateToken}>
                    <Plus className="h-3.5 w-3.5" />
                    生成令牌
                  </Button>
                </div>
              </div>

              {createdTokenPlain ? (
                <InnerTile className="flex items-center justify-between gap-2 border-[color:var(--xmb-online)]/40 p-3">
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-[color:var(--xmb-online)]">
                      新令牌已生成（仅显示一次，请妥善保存）
                    </div>
                    <code className="block break-all text-xs font-mono">{createdTokenPlain}</code>
                  </div>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={async () => {
                      const ok = await ClipboardManager.copyText(createdTokenPlain);
                      if (ok) getMessage().success('已复制 API 令牌');
                    }}
                  >
                    <Copy className="h-3.5 w-3.5" />
                    复制
                  </Button>
                </InnerTile>
              ) : null}

              {tokens.length > 0 ? (
                <div className="space-y-1.5">
                  {tokens.map((tk) => (
                    <InnerTile key={tk.id} className="flex items-center justify-between px-3 py-2 text-xs">
                      <div>
                        <span className="font-medium text-[color:var(--xmb-text)]">{tk.name}</span>
                        <span className="ml-2 text-[color:var(--xmb-text-muted)] tabular-nums">
                          {IntlUtil.formatDate(
                            tk.createdAt < 100_000_000_000 ? tk.createdAt * 1000 : tk.createdAt,
                          )}
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <Switch
                          checked={tk.enabled}
                          aria-label={`启用令牌 ${tk.name}`}
                          onCheckedChange={(checked) => void handleToggleToken(tk, checked)}
                        />
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label="删除令牌"
                          onClick={() => void handleDeleteToken(tk)}
                        >
                          <Trash2 className="h-3.5 w-3.5 text-[color:var(--xmb-danger)]" />
                        </Button>
                      </div>
                    </InnerTile>
                  ))}
                </div>
              ) : null}
            </GlassCard>
          </div>
        </TabsContent>

        <TabsContent value="backup">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <GlassCard className="space-y-3">
              <div className="text-sm font-semibold text-[color:var(--xmb-text)]">数据库备份与恢复</div>
              <p className="text-xs text-[color:var(--xmb-text-muted)]">
                导出主控数据库快照，或从备份文件恢复全部节点、入站与用户数据。
              </p>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <Button size="sm" onClick={handleExportDb}>
                  <Download className="h-3.5 w-3.5" />
                  下载数据库备份
                </Button>
                <label className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-[10px] border border-[color:var(--xmb-border-subtle)] bg-[color:var(--xmb-card-inner)] px-3 text-xs font-medium text-[color:var(--xmb-text)] hover:bg-[color:var(--xmb-card-hover)]">
                  <Upload className="h-3.5 w-3.5" />
                  导入数据库
                  <input type="file" accept=".db" className="hidden" onChange={handleImportDb} />
                </label>
              </div>
            </GlassCard>

            <GlassCard className="space-y-3">
              <div className="text-sm font-semibold text-[color:var(--xmb-text)]">GeoIP / GeoSite 规则库</div>
              <p className="text-xs text-[color:var(--xmb-text-muted)]">
                立即拉取最新路由规则数据库并通知本机 Xray 重新加载。
              </p>
              <div className="pt-1">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={geoUpdating}
                  onClick={handleUpdateGeo}
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${geoUpdating ? 'animate-spin' : ''}`} />
                  {geoUpdating ? '正在更新…' : '更新 Geo 规则文件'}
                </Button>
              </div>
            </GlassCard>
          </div>
        </TabsContent>
      </Tabs>

      <Modal
        open={tfaModalOpen}
        onOpenChange={setTfaModalOpen}
        title={tfaMode === 'enable' ? '绑定两步验证（TOTP）' : '关闭两步验证'}
        description={
          tfaMode === 'enable'
            ? '使用验证器 App 扫描二维码，并输入当前显示的 6 位验证码以完成开启。'
            : '请输入当前验证器 App 中的 6 位动态验证码以确认关闭。'
        }
        footer={
          <>
            <Button variant="secondary" onClick={() => setTfaModalOpen(false)}>
              取消
            </Button>
            <Button onClick={confirmTfaModal}>确认</Button>
          </>
        }
      >
        <div className="space-y-3">
          {tfaMode === 'enable' ? (
            <div className="flex flex-col items-center gap-2">
              <div
                className="flex h-[200px] w-[200px] items-center justify-center rounded-2xl bg-white p-2 shadow-inner"
                dangerouslySetInnerHTML={{ __html: tfaQrSvg }}
              />
              <code className="xmb-inner px-3 py-1 text-xs font-mono">{tfaSecret}</code>
            </div>
          ) : null}
          <label className="block space-y-1">
            <span className="text-xs text-[color:var(--xmb-text-muted)]">6 位动态验证码</span>
            <Input
              inputMode="numeric"
              maxLength={6}
              value={tfaCode}
              onChange={(e) => setTfaCode(e.target.value)}
              placeholder="000000"
              className="tabular-nums tracking-widest"
            />
          </label>
        </div>
      </Modal>
    </div>
  );
}
