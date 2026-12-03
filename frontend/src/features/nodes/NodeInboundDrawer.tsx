import { useEffect, useState } from 'react';
import { Sparkles } from 'lucide-react';
import { SideDrawer } from '@/components/ui/drawer';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import {
  formValuesToWirePayload,
  rawInboundToFormValues,
  type RawInboundRow,
} from '@/lib/xray/inbound-form-adapter';
import { createDefaultInboundSettings } from '@/lib/xray/inbound-defaults';
import { fillStreamDefaults } from '@/lib/xray/stream-defaults';
import { composeInboundTag } from '@/lib/xray/inbound-tag';
import { HttpUtil, RandomUtil } from '@/utils';
import { getMessage } from '@/utils/messageBus';

const PROTOCOLS = [
  { value: 'vless', label: 'VLESS' },
  { value: 'vmess', label: 'VMess' },
  { value: 'trojan', label: 'Trojan' },
  { value: 'shadowsocks', label: 'Shadowsocks' },
  { value: 'hysteria', label: 'Hysteria2' },
] as const;

const NETWORKS = [
  { value: 'tcp', label: 'TCP (RAW)' },
  { value: 'xhttp', label: 'XHTTP (SplitHTTP)' },
  { value: 'ws', label: 'WebSocket (WS)' },
  { value: 'grpc', label: 'gRPC' },
  { value: 'httpupgrade', label: 'HTTPUpgrade' },
] as const;

const SS_METHODS = [
  '2022-blake3-aes-256-gcm',
  '2022-blake3-aes-128-gcm',
  '2022-blake3-chacha20-poly1305',
  'aes-256-gcm',
  'chacha20-ietf-poly1305',
] as const;

export interface NodeInboundDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  nodeId: number;
  isLocalNode: boolean;
  editingRow: (RawInboundRow & { id?: number }) | null;
  onSaved: () => void;
}

