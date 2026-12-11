import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Plus,
  Radar,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { SideDrawer } from '@/components/ui/drawer';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import type { RealityScanResult } from '@/generated/zod';
import {
  formValuesToWirePayload,
  rawInboundToFormValues,
  type RawInboundRow,
} from '@/lib/xray/inbound-form-adapter';
import { createDefaultInboundSettings } from '@/lib/xray/inbound-defaults';
import { fillStreamDefaults } from '@/lib/xray/stream-defaults';
import { composeInboundTag } from '@/lib/xray/inbound-tag';
import { vlessEncryptionAuthKind, type VlessAuthKind } from '@/lib/xray/vless-encryption';
import type { TlsFingerprint, UtlsFingerprint } from '@/schemas/protocols/security/tls';
import { HttpUtil, RandomUtil } from '@/utils';
import { getMessage } from '@/utils/messageBus';
import { InboundTransportStep } from './InboundTransportStep';
import {
  applyHttpUpgradeTransportDraft,
  applyHysteriaTransportDraft,
  applyXhttpTransportDraft,
  coerceRealityFingerprint,
  coerceTlsFingerprint,
  createDefaultHttpUpgradeDraft,
  createDefaultHysteriaDraft,
  createDefaultXhttpDraft,
  parseHttpUpgradeTransportDraft,
  parseHysteriaTransportDraft,
  parseXhttpTransportDraft,
  REALITY_FINGERPRINT_OPTIONS,
  TLS_FINGERPRINT_OPTIONS,
  validateHysteriaTransportDraft,
  validateXhttpTransportDraft,
  type HttpUpgradeTransportDraft,
  type HysteriaTransportDraft,
  type XhttpTransportDraft,
} from './inboundTransportDraft';
import type { RealityPresetSelection } from './NodeRealityTab';

const PROTOCOLS = [
  { value: 'vless', label: 'VLESS' },
  { value: 'vmess', label: 'VMess' },
  { value: 'trojan', label: 'Trojan' },
  { value: 'shadowsocks', label: 'Shadowsocks' },
  { value: 'hysteria', label: 'Hysteria2' },
] as const;

const SS_METHODS = [
  '2022-blake3-aes-256-gcm',
  '2022-blake3-aes-128-gcm',
  '2022-blake3-chacha20-poly1305',
  'aes-256-gcm',
  'chacha20-ietf-poly1305',
] as const;

const VLESS_AUTH_OPTIONS: ReadonlyArray<{ value: VlessAuthKind; label: string }> = [
  { value: 'x25519', label: 'X25519 (native)' },
  { value: 'mlkem768', label: 'ML-KEM-768 (native)' },
  { value: 'x25519_xorpub', label: 'X25519 (xorpub)' },
  { value: 'x25519_random', label: 'X25519 (random)' },
  { value: 'mlkem768_xorpub', label: 'ML-KEM-768 (xorpub)' },
  { value: 'mlkem768_random', label: 'ML-KEM-768 (random)' },
];

const VLESS_AUTH_LABELS: Record<VlessAuthKind, string> = {
  x25519: 'X25519 (native)',
  mlkem768: 'ML-KEM-768 (native)',
  x25519_xorpub: 'X25519 (xorpub)',
  x25519_random: 'X25519 (random)',
  mlkem768_xorpub: 'ML-KEM-768 (xorpub)',
  mlkem768_random: 'ML-KEM-768 (random)',
};

const STEPS = [
  { index: 0, title: '1. 协议与端口' },
  { index: 1, title: '2. 传输配置' },
  { index: 2, title: '3. 安全与 REALITY' },
  { index: 3, title: '4. 嗅探与高级' },
] as const;

interface FallbackDraftRow {
  rowKey: string;
  childId: number | null;
  name: string;
  alpn: string;
  path: string;
  dest: string;
  xver: number;
}

interface LimitFallbackDraft {
  afterBytes: string;
  bytesPerSec: string;
  burstBytesPerSec: string;
}

const EMPTY_LIMIT_FALLBACK: LimitFallbackDraft = {
  afterBytes: '0',
  bytesPerSec: '0',
  burstBytesPerSec: '0',
};

function parseLimitFallbackDraft(raw: unknown): { draft: LimitFallbackDraft; hasNonZero: boolean } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { draft: { ...EMPTY_LIMIT_FALLBACK }, hasNonZero: false };
  }
  const rec = raw as Record<string, unknown>;
  const after = Math.max(0, Math.trunc(Number(rec.afterBytes) || 0));
  const bps = Math.max(0, Math.trunc(Number(rec.bytesPerSec) || 0));
  const burst = Math.max(0, Math.trunc(Number(rec.burstBytesPerSec) || 0));
  return {
    draft: {
      afterBytes: String(after),
      bytesPerSec: String(bps),
      burstBytesPerSec: String(burst),
    },
    hasNonZero: after > 0 || bps > 0 || burst > 0,
  };
}

function serializeLimitFallbackDraft(
  draft: LimitFallbackDraft,
): { afterBytes: number; bytesPerSec: number; burstBytesPerSec: number } | undefined {
  const afterBytes = Math.max(0, Math.trunc(Number(draft.afterBytes) || 0));
  const bytesPerSec = Math.max(0, Math.trunc(Number(draft.bytesPerSec) || 0));
  const burstBytesPerSec = Math.max(0, Math.trunc(Number(draft.burstBytesPerSec) || 0));
  if (afterBytes === 0 && bytesPerSec === 0 && burstBytesPerSec === 0) {
    return undefined;
  }
  return { afterBytes, bytesPerSec, burstBytesPerSec };
}

function matchesVlessAuthBlock(
  block: { id?: string; label?: string } | undefined | null,
  authId: VlessAuthKind,
): boolean {
  if (block?.id === authId) return true;
  const label = (block?.label || '').toLowerCase().replace(/[-_\s]/g, '');
  if (authId === 'mlkem768') {
    return label.includes('mlkem768') && !label.includes('xorpub') && !label.includes('random');
  }
  if (authId === 'x25519') {
    return label.includes('x25519') && !label.includes('xorpub') && !label.includes('random');
  }
  if (authId === 'mlkem768_xorpub') return label.includes('mlkem768') && label.includes('xorpub');
  if (authId === 'mlkem768_random') return label.includes('mlkem768') && label.includes('random');
  if (authId === 'x25519_xorpub') return label.includes('x25519') && label.includes('xorpub');
  if (authId === 'x25519_random') return label.includes('x25519') && label.includes('random');
  return false;
}

function parseJsonRecord(raw: unknown): Record<string, unknown> {
  if (!raw) return {};
  if (typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return {};
    }
  }
  return {};
}

export interface SiblingInboundOption {
  id: number;
  remark?: string;
  tag?: string;
  protocol?: string;
  port?: number;
  streamSettings?: unknown;
}

export interface NodeInboundDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  nodeId: number;
  isLocalNode: boolean;
  nodeAddress?: string;
  editingRow: (RawInboundRow & { id?: number }) | null;
  siblingInbounds?: SiblingInboundOption[];
  realityPreset?: RealityPresetSelection | null;
  onSaved: () => void;
}

