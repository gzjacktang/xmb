export type ExternalProxyFormMode = 'none' | 'shadowsocks' | 'vless' | 'raw';

export interface ExternalProxyFormState {
  mode: ExternalProxyFormMode;
  rawUri: string;
  ssMethod: string;
  ssPassword: string;
  vlessUuid: string;
  vlessFlow: string;
  network: 'tcp' | 'ws' | 'grpc' | 'xhttp' | 'httpupgrade';
  transportHost: string;
  transportPath: string;
  grpcServiceName: string;
  xhttpMode: string;
  security: 'none' | 'tls' | 'reality';
  sni: string;
  fingerprint: string;
  alpn: string;
  realityPublicKey: string;
  realityShortId: string;
  realitySpiderX: string;
}

export const EXTERNAL_SS_CIPHERS = [
  '2022-blake3-aes-128-gcm',
  '2022-blake3-aes-256-gcm',
  '2022-blake3-chacha20-poly1305',
  'aes-256-gcm',
  'aes-128-gcm',
  'chacha20-ietf-poly1305',
] as const;

export function createDefaultExternalProxyState(): ExternalProxyFormState {
  return {
    mode: 'none',
    rawUri: '',
    ssMethod: '2022-blake3-aes-128-gcm',
    ssPassword: '',
    vlessUuid: '',
    vlessFlow: '',
    network: 'tcp',
    transportHost: '',
    transportPath: '/',
    grpcServiceName: '',
    xhttpMode: 'auto',
    security: 'none',
    sni: '',
    fingerprint: 'chrome',
    alpn: '',
    realityPublicKey: '',
    realityShortId: '',
    realitySpiderX: '/',
  };
}

