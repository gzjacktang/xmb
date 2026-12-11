import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { renderWithProviders } from './test-utils';
import { queryClient } from '@/queryClient';
import { HttpUtil } from '@/utils';
import { buildClientSubUrl } from '@/lib/clients/share-links';
import { AllSettingSchema } from '@/schemas/setting';
import SettingsPage from '@/features/settings/SettingsPage';
import { NodeInstallModal } from '@/features/nodes/NodeInstallModal';
import { NodeAgentLogsTab } from '@/features/nodes/NodeAgentLogsTab';
import type { AgentNodeProvisionResult, Node } from '@/generated/zod';

function makeAgentNode(overrides: Partial<Node> = {}): Node {
  return {
    id: 12,
    name: 'hk-edge-1',
    remark: '',
    scheme: 'https',
    address: '198.51.100.12',
    port: 443,
    basePath: '/',
    apiToken: '',
    enable: true,
    allowPrivateAddress: false,
    tlsVerifyMode: 'verify',
    pinnedCertSha256: '',
    inboundSyncMode: 'all',
    inboundTags: [],
    outboundTag: '',
    mode: 'agent',
    role: 'landing',
    countryCode: 'HK',
    provider: '',
    publicHost: '198.51.100.12',
    sortOrder: 0,
    quotaBytes: 0,
    quotaMode: 'both',
    quotaResetDay: 1,
    quotaAction: 'alert',
    periodUp: 0,
    periodDown: 0,
    periodStart: 0,
    quotaExceeded: false,
    fwEnabled: false,
    fwSshPort: 22,
    fwSshPortCustom: false,
    fwSshEnabled: true,
    fwAutoEnabled: true,
    fwCustomEnabled: true,
    agentVersion: '2.0.8',
    configRev: 3,
    appliedRev: 3,
    activeMasterUrl: 'wss://xmb.example.com/xmb-agent/ws',
    guid: 'guid-12',
    status: 'online',
    lastHeartbeat: 1700000000,
    latencyMs: 25,
    xrayVersion: '26.10.31',
    panelVersion: '2.0.8',
    lastError: '',
    xrayState: 'running',
    xrayError: '',
    configDirty: false,
    configDirtyAt: 0,
    inboundCount: 1,
    forwardCount: 0,
    clientCount: 1,
    onlineCount: 0,
    activeCount: 1,
    disabledCount: 0,
    depletedCount: 0,
    inboundUp: 0,
    inboundDown: 0,
    liveUp: 0,
    liveDown: 0,
    createdAt: 0,
    updatedAt: 0,
    ...overrides,
  };
}