export function NodeInboundDrawer({
  open,
  onOpenChange,
  nodeId,
  isLocalNode,
  editingRow,
  onSaved,
}: NodeInboundDrawerProps) {
  const isEdit = editingRow != null && typeof editingRow.id === 'number';

  const [remark, setRemark] = useState('');
  const [enable, setEnable] = useState(true);
  const [protocol, setProtocol] = useState('vless');
  const [listen, setListen] = useState('');
  const [port, setPort] = useState('443');
  const [network, setNetwork] = useState('tcp');
  const [security, setSecurity] = useState('reality');

  const [wsPath, setWsPath] = useState('/');
  const [wsHost, setWsHost] = useState('');
  const [xhttpPath, setXhttpPath] = useState('/');
  const [xhttpHost, setXhttpHost] = useState('');
  const [grpcServiceName, setGrpcServiceName] = useState('grpc');

  const [realityTarget, setRealityTarget] = useState('www.microsoft.com:443');
  const [realityServerNames, setRealityServerNames] = useState('www.microsoft.com');
  const [realityPrivateKey, setRealityPrivateKey] = useState('');
  const [realityPublicKey, setRealityPublicKey] = useState('');
  const [realityShortIds, setRealityShortIds] = useState('');

  const [tlsServerName, setTlsServerName] = useState('');
  const [tlsCertFile, setTlsCertFile] = useState('');
  const [tlsKeyFile, setTlsKeyFile] = useState('');

  const [ssMethod, setSsMethod] = useState<string>('2022-blake3-aes-256-gcm');
  const [ssPassword, setSsPassword] = useState('');

  const [sniffingEnabled, setSniffingEnabled] = useState(true);
  const [saving, setSaving] = useState(false);
  const [genKeyLoading, setGenKeyLoading] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (isEdit && editingRow) {
      const form = rawInboundToFormValues(editingRow);
      setRemark(form.remark || '');
      setEnable(form.enable);
      setProtocol(form.protocol || 'vless');
      setListen(form.listen || '');
      setPort(String(form.port || 443));

      const stream = (form.streamSettings || {}) as Record<string, unknown>;
      const net = typeof stream.network === 'string' ? stream.network : 'tcp';
      const sec = typeof stream.security === 'string' ? stream.security : 'none';
      setNetwork(net);
      setSecurity(sec);

      const ws = (stream.wsSettings || {}) as Record<string, unknown>;
      setWsPath(typeof ws.path === 'string' ? ws.path : '/');
      setWsHost(typeof ws.host === 'string' ? ws.host : '');

      const xh = (stream.xhttpSettings || {}) as Record<string, unknown>;
      setXhttpPath(typeof xh.path === 'string' ? xh.path : '/');
      setXhttpHost(typeof xh.host === 'string' ? xh.host : '');

      const gr = (stream.grpcSettings || {}) as Record<string, unknown>;
      setGrpcServiceName(typeof gr.serviceName === 'string' ? gr.serviceName : '');

      const rl = (stream.realitySettings || {}) as Record<string, unknown>;
      const rlSub = (rl.settings || {}) as Record<string, unknown>;
      setRealityTarget(typeof rl.target === 'string' && rl.target ? rl.target : 'www.microsoft.com:443');
      setRealityServerNames(
        Array.isArray(rl.serverNames) && rl.serverNames.length > 0
          ? rl.serverNames.join(',')
          : 'www.microsoft.com',
      );
      setRealityPrivateKey(typeof rl.privateKey === 'string' ? rl.privateKey : '');
      setRealityPublicKey(typeof rlSub.publicKey === 'string' ? rlSub.publicKey : '');
      setRealityShortIds(
        Array.isArray(rl.shortIds) ? rl.shortIds.join(',') : RandomUtil.randomShortIds(),
      );

      const tls = (stream.tlsSettings || {}) as Record<string, unknown>;
      setTlsServerName(typeof tls.serverName === 'string' ? tls.serverName : '');
      const certs = Array.isArray(tls.certificates)
        ? (tls.certificates as Array<Record<string, unknown>>)
        : [];
      setTlsCertFile(typeof certs[0]?.certificateFile === 'string' ? certs[0].certificateFile : '');
      setTlsKeyFile(typeof certs[0]?.keyFile === 'string' ? certs[0].keyFile : '');

      const settingsObj = (form.settings || {}) as Record<string, unknown>;
      if (form.protocol === 'shadowsocks') {
        const m = typeof settingsObj.method === 'string' ? settingsObj.method : '2022-blake3-aes-256-gcm';
        setSsMethod(m);
        setSsPassword(
          typeof settingsObj.password === 'string' && settingsObj.password
            ? settingsObj.password
            : RandomUtil.randomShadowsocksPassword(m),
        );
      }
      setSniffingEnabled(form.sniffing?.enabled ?? true);
    } else {
      setRemark('');
      setEnable(true);
      setProtocol('vless');
      setListen('');
      setPort(String(RandomUtil.randomInteger(10000, 55000)));
      setNetwork('tcp');
      setSecurity('reality');
      setWsPath(`/${RandomUtil.randomLowerAndNum(8)}`);
      setWsHost('');
      setXhttpPath(`/${RandomUtil.randomLowerAndNum(8)}`);
      setXhttpHost('');
      setGrpcServiceName(RandomUtil.randomLowerAndNum(8));
      setRealityTarget('www.microsoft.com:443');
      setRealityServerNames('www.microsoft.com');
      setRealityPrivateKey('');
      setRealityPublicKey('');
      setRealityShortIds(RandomUtil.randomShortIds());
      setTlsServerName('');
      setTlsCertFile('');
      setTlsKeyFile('');
      setSsMethod('2022-blake3-aes-256-gcm');
      setSsPassword(RandomUtil.randomShadowsocksPassword('2022-blake3-aes-256-gcm'));
      setSniffingEnabled(true);
    }
  }, [open, isEdit, editingRow]);

  const handleGenerateRealityKeys = async () => {
    setGenKeyLoading(true);
    try {
      const msg = await HttpUtil.get<{ privateKey?: string; publicKey?: string }>(
        '/panel/api/server/getNewX25519Cert',
        undefined,
        { silent: true },
      );
      if (msg.success && msg.obj?.privateKey && msg.obj?.publicKey) {
        setRealityPrivateKey(msg.obj.privateKey);
        setRealityPublicKey(msg.obj.publicKey);
        if (!realityShortIds.trim()) {
          setRealityShortIds(RandomUtil.randomShortIds());
        }
        getMessage().success('已生成 X25519 密钥对');
        return;
      }
      getMessage().error(msg.msg || '无法从主控 Xray 生成密钥，请确认 Xray 已安装');
    } finally {
      setGenKeyLoading(false);
    }
  };

  const handleProtocolChange = (nextProto: string) => {
    setProtocol(nextProto);
    if (nextProto === 'hysteria') {
      setNetwork('hysteria');
      setSecurity('tls');
    } else if (nextProto === 'shadowsocks') {
      if (network === 'hysteria') setNetwork('tcp');
      setSecurity('none');
    } else if (nextProto === 'vmess') {
      if (network === 'hysteria') setNetwork('ws');
      if (security === 'reality') setSecurity('none');
    } else if (nextProto === 'trojan') {
      if (network === 'hysteria') setNetwork('tcp');
      if (security === 'none') setSecurity('tls');
    }
  };

  const handleSave = async () => {
    const portNum = Math.trunc(Number(port) || 0);
    if (portNum < 1 || portNum > 65535) {
      getMessage().error('端口号必须在 1–65535 之间');
      return;
    }

    const effectiveSec =
      protocol === 'shadowsocks'
        ? 'none'
        : protocol === 'hysteria'
          ? 'tls'
          : security;

    if (effectiveSec === 'reality' && (!realityPrivateKey.trim() || !realityPublicKey.trim())) {
      getMessage().error('REALITY 安全模式需要填写或一键生成私钥与公钥');
      return;
    }

    const baseForm = isEdit && editingRow
      ? rawInboundToFormValues(editingRow)
      : rawInboundToFormValues({
          protocol,
          port: portNum,
          listen: listen.trim(),
          remark: remark.trim(),
          enable,
          nodeId,
          settings: createDefaultInboundSettings(protocol) ?? {},
        });

    let nextSettings: Record<string, unknown>;
    if (isEdit && editingRow && editingRow.protocol === protocol) {
      nextSettings = { ...((baseForm.settings || {}) as Record<string, unknown>) };
    } else {
      nextSettings = { ...((createDefaultInboundSettings(protocol) ?? {}) as Record<string, unknown>) };
    }

    if (protocol === 'shadowsocks') {
      nextSettings.method = ssMethod;
      nextSettings.password = ssPassword.trim() || RandomUtil.randomShadowsocksPassword(ssMethod);
      nextSettings.network = 'tcp,udp';
    }

    const effectiveNet = protocol === 'hysteria' ? 'hysteria' : network;
    const streamSeed = fillStreamDefaults({
      ...((baseForm.streamSettings || {}) as Record<string, unknown>),
      network: effectiveNet,
      security: effectiveSec,
    });

    if (effectiveNet === 'ws') {
      streamSeed.wsSettings = {
        ...((streamSeed.wsSettings || {}) as Record<string, unknown>),
        path: wsPath.trim() || '/',
        host: wsHost.trim(),
      };
    } else if (effectiveNet === 'xhttp') {
      streamSeed.xhttpSettings = {
        ...((streamSeed.xhttpSettings || {}) as Record<string, unknown>),
        path: xhttpPath.trim() || '/',
        host: xhttpHost.trim(),
        mode: 'auto',
      };
    } else if (effectiveNet === 'grpc') {
      streamSeed.grpcSettings = {
        ...((streamSeed.grpcSettings || {}) as Record<string, unknown>),
        serviceName: grpcServiceName.trim(),
      };
    } else if (effectiveNet === 'httpupgrade') {
      streamSeed.httpupgradeSettings = {
        ...((streamSeed.httpupgradeSettings || {}) as Record<string, unknown>),
        path: wsPath.trim() || '/',
        host: wsHost.trim(),
      };
    }

    if (effectiveSec === 'reality') {
      const names = realityServerNames
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const sids = realityShortIds
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      streamSeed.realitySettings = {
        show: false,
        xver: 0,
        target: realityTarget.trim() || 'www.microsoft.com:443',
        serverNames: names.length > 0 ? names : ['www.microsoft.com'],
        privateKey: realityPrivateKey.trim(),
        minClientVer: '',
        maxClientVer: '',
        maxTimediff: 0,
        shortIds: sids.length > 0 ? sids : [''],
        mldsa65Seed: '',
        settings: {
          publicKey: realityPublicKey.trim(),
          fingerprint: 'chrome',
          serverName: '',
          spiderX: '/',
          mldsa65Verify: '',
        },
      };
    } else if (effectiveSec === 'tls') {
      streamSeed.tlsSettings = {
        ...((streamSeed.tlsSettings || {}) as Record<string, unknown>),
        serverName: tlsServerName.trim(),
        alpn: protocol === 'hysteria' ? ['h3'] : ['h2', 'http/1.1'],
        certificates:
          tlsCertFile.trim() || tlsKeyFile.trim()
            ? [
                {
                  certificateFile: tlsCertFile.trim(),
                  keyFile: tlsKeyFile.trim(),
                  ocspStapling: 3600,
                },
              ]
            : [],
      };
    }

    const finalForm = rawInboundToFormValues({
      ...baseForm,
      remark: remark.trim(),
      enable,
      listen: listen.trim(),
      port: portNum,
      protocol,
      nodeId,
      tag: composeInboundTag({
        port: portNum,
        nodeId: isLocalNode ? null : nodeId,
        protocol,
        streamSettings: streamSeed,
        settings: nextSettings,
      }),
      shareAddrStrategy: isLocalNode ? baseForm.shareAddrStrategy : 'node',
      settings: nextSettings,
      streamSettings: streamSeed,
      sniffing: {
        enabled: sniffingEnabled,
        destOverride: ['http', 'tls', 'quic', 'fakedns'],
        metadataOnly: false,
        routeOnly: false,
        ipsExcluded: [],
        domainsExcluded: [],
      },
    });
    const wire = formValuesToWirePayload(finalForm);

    setSaving(true);
    try {
      const url =
        isEdit && typeof editingRow?.id === 'number'
          ? `/panel/api/inbounds/update/${editingRow.id}`
          : '/panel/api/inbounds/add';
      const msg = await HttpUtil.post(url, wire);
      if (msg?.success) {
        onOpenChange(false);
        onSaved();
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <SideDrawer
      open={open}
      onOpenChange={onOpenChange}
      title={isEdit ? `编辑入站 · :${editingRow?.port ?? ''}` : '在此节点新建入站'}
      description="入站保存后自动关联当前节点，并触发配置同步。客户端可在「用户」页统一挂载到此入站。"
      widthClassName="max-w-2xl"
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button disabled={saving} onClick={handleSave}>
            {saving ? '正在保存…' : isEdit ? '保存入站' : '创建入站'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <label className="block space-y-1 sm:col-span-2">
            <span className="text-xs font-medium text-[color:var(--xmb-text-muted)]">入站备注</span>
            <Input
              value={remark}
              onChange={(e) => setRemark(e.target.value)}
              placeholder="例如 JP-VLESS-REALITY"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-xs font-medium text-[color:var(--xmb-text-muted)]">协议</span>
            <NativeSelect
              value={protocol}
              onChange={(e) => handleProtocolChange(e.target.value)}
            >
              {PROTOCOLS.map((p) => (
                <option key={p.value} value={p.value}>
                  {p.label}
                </option>
              ))}
            </NativeSelect>
          </label>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <label className="block space-y-1">
            <span className="text-xs font-medium text-[color:var(--xmb-text-muted)]">监听端口 *</span>
            <Input
              type="number"
              min={1}
              max={65535}
              value={port}
              onChange={(e) => setPort(e.target.value)}
              className="tabular-nums"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-xs font-medium text-[color:var(--xmb-text-muted)]">
              监听地址（留空默认全网卡）
            </span>
            <Input
              value={listen}
              onChange={(e) => setListen(e.target.value)}
              placeholder="0.0.0.0 / ::"
            />
          </label>

          {protocol !== 'hysteria' ? (
            <label className="block space-y-1">
              <span className="text-xs font-medium text-[color:var(--xmb-text-muted)]">传输层</span>
              <NativeSelect value={network} onChange={(e) => setNetwork(e.target.value)}>
                {NETWORKS.map((n) => (
                  <option key={n.value} value={n.value}>
                    {n.label}
                  </option>
                ))}
              </NativeSelect>
            </label>
          ) : null}
        </div>

        {protocol === 'shadowsocks' ? (
          <div className="xmb-inner grid grid-cols-1 gap-3 p-3.5 sm:grid-cols-2">
            <label className="block space-y-1">
              <span className="text-xs text-[color:var(--xmb-text-muted)]">加密方式</span>
              <NativeSelect
                value={ssMethod}
                onChange={(e) => {
                  const m = e.target.value;
                  setSsMethod(m);
                  setSsPassword(RandomUtil.randomShadowsocksPassword(m));
                }}
              >
                {SS_METHODS.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </NativeSelect>
            </label>
            <label className="block space-y-1">
              <span className="text-xs text-[color:var(--xmb-text-muted)]">服务端主密钥</span>
              <Input
                value={ssPassword}
                onChange={(e) => setSsPassword(e.target.value)}
                className="font-mono text-xs"
              />
            </label>
          </div>
        ) : null}

        {(network === 'ws' || network === 'httpupgrade') && protocol !== 'hysteria' ? (
          <div className="xmb-inner grid grid-cols-1 gap-3 p-3.5 sm:grid-cols-2">
            <label className="block space-y-1">
              <span className="text-xs text-[color:var(--xmb-text-muted)]">请求路径 Path</span>
              <Input value={wsPath} onChange={(e) => setWsPath(e.target.value)} placeholder="/ws" />
            </label>
            <label className="block space-y-1">
              <span className="text-xs text-[color:var(--xmb-text-muted)]">Host 头（可选）</span>
              <Input
                value={wsHost}
                onChange={(e) => setWsHost(e.target.value)}
                placeholder="cdn.example.com"
              />
            </label>
          </div>
        ) : null}

        {network === 'xhttp' && protocol !== 'hysteria' ? (
          <div className="xmb-inner grid grid-cols-1 gap-3 p-3.5 sm:grid-cols-2">
            <label className="block space-y-1">
              <span className="text-xs text-[color:var(--xmb-text-muted)]">XHTTP Path</span>
              <Input
                value={xhttpPath}
                onChange={(e) => setXhttpPath(e.target.value)}
                placeholder="/xhttp"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs text-[color:var(--xmb-text-muted)]">XHTTP Host（可选）</span>
              <Input
                value={xhttpHost}
                onChange={(e) => setXhttpHost(e.target.value)}
                placeholder="example.com"
              />
            </label>
          </div>
        ) : null}

        {network === 'grpc' && protocol !== 'hysteria' ? (
          <div className="xmb-inner p-3.5">
            <label className="block space-y-1">
              <span className="text-xs text-[color:var(--xmb-text-muted)]">gRPC ServiceName</span>
              <Input
                value={grpcServiceName}
                onChange={(e) => setGrpcServiceName(e.target.value)}
                placeholder="grpc"
              />
            </label>
          </div>
        ) : null}

        {protocol !== 'shadowsocks' ? (
          <div className="xmb-inner space-y-3 p-3.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[color:var(--xmb-text)]">传输层安全</span>
              {protocol !== 'hysteria' ? (
                <div className="flex items-center gap-1.5">
                  {(
                    [
                      ['none', '无加密'],
                      ['tls', 'TLS'],
                      ...(protocol === 'vless' || protocol === 'trojan'
                        ? ([['reality', 'REALITY']] as const)
                        : []),
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setSecurity(val)}
                      className={`rounded-full px-2.5 py-0.5 text-xs font-medium cursor-pointer ${
                        security === val
                          ? 'bg-[color:var(--xmb-inbound)] text-white'
                          : 'bg-[color:var(--xmb-card)] text-[color:var(--xmb-text-muted)]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              ) : (
                <span className="text-xs text-[color:var(--xmb-text-muted)]">Hysteria2 强制启用 TLS</span>
              )}
            </div>

            {security === 'reality' && protocol !== 'hysteria' ? (
              <div className="space-y-3 pt-1">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="block space-y-1">
                    <span className="text-xs text-[color:var(--xmb-text-muted)]">
                      伪装目标 Target (host:port)
                    </span>
                    <Input
                      value={realityTarget}
                      onChange={(e) => setRealityTarget(e.target.value)}
                      placeholder="www.microsoft.com:443"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-xs text-[color:var(--xmb-text-muted)]">
                      允许 SNI（逗号分隔）
                    </span>
                    <Input
                      value={realityServerNames}
                      onChange={(e) => setRealityServerNames(e.target.value)}
                      placeholder="www.microsoft.com"
                    />
                  </label>
                </div>

                <div className="flex items-center justify-between">
                  <span className="text-xs text-[color:var(--xmb-text-muted)]">X25519 密钥对</span>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={genKeyLoading}
                    onClick={handleGenerateRealityKeys}
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    {genKeyLoading ? '生成中…' : '一键生成密钥对'}
                  </Button>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="block space-y-1">
                    <span className="text-xs text-[color:var(--xmb-text-muted)]">私钥 PrivateKey *</span>
                    <Input
                      value={realityPrivateKey}
                      onChange={(e) => setRealityPrivateKey(e.target.value)}
                      className="font-mono text-xs"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-xs text-[color:var(--xmb-text-muted)]">公钥 PublicKey *</span>
                    <Input
                      value={realityPublicKey}
                      onChange={(e) => setRealityPublicKey(e.target.value)}
                      className="font-mono text-xs"
                    />
                  </label>
                </div>

                <label className="block space-y-1">
                  <span className="text-xs text-[color:var(--xmb-text-muted)]">ShortIds（逗号分隔 hex）</span>
                  <Input
                    value={realityShortIds}
                    onChange={(e) => setRealityShortIds(e.target.value)}
                    className="font-mono text-xs"
                  />
                </label>
              </div>
            ) : null}

            {(security === 'tls' || protocol === 'hysteria') ? (
              <div className="grid grid-cols-1 gap-3 pt-1 sm:grid-cols-3">
                <label className="block space-y-1">
                  <span className="text-xs text-[color:var(--xmb-text-muted)]">SNI 域名</span>
                  <Input
                    value={tlsServerName}
                    onChange={(e) => setTlsServerName(e.target.value)}
                    placeholder="node.example.com"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs text-[color:var(--xmb-text-muted)]">节点证书路径</span>
                  <Input
                    value={tlsCertFile}
                    onChange={(e) => setTlsCertFile(e.target.value)}
                    placeholder="/etc/ssl/cert.pem"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs text-[color:var(--xmb-text-muted)]">节点私钥路径</span>
                  <Input
                    value={tlsKeyFile}
                    onChange={(e) => setTlsKeyFile(e.target.value)}
                    placeholder="/etc/ssl/key.pem"
                  />
                </label>
              </div>
            ) : null}
          </div>
        ) : null}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="xmb-inner flex items-center justify-between px-3.5 py-2.5">
            <div>
              <div className="text-sm font-medium text-[color:var(--xmb-text)]">流量嗅探 Sniffing</div>
              <div className="text-xs text-[color:var(--xmb-text-muted)]">HTTP / TLS / QUIC 域名识别</div>
            </div>
            <Switch
              checked={sniffingEnabled}
              onCheckedChange={setSniffingEnabled}
              aria-label="启用流量嗅探"
            />
          </div>

          <div className="xmb-inner flex items-center justify-between px-3.5 py-2.5">
            <div>
              <div className="text-sm font-medium text-[color:var(--xmb-text)]">启用该入站</div>
              <div className="text-xs text-[color:var(--xmb-text-muted)]">关闭后不写入节点运行配置</div>
            </div>
            <Switch checked={enable} onCheckedChange={setEnable} aria-label="启用该入站" />
          </div>
        </div>
      </div>
    </SideDrawer>
  );
}