function encodeBase64UrlUtf8(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = '';
  for (const b of bytes) {
    binary += String.fromCharCode(b);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decodeBase64FlexibleUtf8(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const std = trimmed.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (std.length % 4)) % 4;
  try {
    const bin = atob(std + '='.repeat(padLen));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      bytes[i] = bin.charCodeAt(i);
    }
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

function formatHostForUri(host: string): string {
  const clean = host.trim().replace(/^\[|\]$/g, '');
  return clean.includes(':') ? `[${clean}]` : clean;
}

function splitAuthorityHostPort(authorityHostPort: string): { host: string; port: number } | null {
  const trimmed = authorityHostPort.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('[')) {
    const closeIdx = trimmed.indexOf(']');
    if (closeIdx <= 1 || trimmed[closeIdx + 1] !== ':') return null;
    const host = trimmed.slice(1, closeIdx);
    const port = Number(trimmed.slice(closeIdx + 2));
    if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
    return { host, port };
  }
  const colonIdx = trimmed.lastIndexOf(':');
  if (colonIdx <= 0) return null;
  const host = trimmed.slice(0, colonIdx).trim();
  const port = Number(trimmed.slice(colonIdx + 1).trim());
  if (!host || !Number.isInteger(port) || port < 1 || port > 65535) return null;
  return { host, port };
}

export interface ParsedExternalLinkInfo {
  state: ExternalProxyFormState;
  host: string;
  port: number;
  remark: string;
}

const KNOWN_VLESS_QUERY_KEYS = new Set([
  'type',
  'encryption',
  'security',
  'flow',
  'host',
  'path',
  'serviceName',
  'mode',
  'sni',
  'fp',
  'alpn',
  'pbk',
  'sid',
  'spx',
]);

export function parseExternalProxyUriToState(raw: string): ParsedExternalLinkInfo | null {
  const base = createDefaultExternalProxyState();
  const trimmed = raw.trim();
  if (!trimmed || /[\r\n]/.test(trimmed)) return null;
  const schemeIdx = trimmed.indexOf('://');
  if (schemeIdx <= 0) return null;
  const scheme = trimmed.slice(0, schemeIdx).toLowerCase();
  const rest = trimmed.slice(schemeIdx + 3);

  if (scheme === 'vmess') {
    const hashIdx = rest.indexOf('#');
    const body = hashIdx >= 0 ? rest.slice(0, hashIdx) : rest;
    const decoded = decodeBase64FlexibleUtf8(body);
    if (!decoded) return null;
    try {
      const obj = JSON.parse(decoded) as Record<string, unknown>;
      const host = typeof obj.add === 'string' ? obj.add.trim() : '';
      const port = Number(obj.port);
      if (!host || !Number.isInteger(port) || port < 1 || port > 65535) return null;
      return {
        state: { ...base, mode: 'raw', rawUri: trimmed },
        host,
        port,
        remark: typeof obj.ps === 'string' ? obj.ps.trim() : '',
      };
    } catch {
      return null;
    }
  }

  if (!['ss', 'vless', 'trojan', 'hysteria2', 'hy2', 'socks'].includes(scheme)) {
    return null;
  }

  let beforeHash = rest;
  let remark = '';
  const hashIdx = rest.indexOf('#');
  if (hashIdx >= 0) {
    beforeHash = rest.slice(0, hashIdx);
    try {
      remark = decodeURIComponent(rest.slice(hashIdx + 1)).trim();
    } catch {
      remark = rest.slice(hashIdx + 1).trim();
    }
  }

  let beforeQuery = beforeHash;
  let queryString = '';
  const qIdx = beforeHash.indexOf('?');
  if (qIdx >= 0) {
    beforeQuery = beforeHash.slice(0, qIdx);
    queryString = beforeHash.slice(qIdx + 1);
  }

  const slashIdx = beforeQuery.indexOf('/');
  const authority = slashIdx >= 0 ? beforeQuery.slice(0, slashIdx) : beforeQuery;
  const atIdx = authority.lastIndexOf('@');

  if (scheme === 'ss') {
    if (atIdx < 0) {
      const decoded = decodeBase64FlexibleUtf8(authority);
      if (!decoded) return null;
      const innerAt = decoded.lastIndexOf('@');
      if (innerAt <= 0) return null;
      const creds = decoded.slice(0, innerAt);
      const colonIdx = creds.indexOf(':');
      const hp = splitAuthorityHostPort(decoded.slice(innerAt + 1));
      if (colonIdx <= 0 || !hp) return null;
      return {
        state: {
          ...base,
          mode: 'shadowsocks',
          rawUri: trimmed,
          ssMethod: creds.slice(0, colonIdx),
          ssPassword: creds.slice(colonIdx + 1),
        },
        host: hp.host,
        port: hp.port,
        remark,
      };
    }

    const userPart = authority.slice(0, atIdx);
    const hp = splitAuthorityHostPort(authority.slice(atIdx + 1));
    if (!userPart || !hp) return null;
    if (queryString) {
      return {
        state: { ...base, mode: 'raw', rawUri: trimmed },
        host: hp.host,
        port: hp.port,
        remark,
      };
    }
    let creds: string;
    if (userPart.includes(':')) {
      try {
        creds = decodeURIComponent(userPart);
      } catch {
        creds = userPart;
      }
    } else {
      creds = decodeBase64FlexibleUtf8(userPart) ?? '';
    }
    const colonIdx = creds.indexOf(':');
    if (colonIdx <= 0) {
      return {
        state: { ...base, mode: 'raw', rawUri: trimmed },
        host: hp.host,
        port: hp.port,
        remark,
      };
    }
    return {
      state: {
        ...base,
        mode: 'shadowsocks',
        rawUri: trimmed,
        ssMethod: creds.slice(0, colonIdx),
        ssPassword: creds.slice(colonIdx + 1),
      },
      host: hp.host,
      port: hp.port,
      remark,
    };
  }

  if (atIdx <= 0) return null;
  const userinfo = authority.slice(0, atIdx);
  const hp = splitAuthorityHostPort(authority.slice(atIdx + 1));
  if (!hp) return null;

  if (scheme !== 'vless') {
    return {
      state: { ...base, mode: 'raw', rawUri: trimmed },
      host: hp.host,
      port: hp.port,
      remark,
    };
  }

  const params = new URLSearchParams(queryString);
  for (const key of params.keys()) {
    if (!KNOWN_VLESS_QUERY_KEYS.has(key)) {
      return {
        state: { ...base, mode: 'raw', rawUri: trimmed },
        host: hp.host,
        port: hp.port,
        remark,
      };
    }
  }
  const enc = params.get('encryption') || 'none';
  if (enc !== 'none') {
    return {
      state: { ...base, mode: 'raw', rawUri: trimmed },
      host: hp.host,
      port: hp.port,
      remark,
    };
  }
  const rawNet = (params.get('type') || 'tcp').toLowerCase();
  if (!['tcp', 'ws', 'grpc', 'xhttp', 'httpupgrade'].includes(rawNet)) {
    return {
      state: { ...base, mode: 'raw', rawUri: trimmed },
      host: hp.host,
      port: hp.port,
      remark,
    };
  }
  const rawSec = (params.get('security') || 'none').toLowerCase();
  if (!['none', 'tls', 'reality'].includes(rawSec)) {
    return {
      state: { ...base, mode: 'raw', rawUri: trimmed },
      host: hp.host,
      port: hp.port,
      remark,
    };
  }

  let uuid: string;
  try {
    uuid = decodeURIComponent(userinfo);
  } catch {
    uuid = userinfo;
  }

  return {
    state: {
      ...base,
      mode: 'vless',
      rawUri: trimmed,
      vlessUuid: uuid,
      vlessFlow: params.get('flow') || '',
      network: rawNet as ExternalProxyFormState['network'],
      transportHost: params.get('host') || '',
      transportPath: params.get('path') || '/',
      grpcServiceName: params.get('serviceName') || '',
      xhttpMode: params.get('mode') || 'auto',
      security: rawSec as ExternalProxyFormState['security'],
      sni: params.get('sni') || '',
      fingerprint: params.get('fp') || 'chrome',
      alpn: params.get('alpn') || '',
      realityPublicKey: params.get('pbk') || '',
      realityShortId: params.get('sid') || '',
      realitySpiderX: params.get('spx') || '/',
    },
    host: hp.host,
    port: hp.port,
    remark,
  };
}

export function buildExternalProxyUriFromState(
  state: ExternalProxyFormState,
  targetHost: string,
  targetPort: number,
  remark?: string,
): { uri: string; error?: string } {
  if (state.mode === 'none') {
    return { uri: '' };
  }
  if (state.mode === 'raw') {
    const raw = state.rawUri.trim();
    if (!raw) {
      return { uri: '', error: '请粘贴有效的外部代理分享链接（如 ss:// 或 vless://）' };
    }
    if (!parseExternalProxyUriToState(raw)) {
      return { uri: '', error: '外部代理分享链接格式无效，请检查协议、凭据与端口' };
    }
    return { uri: raw };
  }

  const host = targetHost.trim();
  if (!host || !Number.isInteger(targetPort) || targetPort < 1 || targetPort > 65535) {
    return { uri: '', error: '请先填写有效的外部目标地址与端口（1–65535）' };
  }
  const hostPort = `${formatHostForUri(host)}:${targetPort}`;
  const hashPart = remark?.trim() ? `#${encodeURIComponent(remark.trim())}` : '';

  if (state.mode === 'shadowsocks') {
    const pass = state.ssPassword.trim();
    if (!pass) {
      return { uri: '', error: '请填写外部 Shadowsocks 密码' };
    }
    const method = state.ssMethod.trim() || '2022-blake3-aes-128-gcm';
    const userinfo = encodeBase64UrlUtf8(`${method}:${pass}`);
    return { uri: `ss://${userinfo}@${hostPort}${hashPart}` };
  }

  const uuid = state.vlessUuid.trim();
  if (!uuid) {
    return { uri: '', error: '请填写外部 VLESS UUID' };
  }
  if (state.security === 'reality' && !state.realityPublicKey.trim()) {
    return { uri: '', error: 'VLESS REALITY 需要填写 PublicKey (pbk)' };
  }

  const params = new URLSearchParams();
  params.set('type', state.network);
  params.set('encryption', 'none');
  params.set('security', state.security);
  if (state.vlessFlow.trim()) {
    params.set('flow', state.vlessFlow.trim());
  }
  if (state.network === 'ws' || state.network === 'httpupgrade' || state.network === 'xhttp') {
    if (state.transportHost.trim()) params.set('host', state.transportHost.trim());
    if (state.transportPath.trim()) params.set('path', state.transportPath.trim());
    if (state.network === 'xhttp' && state.xhttpMode.trim()) {
      params.set('mode', state.xhttpMode.trim());
    }
  } else if (state.network === 'grpc') {
    if (state.grpcServiceName.trim()) params.set('serviceName', state.grpcServiceName.trim());
  }

  if (state.security === 'tls') {
    if (state.sni.trim()) params.set('sni', state.sni.trim());
    if (state.fingerprint.trim()) params.set('fp', state.fingerprint.trim());
    if (state.alpn.trim()) params.set('alpn', state.alpn.trim());
  } else if (state.security === 'reality') {
    params.set('pbk', state.realityPublicKey.trim());
    if (state.sni.trim()) params.set('sni', state.sni.trim());
    if (state.fingerprint.trim()) params.set('fp', state.fingerprint.trim());
    if (state.realityShortId.trim()) params.set('sid', state.realityShortId.trim());
    if (state.realitySpiderX.trim()) params.set('spx', state.realitySpiderX.trim());
  }

  return {
    uri: `vless://${encodeURIComponent(uuid)}@${hostPort}?${params.toString()}${hashPart}`,
  };
}