export function NodeInboundDrawer({
  open,
  onOpenChange,
  nodeId,
  isLocalNode,
  nodeAddress = '',
  editingRow,
  siblingInbounds = [],
  realityPreset,
  onSaved,
}: NodeInboundDrawerProps) {
  const isEdit = editingRow != null && typeof editingRow.id === 'number';

  const [step, setStep] = useState(0);
  const [remark, setRemark] = useState('');
  const [enable, setEnable] = useState(true);
  const [protocol, setProtocol] = useState('vless');
  const [listen, setListen] = useState('');
  const [port, setPort] = useState('443');
  const [network, setNetwork] = useState('tcp');
  const [security, setSecurity] = useState('reality');

  const [vlessDecryption, setVlessDecryption] = useState('none');
  const [vlessEncryption, setVlessEncryption] = useState('none');
  const [vlessAuthPick, setVlessAuthPick] = useState<VlessAuthKind>('x25519');
  const [genVlessEncLoading, setGenVlessEncLoading] = useState(false);

  const fallbackKeyRef = useRef(0);
  const [fallbacks, setFallbacks] = useState<FallbackDraftRow[]>([]);
  const [hadStoredFallbacks, setHadStoredFallbacks] = useState(false);

  const [wsPath, setWsPath] = useState('/');
  const [wsHost, setWsHost] = useState('');
  const [grpcServiceName, setGrpcServiceName] = useState('grpc');
  const [httpUpgradeDraft, setHttpUpgradeDraft] = useState<HttpUpgradeTransportDraft>(() =>
    createDefaultHttpUpgradeDraft('/'),
  );
  const [xhttpDraft, setXhttpDraft] = useState<XhttpTransportDraft>(() =>
    createDefaultXhttpDraft('/'),
  );
  const [hysteriaDraft, setHysteriaDraft] = useState<HysteriaTransportDraft>(() =>
    createDefaultHysteriaDraft(),
  );

  const [realityTarget, setRealityTarget] = useState('www.microsoft.com:443');
  const [realityServerNames, setRealityServerNames] = useState('www.microsoft.com');
  const [realityPrivateKey, setRealityPrivateKey] = useState('');
  const [realityPublicKey, setRealityPublicKey] = useState('');
  const [realityShortIds, setRealityShortIds] = useState('');
  const [realityFingerprint, setRealityFingerprint] = useState<UtlsFingerprint>('chrome');
  const [limitFallbackOpen, setLimitFallbackOpen] = useState(false);
  const [limitFallbackUpload, setLimitFallbackUpload] = useState<LimitFallbackDraft>({
    ...EMPTY_LIMIT_FALLBACK,
  });
  const [limitFallbackDownload, setLimitFallbackDownload] = useState<LimitFallbackDraft>({
    ...EMPTY_LIMIT_FALLBACK,
  });

  const [inlineScanQuery, setInlineScanQuery] = useState('');
  const [inlineScanning, setInlineScanning] = useState(false);
  const [inlineScanResults, setInlineScanResults] = useState<RealityScanResult[]>([]);

  const [tlsServerName, setTlsServerName] = useState('');
  const [tlsCertFile, setTlsCertFile] = useState('');
  const [tlsKeyFile, setTlsKeyFile] = useState('');
  const [tlsFingerprint, setTlsFingerprint] = useState<TlsFingerprint>('chrome');
  const [tlsCertPin, setTlsCertPin] = useState('');
  const [tlsVerifyCertByName, setTlsVerifyCertByName] = useState('');

  const [ssMethod, setSsMethod] = useState<string>('2022-blake3-aes-256-gcm');
  const [ssPassword, setSsPassword] = useState('');

  const [sniffingEnabled, setSniffingEnabled] = useState(false);
  const [shareAddrStrategy, setShareAddrStrategy] = useState<'node' | 'listen' | 'custom'>('node');
  const [shareAddr, setShareAddr] = useState('');
  const [forceDirectSub, setForceDirectSub] = useState(false);

  const [saving, setSaving] = useState(false);
  const [genKeyLoading, setGenKeyLoading] = useState(false);
  const initializedSessionRef = useRef<string | null>(null);

  const eligibleChildInbounds = useMemo(() => {
    const editingId = editingRow?.id;
    return siblingInbounds.filter((ib) => ib.id !== editingId && ib.protocol !== 'tunnel');
  }, [siblingInbounds, editingRow?.id]);

  const siblingXhttpInbounds = useMemo(() => {
    return eligibleChildInbounds.filter((ib) => {
      const st = parseJsonRecord(ib.streamSettings);
      return st.network === 'xhttp';
    });
  }, [eligibleChildInbounds]);

  const detectedVlessAuth = useMemo(
    () => vlessEncryptionAuthKind(vlessEncryption.trim()),
    [vlessEncryption],
  );

  const selectedVlessAuthLabel = useMemo(() => {
    const enc = vlessEncryption.trim();
    const dec = vlessDecryption.trim();
    if ((!enc || enc === 'none') && (!dec || dec === 'none')) {
      return '未启用 (none)';
    }
    if (detectedVlessAuth) {
      return VLESS_AUTH_LABELS[detectedVlessAuth];
    }
    return '自定义密钥';
  }, [vlessEncryption, vlessDecryption, detectedVlessAuth]);

  const hasVlessDecryption =
    protocol === 'vless' &&
    vlessDecryption.trim() !== '' &&
    vlessDecryption.trim() !== 'none';

  const canHostFallbacks =
    (protocol === 'vless' || protocol === 'trojan') &&
    !hasVlessDecryption &&
    network === 'tcp' &&
    (security === 'tls' || security === 'reality');

  const handleGenerateRealityKeys = useCallback(async (silentToast = false) => {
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
        setRealityShortIds((prev) => (prev.trim() ? prev : RandomUtil.randomShortIds()));
        if (!silentToast) {
          getMessage().success('已生成 X25519 密钥对');
        }
        return;
      }
      if (!silentToast) {
        getMessage().error(msg.msg || '无法生成密钥对，请确认主控已安装 Xray');
      }
    } finally {
      setGenKeyLoading(false);
    }
  }, []);

  const handleGenerateVlessEnc = async () => {
    setGenVlessEncLoading(true);
    try {
      const msg = await HttpUtil.get<{
        auths?: Array<{ decryption: string; encryption: string; label?: string; id?: string }>;
      }>('/panel/api/server/getNewVlessEnc', undefined, { silent: true });
      if (!msg.success || !Array.isArray(msg.obj?.auths)) {
        getMessage().error(msg.msg || '无法生成 VLESS ENC 密钥，请确认主控已安装最新版 Xray');
        return;
      }
      const matched = msg.obj.auths.find((item) => matchesVlessAuthBlock(item, vlessAuthPick));
      if (!matched) {
        getMessage().error('当前 Xray 版本未返回所选算法的 VLESS ENC 密钥');
        return;
      }
      setVlessDecryption(matched.decryption);
      setVlessEncryption(matched.encryption);
      getMessage().success(`已生成 ${VLESS_AUTH_LABELS[vlessAuthPick]} 密钥对`);
    } finally {
      setGenVlessEncLoading(false);
    }
  };

  const handleClearVlessEnc = () => {
    setVlessDecryption('none');
    setVlessEncryption('none');
  };

  const loadExistingFallbacks = useCallback(async (inboundId: number) => {
    const msg = await HttpUtil.get<
      Array<{
        childId?: number;
        name?: string;
        alpn?: string;
        path?: string;
        dest?: string;
        xver?: number;
      }>
    >(`/panel/api/inbounds/${inboundId}/fallbacks`, undefined, { silent: true });
    if (!msg.success || !Array.isArray(msg.obj)) {
      setFallbacks([]);
      setHadStoredFallbacks(false);
      return;
    }
    setHadStoredFallbacks(msg.obj.length > 0);
    setFallbacks(
      msg.obj.map((r) => ({
        rowKey: `fb-${++fallbackKeyRef.current}`,
        childId: r.childId && r.childId > 0 ? r.childId : null,
        name: r.name || '',
        alpn: r.alpn || '',
        path: r.path || '',
        dest: r.dest || '',
        xver: Number(r.xver) || 0,
      })),
    );
  }, []);

  useEffect(() => {
    if (!open) {
      initializedSessionRef.current = null;
      return;
    }
    const sessionKey = isEdit
      ? `edit:${editingRow?.id ?? 0}`
      : `add:${nodeId}:${realityPreset?.target ?? ''}`;
    if (initializedSessionRef.current === sessionKey) {
      return;
    }
    initializedSessionRef.current = sessionKey;

    setInlineScanResults([]);
    setInlineScanQuery('');
    if (isEdit && editingRow) {
      setStep(0);
      const form = rawInboundToFormValues(editingRow);
      setRemark(form.remark || '');
      setEnable(form.enable);
      setProtocol(form.protocol || 'vless');
      setListen(form.listen || '');
      setPort(String(form.port || 443));
      setShareAddrStrategy(
        form.shareAddrStrategy === 'listen' || form.shareAddrStrategy === 'custom'
          ? form.shareAddrStrategy
          : 'node',
      );
      setShareAddr(form.shareAddr || '');
      setForceDirectSub(Boolean(form.forceDirectSub));

      const stream = (form.streamSettings || {}) as Record<string, unknown>;
      const net = typeof stream.network === 'string' ? stream.network : 'tcp';
      const sec = typeof stream.security === 'string' ? stream.security : 'none';
      setNetwork(net);
      setSecurity(sec);

      const ws = (stream.wsSettings || {}) as Record<string, unknown>;
      setWsPath(typeof ws.path === 'string' ? ws.path : '/');
      setWsHost(typeof ws.host === 'string' ? ws.host : '');

      const gr = (stream.grpcSettings || {}) as Record<string, unknown>;
      setGrpcServiceName(typeof gr.serviceName === 'string' ? gr.serviceName : '');

      setHttpUpgradeDraft(parseHttpUpgradeTransportDraft(stream));
      setXhttpDraft(parseXhttpTransportDraft(stream));
      setHysteriaDraft(parseHysteriaTransportDraft(stream));

      const rl = (stream.realitySettings || {}) as Record<string, unknown>;
      const rlSub = (rl.settings || {}) as Record<string, unknown>;
      setRealityTarget(
        typeof rl.target === 'string' && rl.target ? rl.target : 'www.microsoft.com:443',
      );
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
      setRealityFingerprint(coerceRealityFingerprint(rlSub.fingerprint ?? rl.fingerprint));

      const upParsed = parseLimitFallbackDraft(rl.limitFallbackUpload);
      const downParsed = parseLimitFallbackDraft(rl.limitFallbackDownload);
      setLimitFallbackUpload(upParsed.draft);
      setLimitFallbackDownload(downParsed.draft);
      setLimitFallbackOpen(upParsed.hasNonZero || downParsed.hasNonZero);

      const tls = (stream.tlsSettings || {}) as Record<string, unknown>;
      const tlsSub = parseJsonRecord(tls.settings);
      setTlsServerName(typeof tls.serverName === 'string' ? tls.serverName : '');
      const certs = Array.isArray(tls.certificates)
        ? (tls.certificates as Array<Record<string, unknown>>)
        : [];
      setTlsCertFile(
        typeof certs[0]?.certificateFile === 'string' ? certs[0].certificateFile : '',
      );
      setTlsKeyFile(typeof certs[0]?.keyFile === 'string' ? certs[0].keyFile : '');
      setTlsFingerprint(coerceTlsFingerprint(tlsSub.fingerprint ?? tls.fingerprint));
      setTlsCertPin(
        Array.isArray(tlsSub.pinnedPeerCertSha256)
          ? tlsSub.pinnedPeerCertSha256
              .filter((x): x is string => typeof x === 'string')
              .join(',')
          : '',
      );
      setTlsVerifyCertByName(
        typeof tlsSub.verifyPeerCertByName === 'string' ? tlsSub.verifyPeerCertByName : '',
      );

      const settingsObj = (form.settings || {}) as Record<string, unknown>;
      const decVal =
        typeof settingsObj.decryption === 'string' && settingsObj.decryption.trim()
          ? settingsObj.decryption.trim()
          : 'none';
      const encVal =
        typeof settingsObj.encryption === 'string' && settingsObj.encryption.trim()
          ? settingsObj.encryption.trim()
          : 'none';
      setVlessDecryption(decVal);
      setVlessEncryption(encVal);
      setVlessAuthPick(vlessEncryptionAuthKind(encVal) ?? 'x25519');

      if (form.protocol === 'shadowsocks') {
        const m =
          typeof settingsObj.method === 'string' ? settingsObj.method : '2022-blake3-aes-256-gcm';
        setSsMethod(m);
        setSsPassword(
          typeof settingsObj.password === 'string' && settingsObj.password
            ? settingsObj.password
            : RandomUtil.randomShadowsocksPassword(m),
        );
      }
      setSniffingEnabled(form.sniffing?.enabled ?? false);

      if (
        typeof editingRow.id === 'number' &&
        (form.protocol === 'vless' || form.protocol === 'trojan')
      ) {
        void loadExistingFallbacks(editingRow.id);
      } else {
        setFallbacks([]);
        setHadStoredFallbacks(false);
      }
    } else {
      setStep(realityPreset ? 2 : 0);
      setRemark('');
      setEnable(true);
      setProtocol('vless');
      setListen('');
      setPort(String(RandomUtil.randomInteger(10000, 55000)));
      setNetwork('tcp');
      setSecurity('reality');
      setVlessDecryption('none');
      setVlessEncryption('none');
      setVlessAuthPick('x25519');
      setFallbacks([]);
      setHadStoredFallbacks(false);
      setWsPath(`/${RandomUtil.randomLowerAndNum(8)}`);
      setWsHost('');
      setGrpcServiceName(RandomUtil.randomLowerAndNum(8));
      setHttpUpgradeDraft(createDefaultHttpUpgradeDraft(`/${RandomUtil.randomLowerAndNum(8)}`));
      setXhttpDraft(createDefaultXhttpDraft(`/${RandomUtil.randomLowerAndNum(8)}`));
      setHysteriaDraft(createDefaultHysteriaDraft());
      setRealityTarget(realityPreset?.target || 'www.microsoft.com:443');
      setRealityServerNames(
        realityPreset?.serverNames && realityPreset.serverNames.length > 0
          ? realityPreset.serverNames.join(',')
          : 'www.microsoft.com',
      );
      setRealityPrivateKey('');
      setRealityPublicKey('');
      setRealityShortIds(RandomUtil.randomShortIds());
      setRealityFingerprint('chrome');
      setLimitFallbackUpload({ ...EMPTY_LIMIT_FALLBACK });
      setLimitFallbackDownload({ ...EMPTY_LIMIT_FALLBACK });
      setLimitFallbackOpen(false);
      setTlsServerName('');
      setTlsCertFile('');
      setTlsKeyFile('');
      setTlsFingerprint('chrome');
      setTlsCertPin('');
      setTlsVerifyCertByName('');
      setSsMethod('2022-blake3-aes-256-gcm');
      setSsPassword(RandomUtil.randomShadowsocksPassword('2022-blake3-aes-256-gcm'));
      setSniffingEnabled(false);
      setShareAddrStrategy('node');
      setShareAddr('');
      setForceDirectSub(false);
      if (realityPreset) {
        void handleGenerateRealityKeys(true);
      }
    }
  }, [
    open,
    isEdit,
    editingRow,
    nodeId,
    realityPreset,
    handleGenerateRealityKeys,
    loadExistingFallbacks,
  ]);

  const deriveChildFallbackDefaults = (childId: number): Partial<FallbackDraftRow> => {
    const child = eligibleChildInbounds.find((ib) => ib.id === childId);
    if (!child) return {};
    const stream = parseJsonRecord(child.streamSettings);
    const tls = parseJsonRecord(stream.tlsSettings);
    const net = typeof stream.network === 'string' ? stream.network : '';
    const sni = typeof tls.serverName === 'string' ? tls.serverName : '';
    const alpnArr = Array.isArray(tls.alpn) ? tls.alpn : [];
    const alpn = alpnArr.filter((v): v is string => typeof v === 'string').join(',');
    let path = '';
    if (net === 'ws') {
      const ws = parseJsonRecord(stream.wsSettings);
      if (typeof ws.path === 'string') path = ws.path;
    } else if (net === 'grpc') {
      const gr = parseJsonRecord(stream.grpcSettings);
      if (typeof gr.serviceName === 'string') path = gr.serviceName;
    } else if (net === 'httpupgrade') {
      const hu = parseJsonRecord(stream.httpupgradeSettings);
      if (typeof hu.path === 'string') path = hu.path;
    } else if (net === 'xhttp') {
      const xh = parseJsonRecord(stream.xhttpSettings);
      if (typeof xh.path === 'string') path = xh.path;
    }
    return { name: sni, alpn, path, xver: 0 };
  };

  const handleAddFallback = () => {
    setFallbacks((prev) => [
      ...prev,
      {
        rowKey: `fb-${++fallbackKeyRef.current}`,
        childId: null,
        name: '',
        alpn: '',
        path: '',
        dest: '',
        xver: 0,
      },
    ]);
  };

  const handleAddAllFallbacks = () => {
    setFallbacks((prev) => {
      const used = new Set(prev.map((r) => r.childId).filter((id): id is number => id != null));
      const additions = eligibleChildInbounds
        .filter((ib) => !used.has(ib.id))
        .map<FallbackDraftRow>((ib) => {
          const derived = deriveChildFallbackDefaults(ib.id);
          return {
            rowKey: `fb-${++fallbackKeyRef.current}`,
            childId: ib.id,
            name: derived.name ?? '',
            alpn: derived.alpn ?? '',
            path: derived.path ?? '',
            dest: '',
            xver: derived.xver ?? 0,
          };
        });
      return additions.length > 0 ? [...prev, ...additions] : prev;
    });
  };

  const handleUpdateFallback = (rowKey: string, patch: Partial<FallbackDraftRow>) => {
    setFallbacks((prev) =>
      prev.map((r) => {
        if (r.rowKey !== rowKey) return r;
        if (
          'childId' in patch &&
          typeof patch.childId === 'number' &&
          patch.childId > 0 &&
          patch.childId !== r.childId
        ) {
          const isPristine = !r.name && !r.alpn && !r.path && !r.dest && r.xver === 0;
          if (isPristine) {
            return { ...r, ...patch, ...deriveChildFallbackDefaults(patch.childId) };
          }
        }
        return { ...r, ...patch };
      }),
    );
  };

  const handleMoveFallback = (idx: number, delta: -1 | 1) => {
    setFallbacks((prev) => {
      const target = idx + delta;
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      [next[idx], next[target]] = [next[target], next[idx]];
      return next;
    });
  };

  const handleRemoveFallback = (rowKey: string) => {
    setFallbacks((prev) => prev.filter((r) => r.rowKey !== rowKey));
  };

  const handleInlineRealityScan = async () => {
    setInlineScanning(true);
    try {
      const msg = await HttpUtil.post<RealityScanResult[]>(
        `/panel/api/nodes/scanReality/${nodeId}`,
        {
          targets: inlineScanQuery.trim(),
          port: 443,
          timeoutMs: 7000,
        },
        { silent: true },
      );
      if (msg.success && Array.isArray(msg.obj)) {
        setInlineScanResults(msg.obj.filter((r) => r.feasible).slice(0, 6));
        if (msg.obj.every((r) => !r.feasible)) {
          getMessage().info('未扫到满足 TLS1.3+H2+X25519 的目标，可换一批域名重试');
        }
      } else {
        getMessage().error(msg.msg || '探测失败，请确认当前节点在线');
      }
    } finally {
      setInlineScanning(false);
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
      setStep(0);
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
      setStep(2);
      return;
    }

    const activeFallbacks = fallbacks.filter(
      (r) => (r.childId && r.childId > 0) || r.dest.trim() !== '',
    );

    if (hasVlessDecryption && activeFallbacks.length > 0) {
      getMessage().error('VLESS ENC 服务端解密不能与 Fallbacks 回落同时启用，请先删除回落规则或清空 ENC 解密密钥');
      setStep(0);
      return;
    }

    if (activeFallbacks.length > 0 && !canHostFallbacks) {
      getMessage().error('Fallbacks 回落仅支持 VLESS / Trojan 搭配 TCP 传输与 TLS / REALITY 安全模式');
      setStep(0);
      return;
    }

    const baseForm =
      isEdit && editingRow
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
      nextSettings = {
        ...((createDefaultInboundSettings(protocol) ?? {}) as Record<string, unknown>),
      };
    }

    if (protocol === 'vless') {
      nextSettings.decryption = vlessDecryption.trim() || 'none';
      nextSettings.encryption = vlessEncryption.trim() || 'none';
      delete nextSettings.fallbacks;
    } else if (protocol === 'trojan') {
      delete nextSettings.fallbacks;
    } else if (protocol === 'shadowsocks') {
      nextSettings.method = ssMethod;
      nextSettings.password =
        ssPassword.trim() || RandomUtil.randomShadowsocksPassword(ssMethod);
      nextSettings.network = 'tcp,udp';
    }

    const effectiveNet = protocol === 'hysteria' ? 'hysteria' : network;

    if (effectiveNet === 'hysteria') {
      const hyErr = validateHysteriaTransportDraft(hysteriaDraft);
      if (hyErr) {
        getMessage().error(hyErr);
        setStep(1);
        return;
      }
    } else if (effectiveNet === 'xhttp') {
      const xhErr = validateXhttpTransportDraft(xhttpDraft);
      if (xhErr) {
        getMessage().error(xhErr);
        setStep(1);
        return;
      }
    }

    const streamSeed = fillStreamDefaults({
      ...((baseForm.streamSettings || {}) as Record<string, unknown>),
      network: effectiveNet,
      security: effectiveSec,
    });

    if (effectiveNet === 'hysteria') {
      applyHysteriaTransportDraft(streamSeed, hysteriaDraft);
    } else if (effectiveNet === 'ws') {
      streamSeed.wsSettings = {
        ...((streamSeed.wsSettings || {}) as Record<string, unknown>),
        path: wsPath.trim() || '/',
        host: wsHost.trim(),
      };
    } else if (effectiveNet === 'xhttp') {
      applyXhttpTransportDraft(streamSeed, xhttpDraft);
    } else if (effectiveNet === 'grpc') {
      streamSeed.grpcSettings = {
        ...((streamSeed.grpcSettings || {}) as Record<string, unknown>),
        serviceName: grpcServiceName.trim(),
      };
    } else if (effectiveNet === 'httpupgrade') {
      applyHttpUpgradeTransportDraft(streamSeed, httpUpgradeDraft);
    }

    if (effectiveSec === 'reality') {
      const prevReality = parseJsonRecord(streamSeed.realitySettings);
      const prevRealitySub = parseJsonRecord(prevReality.settings);
      const names = realityServerNames
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const sids = realityShortIds
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const nextReality: Record<string, unknown> = {
        show: typeof prevReality.show === 'boolean' ? prevReality.show : false,
        xver: typeof prevReality.xver === 'number' ? prevReality.xver : 0,
        ...prevReality,
        target: realityTarget.trim() || 'www.microsoft.com:443',
        serverNames: names.length > 0 ? names : ['www.microsoft.com'],
        privateKey: realityPrivateKey.trim(),
        minClientVer: typeof prevReality.minClientVer === 'string' ? prevReality.minClientVer : '',
        maxClientVer: typeof prevReality.maxClientVer === 'string' ? prevReality.maxClientVer : '',
        maxTimediff: typeof prevReality.maxTimediff === 'number' ? prevReality.maxTimediff : 0,
        shortIds: sids.length > 0 ? sids : [''],
        mldsa65Seed: typeof prevReality.mldsa65Seed === 'string' ? prevReality.mldsa65Seed : '',
        settings: {
          serverName: '',
          spiderX: '/',
          mldsa65Verify: '',
          ...prevRealitySub,
          fingerprint: realityFingerprint || 'chrome',
          publicKey: realityPublicKey.trim(),
        },
      };
      const upLimit = serializeLimitFallbackDraft(limitFallbackUpload);
      const downLimit = serializeLimitFallbackDraft(limitFallbackDownload);
      if (upLimit) {
        nextReality.limitFallbackUpload = upLimit;
      } else {
        delete nextReality.limitFallbackUpload;
      }
      if (downLimit) {
        nextReality.limitFallbackDownload = downLimit;
      } else {
        delete nextReality.limitFallbackDownload;
      }
      streamSeed.realitySettings = nextReality;
    } else if (effectiveSec === 'tls') {
      const prevTls = parseJsonRecord(streamSeed.tlsSettings);
      const prevTlsSub = parseJsonRecord(prevTls.settings);
      const prevCerts = Array.isArray(prevTls.certificates)
        ? (prevTls.certificates as Array<Record<string, unknown>>)
        : [];
      const preservedInlineCerts = prevCerts.filter(
        (c) => Array.isArray(c.certificate) && c.certificate.length > 0,
      );
      const pins = tlsCertPin
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

      streamSeed.tlsSettings = {
        ...prevTls,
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
            : preservedInlineCerts,
        settings: {
          echConfigList: '',
          ...prevTlsSub,
          fingerprint: tlsFingerprint,
          pinnedPeerCertSha256: pins,
          verifyPeerCertByName: tlsVerifyCertByName.trim(),
        },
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
      shareAddrStrategy,
      shareAddr: shareAddrStrategy === 'custom' ? shareAddr.trim() : '',
      forceDirectSub,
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

    const shouldSyncFallbacks =
      (protocol === 'vless' || protocol === 'trojan') &&
      (activeFallbacks.length > 0 || hadStoredFallbacks);

    const fallbackPayload = {
      fallbacks: activeFallbacks.map((item, idx) => ({
        childId: item.childId ?? 0,
        name: item.name.trim(),
        alpn: item.alpn.trim(),
        path: item.path.trim(),
        dest: item.dest.trim(),
        xver: Math.max(0, Math.min(2, Math.trunc(Number(item.xver) || 0))),
        sortOrder: idx,
      })),
    };

    setSaving(true);
    try {
      if (isEdit && typeof editingRow?.id === 'number' && hadStoredFallbacks && activeFallbacks.length === 0) {
        const clearFbMsg = await HttpUtil.post(
          `/panel/api/inbounds/${editingRow.id}/fallbacks`,
          { fallbacks: [] },
          { silentSuccess: true },
        );
        if (!clearFbMsg?.success) return;
      }

      const url =
        isEdit && typeof editingRow?.id === 'number'
          ? `/panel/api/inbounds/update/${editingRow.id}`
          : '/panel/api/inbounds/add';
      const msg = await HttpUtil.post<{ id?: number }>(url, wire);
      if (!msg?.success) return;

      const savedId =
        isEdit && typeof editingRow?.id === 'number'
          ? editingRow.id
          : typeof msg.obj?.id === 'number'
            ? msg.obj.id
            : 0;

      if (shouldSyncFallbacks && activeFallbacks.length > 0 && savedId > 0) {
        const fbMsg = await HttpUtil.post(
          `/panel/api/inbounds/${savedId}/fallbacks`,
          fallbackPayload,
          { silentSuccess: true },
        );
        if (!fbMsg?.success) return;
      }

      onOpenChange(false);
      onSaved();
    } finally {
      setSaving(false);
    }
  };

  return (
    <SideDrawer
      open={open}
      onOpenChange={onOpenChange}
      title={isEdit ? `编辑入站 · :${editingRow?.port ?? ''}` : '在此节点新建入站'}
      description="按步骤配置协议、传输与安全，保存后自动同步至此节点。客户端可在「用户」页统一勾选挂载。"
      widthClassName="max-w-2xl"
      footer={
        <div className="flex w-full items-center justify-between gap-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={step === 0}
            onClick={() => setStep((s) => Math.max(0, s - 1))}
          >
            <ChevronLeft className="h-4 w-4" />
            上一步
          </Button>
          <div className="flex items-center gap-2">
            <Button variant="secondary" onClick={() => onOpenChange(false)}>
              取消
            </Button>
            {step < STEPS.length - 1 ? (
              <Button type="button" variant="secondary" onClick={() => setStep((s) => s + 1)}>
                下一步
                <ChevronRight className="h-4 w-4" />
              </Button>
            ) : null}
            <Button disabled={saving} onClick={handleSave}>
              {saving ? '正在保存…' : isEdit ? '保存入站' : '创建入站'}
            </Button>
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-1.5 rounded-[12px] bg-[color:var(--xmb-card-inner)] p-1.5 sm:grid-cols-4">
          {STEPS.map((st) => (
            <button
              key={st.index}
              type="button"
              onClick={() => setStep(st.index)}
              className={`rounded-[8px] px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                step === st.index
                  ? 'bg-[color:var(--xmb-inbound)] text-white shadow-sm'
                  : 'text-[color:var(--xmb-text-muted)] hover:text-[color:var(--xmb-text)]'
              }`}
            >
              {st.title}
            </button>
          ))}
        </div>

        {step === 0 ? (
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <label className="block space-y-1 sm:col-span-2">
                <span className="text-xs font-medium text-[color:var(--xmb-text-muted)]">
                  入站备注
                </span>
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

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block space-y-1">
                <span className="text-xs font-medium text-[color:var(--xmb-text-muted)]">
                  监听端口 *
                </span>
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

            {protocol === 'vless' ? (
              <div className="xmb-inner space-y-3 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold text-[color:var(--xmb-text)]">
                      VLESS ENC（内层加密 / 抗量子密钥）
                    </span>
                    <Badge tone={hasVlessDecryption ? 'green' : 'neutral'}>
                      {selectedVlessAuthLabel}
                    </Badge>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <NativeSelect
                      aria-label="选择 VLESS ENC 算法"
                      value={vlessAuthPick}
                      onChange={(e) => setVlessAuthPick(e.target.value as VlessAuthKind)}
                      className="h-7 w-44 text-xs"
                    >
                      {VLESS_AUTH_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </NativeSelect>
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      disabled={genVlessEncLoading}
                      onClick={() => {
                        void handleGenerateVlessEnc();
                      }}
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      {genVlessEncLoading ? '生成中…' : '生成密钥'}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={handleClearVlessEnc}
                    >
                      清空
                    </Button>
                  </div>
                </div>

                <p className="text-[11px] leading-relaxed text-[color:var(--xmb-text-muted)]">
                  生成一对 ENC 密钥后客户端可选用 Vision，RAW / XHTTP 等传输也可搭配安全模式「无加密」使用；订阅与分享链接会自动携带客户端加密密钥。
                </p>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="block space-y-1">
                    <span className="text-xs text-[color:var(--xmb-text-muted)]">
                      服务端解密 Decryption
                    </span>
                    <Input
                      aria-label="VLESS 服务端解密 Decryption"
                      value={vlessDecryption}
                      onChange={(e) => setVlessDecryption(e.target.value)}
                      placeholder="none"
                      className="font-mono text-xs"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-xs text-[color:var(--xmb-text-muted)]">
                      客户端加密 Encryption
                    </span>
                    <Input
                      aria-label="VLESS 客户端加密 Encryption"
                      value={vlessEncryption}
                      onChange={(e) => setVlessEncryption(e.target.value)}
                      placeholder="none"
                      className="font-mono text-xs"
                    />
                  </label>
                </div>
              </div>
            ) : null}

            {protocol === 'vless' || protocol === 'trojan' ? (
              <div className="xmb-inner space-y-3 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold text-[color:var(--xmb-text)]">
                      Fallbacks 回落设置
                    </span>
                    <Badge tone={fallbacks.length > 0 ? 'primary' : 'neutral'}>
                      {fallbacks.length} 条
                    </Badge>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      disabled={!canHostFallbacks}
                      onClick={handleAddFallback}
                    >
                      <Plus className="h-3.5 w-3.5" />
                      添加回落
                    </Button>
                    {eligibleChildInbounds.length > 0 ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={!canHostFallbacks}
                        onClick={handleAddAllFallbacks}
                      >
                        一键添加本节点入站
                      </Button>
                    ) : null}
                  </div>
                </div>

                {!canHostFallbacks ? (
                  <p className="text-[11px] text-[color:var(--xmb-warn)]">
                    {hasVlessDecryption
                      ? '已启用 VLESS ENC 服务端解密：Xray 不允许同时启用 Fallbacks 回落（如需回落请先清空 ENC 密钥）。'
                      : 'Fallbacks 回落仅在传输协议为 TCP 且安全模式为 TLS 或 REALITY 时生效。'}
                  </p>
                ) : fallbacks.length === 0 ? (
                  <p className="text-[11px] text-[color:var(--xmb-text-muted)]">
                    尚未配置回落规则。可按 SNI / ALPN / Path 将非代理探测流量分流至本节点其他入站或本地 Web 服务端口。
                  </p>
                ) : null}

                {fallbacks.length > 0 ? (
                  <div className="space-y-2.5">
                    {fallbacks.map((fb, idx) => (
                      <div
                        key={fb.rowKey}
                        className="rounded-[10px] border border-[color:var(--xmb-border-subtle)] bg-[color:var(--xmb-card)] p-2.5 space-y-2"
                      >
                        <div className="flex items-center gap-1.5">
                          <NativeSelect
                            aria-label={`回落规则 ${idx + 1} 关联入站`}
                            value={fb.childId ? String(fb.childId) : '0'}
                            onChange={(e) => {
                              const picked = Number(e.target.value);
                              handleUpdateFallback(fb.rowKey, {
                                childId: picked > 0 ? picked : null,
                              });
                            }}
                            className="h-8 flex-1 text-xs"
                          >
                            <option value="0">手动指定目标地址 / 端口（不关联入站）</option>
                            {eligibleChildInbounds.map((ib) => (
                              <option key={ib.id} value={ib.id}>
                                {ib.remark || ib.tag || `#${ib.id}`} · {(ib.protocol || '').toUpperCase()}:{ib.port}
                              </option>
                            ))}
                          </NativeSelect>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7"
                            disabled={idx === 0}
                            aria-label={`上移回落规则 ${idx + 1}`}
                            onClick={() => handleMoveFallback(idx, -1)}
                          >
                            <ArrowUp className="h-3.5 w-3.5" />
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7"
                            disabled={idx === fallbacks.length - 1}
                            aria-label={`下移回落规则 ${idx + 1}`}
                            onClick={() => handleMoveFallback(idx, 1)}
                          >
                            <ArrowDown className="h-3.5 w-3.5" />
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7"
                            aria-label={`删除回落规则 ${idx + 1}`}
                            onClick={() => handleRemoveFallback(fb.rowKey)}
                          >
                            <Trash2 className="h-3.5 w-3.5 text-[color:var(--xmb-danger)]" />
                          </Button>
                        </div>

                        <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                          <label className="block space-y-0.5">
                            <span className="text-[11px] text-[color:var(--xmb-text-muted)]">
                              SNI
                            </span>
                            <Input
                              aria-label={`回落规则 ${idx + 1} SNI`}
                              value={fb.name}
                              onChange={(e) =>
                                handleUpdateFallback(fb.rowKey, { name: e.target.value })
                              }
                              placeholder="任意"
                              className="h-7 text-xs"
                            />
                          </label>
                          <label className="block space-y-0.5">
                            <span className="text-[11px] text-[color:var(--xmb-text-muted)]">
                              ALPN
                            </span>
                            <Input
                              aria-label={`回落规则 ${idx + 1} ALPN`}
                              value={fb.alpn}
                              onChange={(e) =>
                                handleUpdateFallback(fb.rowKey, { alpn: e.target.value })
                              }
                              placeholder="h2 / http/1.1"
                              className="h-7 text-xs"
                            />
                          </label>
                          <label className="block space-y-0.5">
                            <span className="text-[11px] text-[color:var(--xmb-text-muted)]">
                              Path
                            </span>
                            <Input
                              aria-label={`回落规则 ${idx + 1} Path`}
                              value={fb.path}
                              onChange={(e) =>
                                handleUpdateFallback(fb.rowKey, { path: e.target.value })
                              }
                              placeholder="/ws"
                              className="h-7 text-xs"
                            />
                          </label>
                          <label className="block space-y-0.5">
                            <span className="text-[11px] text-[color:var(--xmb-text-muted)]">
                              目标 Dest
                            </span>
                            <Input
                              aria-label={`回落规则 ${idx + 1} Dest`}
                              value={fb.dest}
                              onChange={(e) =>
                                handleUpdateFallback(fb.rowKey, { dest: e.target.value })
                              }
                              placeholder={fb.childId ? '自动推导' : '8080 或 127.0.0.1:80'}
                              className="h-7 font-mono text-xs"
                            />
                          </label>
                          <label className="block space-y-0.5">
                            <span className="text-[11px] text-[color:var(--xmb-text-muted)]">
                              xver
                            </span>
                            <NativeSelect
                              aria-label={`回落规则 ${idx + 1} xver`}
                              value={String(fb.xver)}
                              onChange={(e) =>
                                handleUpdateFallback(fb.rowKey, { xver: Number(e.target.value) || 0 })
                              }
                              className="h-7 text-xs"
                            >
                              <option value="0">0 (关闭)</option>
                              <option value="1">1 (PROXY v1)</option>
                              <option value="2">2 (PROXY v2)</option>
                            </NativeSelect>
                          </label>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}

        {step === 1 ? (
          <InboundTransportStep
            protocol={protocol}
            network={network}
            onNetworkChange={setNetwork}
            wsPath={wsPath}
            onWsPathChange={setWsPath}
            wsHost={wsHost}
            onWsHostChange={setWsHost}
            grpcServiceName={grpcServiceName}
            onGrpcServiceNameChange={setGrpcServiceName}
            httpUpgradeDraft={httpUpgradeDraft}
            onHttpUpgradeDraftChange={setHttpUpgradeDraft}
            xhttpDraft={xhttpDraft}
            onXhttpDraftChange={setXhttpDraft}
            hysteriaDraft={hysteriaDraft}
            onHysteriaDraftChange={setHysteriaDraft}
            siblingXhttpInbounds={siblingXhttpInbounds}
            nodeAddressHint={nodeAddress}
          />
        ) : null}

        {step === 2 ? (
          <div className="space-y-4">
            {protocol === 'shadowsocks' ? (
              <div className="xmb-inner p-4 text-xs text-[color:var(--xmb-text-muted)]">
                Shadowsocks 已自带 AEAD 传输加密（{ssMethod}），无需外层 TLS / REALITY。
              </div>
            ) : (
              <div className="xmb-inner space-y-3 p-3.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[color:var(--xmb-text)]">
                    传输层安全模式
                  </span>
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
                    <span className="text-xs text-[color:var(--xmb-text-muted)]">
                      Hysteria2 强制启用 TLS
                    </span>
                  )}
                </div>

                {security === 'reality' && protocol !== 'hysteria' ? (
                  <div className="space-y-3 pt-1">
                    <div className="rounded-[10px] border border-[color:var(--xmb-border-subtle)] bg-[color:var(--xmb-card)] p-2.5 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-medium text-[color:var(--xmb-text)]">
                          从当前节点就近探测 REALITY 伪装目标
                        </span>
                        <div className="flex items-center gap-1.5">
                          <Input
                            value={inlineScanQuery}
                            onChange={(e) => setInlineScanQuery(e.target.value)}
                            placeholder="留空扫推荐预设，或输入域名"
                            aria-label="候选探测域名"
                            className="h-7 w-44 text-xs"
                          />
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            disabled={inlineScanning}
                            onClick={() => {
                              void handleInlineRealityScan();
                            }}
                          >
                            <Radar
                              className={`h-3.5 w-3.5 ${inlineScanning ? 'animate-spin' : ''}`}
                            />
                            {inlineScanning ? '探测中…' : '本节点探测'}
                          </Button>
                        </div>
                      </div>

                      {inlineScanResults.length > 0 ? (
                        <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                          {inlineScanResults.map((item) => {
                            const sans =
                              Array.isArray(item.serverNames) && item.serverNames.length > 0
                                ? item.serverNames.slice(0, 3)
                                : [item.host];
                            return (
                              <button
                                key={item.target}
                                type="button"
                                onClick={() => {
                                  setRealityTarget(item.target);
                                  setRealityServerNames(sans.join(','));
                                  if (!realityPrivateKey.trim()) {
                                    void handleGenerateRealityKeys(true);
                                  }
                                }}
                                className="flex items-center justify-between rounded-md border border-[color:var(--xmb-border-subtle)] px-2.5 py-1.5 text-left text-xs hover:border-[color:var(--xmb-inbound)] cursor-pointer"
                              >
                                <span className="truncate font-mono">{item.target}</span>
                                <Badge tone="green">{item.latencyMs} ms · 选用</Badge>
                              </button>
                            );
                          })}
                        </div>
                      ) : null}
                    </div>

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
                      <span className="text-xs text-[color:var(--xmb-text-muted)]">
                        X25519 密钥对
                      </span>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        disabled={genKeyLoading}
                        onClick={() => {
                          void handleGenerateRealityKeys(false);
                        }}
                      >
                        <Sparkles className="h-3.5 w-3.5" />
                        {genKeyLoading ? '生成中…' : '一键生成密钥对'}
                      </Button>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <label className="block space-y-1">
                        <span className="text-xs text-[color:var(--xmb-text-muted)]">
                          私钥 PrivateKey *
                        </span>
                        <Input
                          value={realityPrivateKey}
                          onChange={(e) => setRealityPrivateKey(e.target.value)}
                          className="font-mono text-xs"
                        />
                      </label>
                      <label className="block space-y-1">
                        <span className="text-xs text-[color:var(--xmb-text-muted)]">
                          公钥 PublicKey *
                        </span>
                        <Input
                          value={realityPublicKey}
                          onChange={(e) => setRealityPublicKey(e.target.value)}
                          className="font-mono text-xs"
                        />
                      </label>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <label className="block space-y-1">
                        <span className="text-xs text-[color:var(--xmb-text-muted)]">
                          ShortIds（逗号分隔 hex）
                        </span>
                        <Input
                          value={realityShortIds}
                          onChange={(e) => setRealityShortIds(e.target.value)}
                          className="font-mono text-xs"
                        />
                      </label>
                      <label className="block space-y-1">
                        <span className="text-xs text-[color:var(--xmb-text-muted)]">
                          浏览器指纹模拟（uTLS Fingerprint）
                        </span>
                        <NativeSelect
                          aria-label="REALITY uTLS 浏览器指纹"
                          value={realityFingerprint}
                          onChange={(e) =>
                            setRealityFingerprint(e.target.value as UtlsFingerprint)
                          }
                        >
                          {REALITY_FINGERPRINT_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </NativeSelect>
                      </label>
                    </div>

                    <div className="rounded-[10px] border border-[color:var(--xmb-border-subtle)] bg-[color:var(--xmb-card)] p-2.5 space-y-2.5">
                      <button
                        type="button"
                        onClick={() => setLimitFallbackOpen((prev) => !prev)}
                        className="flex w-full items-center justify-between text-left text-xs font-medium text-[color:var(--xmb-text)] cursor-pointer"
                      >
                        <span>Fallbacks 限制（REALITY 探测回落流量限速）</span>
                        <ChevronDown
                          className={`h-4 w-4 text-[color:var(--xmb-text-muted)] transition-transform ${
                            limitFallbackOpen ? 'rotate-180' : ''
                          }`}
                        />
                      </button>

                      {limitFallbackOpen ? (
                        <div className="space-y-3 pt-1">
                          <p className="text-[11px] text-[color:var(--xmb-text-muted)]">
                            限制非代理连接转发到伪装目标网站的速率，防止服务器带宽被扫描器盗用（0 表示不限速）。
                          </p>

                          <div className="space-y-1.5">
                            <div className="text-xs font-medium text-[color:var(--xmb-text)]">
                              限制 Fallback 上传
                            </div>
                            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                              <label className="block space-y-0.5">
                                <span className="text-[11px] text-[color:var(--xmb-text-muted)]">
                                  全速阈值 afterBytes (B)
                                </span>
                                <Input
                                  type="number"
                                  min={0}
                                  aria-label="Fallback 上传全速阈值"
                                  value={limitFallbackUpload.afterBytes}
                                  onChange={(e) =>
                                    setLimitFallbackUpload((prev) => ({
                                      ...prev,
                                      afterBytes: e.target.value,
                                    }))
                                  }
                                  className="h-8 tabular-nums text-xs"
                                />
                              </label>
                              <label className="block space-y-0.5">
                                <span className="text-[11px] text-[color:var(--xmb-text-muted)]">
                                  速率上限 bytesPerSec (B/s)
                                </span>
                                <Input
                                  type="number"
                                  min={0}
                                  aria-label="Fallback 上传速率上限"
                                  value={limitFallbackUpload.bytesPerSec}
                                  onChange={(e) =>
                                    setLimitFallbackUpload((prev) => ({
                                      ...prev,
                                      bytesPerSec: e.target.value,
                                    }))
                                  }
                                  className="h-8 tabular-nums text-xs"
                                />
                              </label>
                              <label className="block space-y-0.5">
                                <span className="text-[11px] text-[color:var(--xmb-text-muted)]">
                                  突发速率 burstBytesPerSec
                                </span>
                                <Input
                                  type="number"
                                  min={0}
                                  aria-label="Fallback 上传突发速率"
                                  value={limitFallbackUpload.burstBytesPerSec}
                                  onChange={(e) =>
                                    setLimitFallbackUpload((prev) => ({
                                      ...prev,
                                      burstBytesPerSec: e.target.value,
                                    }))
                                  }
                                  className="h-8 tabular-nums text-xs"
                                />
                              </label>
                            </div>
                          </div>

                          <div className="space-y-1.5">
                            <div className="text-xs font-medium text-[color:var(--xmb-text)]">
                              限制 Fallback 下载
                            </div>
                            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                              <label className="block space-y-0.5">
                                <span className="text-[11px] text-[color:var(--xmb-text-muted)]">
                                  全速阈值 afterBytes (B)
                                </span>
                                <Input
                                  type="number"
                                  min={0}
                                  aria-label="Fallback 下载全速阈值"
                                  value={limitFallbackDownload.afterBytes}
                                  onChange={(e) =>
                                    setLimitFallbackDownload((prev) => ({
                                      ...prev,
                                      afterBytes: e.target.value,
                                    }))
                                  }
                                  className="h-8 tabular-nums text-xs"
                                />
                              </label>
                              <label className="block space-y-0.5">
                                <span className="text-[11px] text-[color:var(--xmb-text-muted)]">
                                  速率上限 bytesPerSec (B/s)
                                </span>
                                <Input
                                  type="number"
                                  min={0}
                                  aria-label="Fallback 下载速率上限"
                                  value={limitFallbackDownload.bytesPerSec}
                                  onChange={(e) =>
                                    setLimitFallbackDownload((prev) => ({
                                      ...prev,
                                      bytesPerSec: e.target.value,
                                    }))
                                  }
                                  className="h-8 tabular-nums text-xs"
                                />
                              </label>
                              <label className="block space-y-0.5">
                                <span className="text-[11px] text-[color:var(--xmb-text-muted)]">
                                  突发速率 burstBytesPerSec
                                </span>
                                <Input
                                  type="number"
                                  min={0}
                                  aria-label="Fallback 下载突发速率"
                                  value={limitFallbackDownload.burstBytesPerSec}
                                  onChange={(e) =>
                                    setLimitFallbackDownload((prev) => ({
                                      ...prev,
                                      burstBytesPerSec: e.target.value,
                                    }))
                                  }
                                  className="h-8 tabular-nums text-xs"
                                />
                              </label>
                            </div>
                          </div>
                        </div>
                      ) : null}
                    </div>
                  </div>
                ) : null}

                {security === 'tls' || protocol === 'hysteria' ? (
                  <div className="space-y-3 pt-1">
                    <p className="text-[11px] leading-relaxed text-[color:var(--xmb-text-muted)]">
                      {isLocalNode
                        ? '填写主控本机上的 TLS 证书与私钥绝对路径，以及客户端连接时使用的 SNI 域名。'
                        : '被控节点请填写该被控 VPS 本机上的证书与私钥绝对路径（例如在被控端通过 acme.sh 自动申请续期的路径）以及对应的 SNI 域名。'}
                    </p>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <label className="block space-y-1">
                        <span className="text-xs text-[color:var(--xmb-text-muted)]">
                          SNI 域名
                        </span>
                        <Input
                          aria-label="TLS SNI 域名"
                          value={tlsServerName}
                          onChange={(e) => setTlsServerName(e.target.value)}
                          placeholder="node.example.com"
                        />
                      </label>
                      <label className="block space-y-1">
                        <span className="text-xs text-[color:var(--xmb-text-muted)]">
                          客户端浏览器指纹（uTLS Fingerprint）
                        </span>
                        <NativeSelect
                          aria-label="TLS uTLS 浏览器指纹"
                          value={tlsFingerprint}
                          onChange={(e) => setTlsFingerprint(e.target.value as TlsFingerprint)}
                        >
                          {TLS_FINGERPRINT_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </NativeSelect>
                      </label>
                    </div>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <label className="block space-y-1">
                        <span className="text-xs text-[color:var(--xmb-text-muted)]">
                          节点本机证书路径（certificateFile）
                        </span>
                        <Input
                          aria-label="节点证书路径"
                          value={tlsCertFile}
                          onChange={(e) => setTlsCertFile(e.target.value)}
                          placeholder="/etc/ssl/cert.pem"
                          className="font-mono text-xs"
                        />
                      </label>
                      <label className="block space-y-1">
                        <span className="text-xs text-[color:var(--xmb-text-muted)]">
                          节点本机私钥路径（keyFile）
                        </span>
                        <Input
                          aria-label="节点私钥路径"
                          value={tlsKeyFile}
                          onChange={(e) => setTlsKeyFile(e.target.value)}
                          placeholder="/etc/ssl/key.pem"
                          className="font-mono text-xs"
                        />
                      </label>
                    </div>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <label className="block space-y-1">
                        <span className="text-xs text-[color:var(--xmb-text-muted)]">
                          证书 SHA-256 指纹固定（pinSHA256，可选）
                        </span>
                        <Input
                          aria-label="TLS 证书 SHA-256 指纹"
                          value={tlsCertPin}
                          onChange={(e) => setTlsCertPin(e.target.value)}
                          placeholder="自签证书可填 hex/base64 指纹，正规证书留空"
                          className="font-mono text-xs"
                        />
                      </label>
                      <label className="block space-y-1">
                        <span className="text-xs text-[color:var(--xmb-text-muted)]">
                          按名称校验证书（vcn，可选）
                        </span>
                        <Input
                          aria-label="按名称校验证书 vcn"
                          value={tlsVerifyCertByName}
                          onChange={(e) => setTlsVerifyCertByName(e.target.value)}
                          placeholder="留空默认按 SNI 校验"
                        />
                      </label>
                    </div>
                  </div>
                ) : null}
              </div>
            )}
          </div>
        ) : null}

        {step === 3 ? (
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="xmb-inner flex items-center justify-between px-3.5 py-2.5">
                <div>
                  <div className="text-sm font-medium text-[color:var(--xmb-text)]">
                    流量嗅探 Sniffing
                  </div>
                  <div className="text-xs text-[color:var(--xmb-text-muted)]">
                    HTTP / TLS / QUIC 域名识别（供节点分流规则使用）
                  </div>
                </div>
                <Switch
                  checked={sniffingEnabled}
                  onCheckedChange={setSniffingEnabled}
                  aria-label="启用流量嗅探"
                />
              </div>

              <div className="xmb-inner flex items-center justify-between px-3.5 py-2.5">
                <div>
                  <div className="text-sm font-medium text-[color:var(--xmb-text)]">
                    启用该入站
                  </div>
                  <div className="text-xs text-[color:var(--xmb-text-muted)]">
                    关闭后不写入节点运行配置
                  </div>
                </div>
                <Switch checked={enable} onCheckedChange={setEnable} aria-label="启用该入站" />
              </div>
            </div>

            <div className="xmb-inner flex items-center justify-between px-3.5 py-2.5">
              <div>
                <div className="text-sm font-medium text-[color:var(--xmb-text)]">
                  在订阅中强制保留本项
                </div>
                <div className="text-xs text-[color:var(--xmb-text-muted)]">
                  默认被转发规则指向时自动隐藏直连；开启后即使已配置中转，也在用户订阅中同时导出本入站直连链接
                </div>
              </div>
              <Switch
                checked={forceDirectSub}
                onCheckedChange={setForceDirectSub}
                aria-label="在订阅中强制保留本入站"
              />
            </div>

            <div className="xmb-inner grid grid-cols-1 gap-3 p-3.5 sm:grid-cols-2">
              <label className="block space-y-1">
                <span className="text-xs text-[color:var(--xmb-text-muted)]">
                  订阅分享链接连接地址
                </span>
                <NativeSelect
                  value={shareAddrStrategy}
                  onChange={(e) =>
                    setShareAddrStrategy(e.target.value as 'node' | 'listen' | 'custom')
                  }
                >
                  <option value="node">跟随节点对外地址 (推荐)</option>
                  <option value="listen">使用监听地址</option>
                  <option value="custom">自定义域名 / IP</option>
                </NativeSelect>
              </label>

              {shareAddrStrategy === 'custom' ? (
                <label className="block space-y-1">
                  <span className="text-xs text-[color:var(--xmb-text-muted)]">
                    自定义订阅连接域名 / IP
                  </span>
                  <Input
                    value={shareAddr}
                    onChange={(e) => setShareAddr(e.target.value)}
                    placeholder="cdn.example.com"
                  />
                </label>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>
    </SideDrawer>
  );
}