describe('v2.0.7-1 CDN / 反代 Agent 接入与对外地址', () => {
  beforeEach(() => {
    queryClient.clear();
    vi.restoreAllMocks();
  });

  it('订阅地址优先级：subURI > publicBaseURL + subPath > 域名与端口', () => {
    const originalLocation = window.location;
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: {
        ...originalLocation,
        protocol: 'https:',
        hostname: 'panel.example.com',
        port: '20223',
      },
    });
    try {
      expect(
        buildClientSubUrl('abc123', {
          subPath: 'sub',
          webDomain: 'panel.example.com',
          publicBaseURL: 'https://xmb.example.com',
        }),
      ).toBe('https://xmb.example.com/sub/abc123');

      expect(
        buildClientSubUrl('abc123', {
          subPath: 'sub',
          webDomain: 'panel.example.com',
          publicBaseURL: 'https://xmb.example.com',
          subURI: 'https://custom-sub.example.com',
        }),
      ).toBe('https://custom-sub.example.com/sub/abc123');

      expect(
        buildClientSubUrl('abc123', {
          subPath: 'sub',
          webDomain: 'panel.example.com',
          publicBaseURL: '',
          subNoPort: false,
        }),
      ).toBe('https://panel.example.com:20223/sub/abc123');
    } finally {
      Object.defineProperty(window, 'location', {
        configurable: true,
        value: originalLocation,
      });
    }
  });

  it('AllSettingSchema 校验 CDN 模式必填 publicBaseURL 且禁止带路径', () => {
    const missingBase = AllSettingSchema.safeParse({
      agentConnectMode: 'cdn',
      publicBaseURL: '',
    });
    expect(missingBase.success).toBe(false);

    const badPath = AllSettingSchema.safeParse({
      agentConnectMode: 'cdn',
      publicBaseURL: 'https://xmb.example.com/subpath',
    });
    expect(badPath.success).toBe(false);

    const validCdn = AllSettingSchema.safeParse({
      agentConnectMode: 'cdn',
      publicBaseURL: 'https://xmb.example.com',
      agentDirectHost: 'agent.example.com',
      trustCloudflare: true,
    });
    expect(validCdn.success).toBe(true);
  });

  it('SettingsPage 展示对外地址、Agent 接入模式、CF 真实 IP 与批量下发', async () => {
    vi.spyOn(HttpUtil, 'get').mockResolvedValue({ success: true, msg: '', obj: [] });
    const postSpy = vi.spyOn(HttpUtil, 'post').mockImplementation(async (url: string) => {
      if (url === '/panel/api/setting/all') {
        return {
          success: true,
          msg: '',
          obj: {
            webListen: '',
            webDomain: 'xmb.example.com',
            webPort: 20223,
            webCertFile: '',
            webKeyFile: '',
            webBasePath: '/',
            sessionMaxAge: 360,
            trustedProxyCIDRs: '127.0.0.1/32',
            pageSize: 25,
            expireDiff: 0,
            trafficDiff: 0,
            datepicker: 'gregorian',
            twoFactorEnable: false,
            twoFactorToken: '',
            externalTrafficInformEnable: false,
            externalTrafficInformURI: '',
            restartXrayOnClientDisable: true,
            agentAutoUpgrade: true,
            timeLocation: 'Asia/Shanghai',
            subPath: 's',
            subNoPort: false,
            subURI: '',
            publicBaseURL: 'https://xmb.example.com',
            agentConnectMode: 'direct',
            agentDirectHost: 'agent.example.com',
            trustCloudflare: false,
            masterPublicKey: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
          },
        };
      }
      if (url === '/panel/api/nodes/updateMasterEndpointsAll') {
        return {
          success: true,
          msg: 'ok',
          obj: {
            updated: 2,
            unsupported: 1,
            failed: 0,
            offline: 0,
            items: [
              {
                nodeId: 3,
                nodeName: 'old-node',
                status: 'unsupported',
                error: '需重跑安装命令',
              },
            ],
          },
        };
      }
      return { success: true, msg: 'ok', obj: null };
    });

    renderWithProviders(<SettingsPage />);

    await waitFor(() => {
      expect(screen.getByText('对外地址、Agent 接入与 Cloudflare 适配')).toBeTruthy();
    });

    expect(screen.getByText('https://xmb.example.com/s/<SubID>')).toBeTruthy();
    expect(screen.getByText('主控 Ed25519 主机公钥（--master-key）')).toBeTruthy();
    expect(screen.getByText('AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '下发至所有在线节点' }));
    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith('/panel/api/nodes/updateMasterEndpointsAll');
      expect(screen.getByText('成功 2')).toBeTruthy();
      expect(screen.getByText('需重装 1')).toBeTruthy();
    });

    fireEvent.click(screen.getByText('经 CDN / 反代'));
    fireEvent.click(screen.getByRole('switch', { name: '信任 Cloudflare 真实来源 IP' }));
    fireEvent.click(screen.getByRole('button', { name: '保存配置' }));

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(
        '/panel/api/setting/update',
        expect.objectContaining({
          publicBaseURL: 'https://xmb.example.com',
          agentConnectMode: 'cdn',
          agentDirectHost: 'agent.example.com',
          trustCloudflare: true,
        }),
      );
    });
  });

  it('NodeInstallModal 展示 Cloudflare 检测提示、Ed25519 端到端加密与备用地址', () => {
    const info: AgentNodeProvisionResult = {
      node: makeAgentNode(),
      nodeToken: 'xmbt_plain_token',
      masterWsUrl: 'wss://xmb.example.com/xmb-agent/ws',
      masterPublicKey: 'BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=',
      certSha256: '',
      insecureSkipTlsVerify: false,
      installCommand:
        "curl -fsSL https://example.com/install-agent.sh | sudo bash -s -- --master 'wss://xmb.example.com/xmb-agent/ws' --token 'xmbt_plain_token' --master-key 'BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=' --no-pin --fallback-master 'wss://agent.example.com:20223/xmb-agent/ws' --fallback-no-pin --fallback-insecure-tls",
      connectMode: 'cdn',
      usePin: false,
      cloudflareDetected: true,
      fallbacks: [
        {
          masterUrl: 'wss://agent.example.com:20223/xmb-agent/ws',
          certSha256: '',
          insecureSkipTlsVerify: true,
        },
      ],
    };

    renderWithProviders(
      <NodeInstallModal
        open
        onOpenChange={vi.fn()}
        nodeId={12}
        info={info}
        onUpdatedInfo={vi.fn()}
      />,
    );

    expect(screen.getByText('检测到面板在 Cloudflare 后面')).toBeTruthy();
    expect(screen.getByRole('button', { name: '前往系统设置' })).toBeTruthy();
    expect(screen.getByText('经 CDN / 反代')).toBeTruthy();
    expect(screen.getByText('Ed25519 + X25519 端到端加密')).toBeTruthy();
    expect(screen.getByText('BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=')).toBeTruthy();
    expect(screen.getByText('wss://agent.example.com:20223/xmb-agent/ws')).toBeTruthy();
    expect(screen.getByText('端到端加密（--fallback-insecure-tls）')).toBeTruthy();
  });

  it('NodeAgentLogsTab 展示当前接入地址、端到端加密状态、需重装状态并支持一键同步接入地址', async () => {
    vi.spyOn(HttpUtil, 'get').mockResolvedValue({ success: true, msg: '', obj: { lines: [], offline: false } });
    const postSpy = vi.spyOn(HttpUtil, 'post').mockResolvedValue({ success: true, msg: 'ok', obj: makeAgentNode() });

    renderWithProviders(
      <NodeAgentLogsTab
        node={makeAgentNode({
          agentE2e: true,
          activeMasterUrl: 'wss://xmb.example.com/xmb-agent/ws',
          endpointSyncState: 'unsupported',
          endpointSyncError: '该 Agent 版本过旧，请重跑安装命令',
        })}
        onOpenInstallModal={vi.fn()}
        onRotateToken={vi.fn()}
        onRestartXray={async () => {}}
        restartingXray={false}
      />,
    );

    expect(screen.getByText('Ed25519 + X25519 加密')).toBeTruthy();
    expect(screen.getByText('wss://xmb.example.com/xmb-agent/ws')).toBeTruthy();
    expect(screen.getByText('需重装')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '同步接入地址' }));
    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith('/panel/api/nodes/updateMasterEndpoints/12');
    });
  });
});
