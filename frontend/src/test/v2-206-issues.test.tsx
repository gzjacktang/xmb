import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { renderWithProviders } from './test-utils';
import { queryClient } from '@/queryClient';
import { EXAMPLES } from '@/generated/examples';
import type { Node, NodeFirewallView } from '@/generated/zod';
import { HttpUtil } from '@/utils';
import { buildClientSubUrl } from '@/lib/clients/share-links';
import { NodeInboundDrawer } from '@/features/nodes/NodeInboundDrawer';
import { NodeFirewallTab } from '@/features/nodes/NodeFirewallTab';
import SettingsPage from '@/features/settings/SettingsPage';

describe('v2.0.6 test issues (2.0.6-1 ~ 2.0.6-4)', () => {
  beforeEach(() => {
    queryClient.clear();
    vi.restoreAllMocks();
  });

  it('2.0.6-1: selects and persists REALITY uTLS fingerprint in NodeInboundDrawer', async () => {
    vi.spyOn(HttpUtil, 'get').mockImplementation(async (url: string) => {
      if (url === '/panel/api/server/getNewX25519Cert') {
        return {
          success: true,
          msg: '',
          obj: {
            privateKey: 'reality-priv-key',
            publicKey: 'reality-pub-key',
          },
        };
      }
      if (url.endsWith('/fallbacks')) {
        return { success: true, msg: '', obj: [] };
      }
      return { success: true, msg: '', obj: null };
    });

    const postSpy = vi.spyOn(HttpUtil, 'post').mockResolvedValue({
      success: true,
      msg: 'ok',
      obj: { id: 101 },
    });

    renderWithProviders(
      <NodeInboundDrawer
        open={true}
        onOpenChange={() => {}}
        nodeId={2}
        isLocalNode={false}
        editingRow={null}
        onSaved={() => {}}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '3. 安全与 REALITY' }));
    fireEvent.click(screen.getByRole('button', { name: '一键生成密钥对' }));
    await waitFor(() => {
      expect(HttpUtil.get).toHaveBeenCalledWith(
        '/panel/api/server/getNewX25519Cert',
        undefined,
        { silent: true },
      );
    });

    const fpSelect = screen.getByLabelText('REALITY uTLS 浏览器指纹') as HTMLSelectElement;
    expect(fpSelect.value).toBe('chrome');
    fireEvent.change(fpSelect, { target: { value: 'safari' } });
    expect(fpSelect.value).toBe('safari');

    fireEvent.click(screen.getByRole('button', { name: '创建入站' }));

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledTimes(1);
    });
    const sentPayload = postSpy.mock.calls[0]?.[1] as { streamSettings: string };
    const parsedStream = JSON.parse(sentPayload.streamSettings) as {
      realitySettings: { settings: { fingerprint: string } };
    };
    expect(parsedStream.realitySettings.settings.fingerprint).toBe('safari');
  });

  it('2.0.6-2: configures Hysteria2 UDP Hop, Congestion, Salamander, and remote TLS cert paths', async () => {
    vi.spyOn(HttpUtil, 'get').mockResolvedValue({ success: true, msg: '', obj: [] });
    const postSpy = vi.spyOn(HttpUtil, 'post').mockResolvedValue({
      success: true,
      msg: 'ok',
      obj: { id: 102 },
    });

    renderWithProviders(
      <NodeInboundDrawer
        open={true}
        onOpenChange={() => {}}
        nodeId={3}
        isLocalNode={false}
        editingRow={null}
        onSaved={() => {}}
      />,
    );

    const protoSelect = screen.getAllByRole('combobox')[0] as HTMLSelectElement;
    fireEvent.change(protoSelect, { target: { value: 'hysteria' } });

    fireEvent.click(screen.getByRole('button', { name: '2. 传输配置' }));
    fireEvent.click(screen.getByRole('switch', { name: '启用 Hysteria2 端口跳跃' }));
    fireEvent.change(screen.getByLabelText('Hysteria2 跳跃端口段'), {
      target: { value: '25000-45000' },
    });
    fireEvent.change(screen.getByLabelText('Hysteria2 跳跃间隔'), {
      target: { value: '8-15' },
    });

    fireEvent.change(screen.getByLabelText('Hysteria2 拥塞控制算法'), {
      target: { value: 'bbr' },
    });
    fireEvent.change(screen.getByLabelText('Hysteria2 BBR 档位'), {
      target: { value: 'aggressive' },
    });

    fireEvent.click(screen.getByRole('switch', { name: '启用 Salamander UDP 混淆' }));
    fireEvent.change(screen.getByLabelText('Salamander 混淆密码'), {
      target: { value: 'my-salamander-secret' },
    });

    fireEvent.click(screen.getByRole('button', { name: '3. 安全与 REALITY' }));
    fireEvent.change(screen.getByLabelText('TLS SNI 域名'), {
      target: { value: 'hy2.node.example.com' },
    });
    fireEvent.change(screen.getByLabelText('节点证书路径'), {
      target: { value: '/root/.acme.sh/hy2.node.example.com_ecc/fullchain.cer' },
    });
    fireEvent.change(screen.getByLabelText('节点私钥路径'), {
      target: { value: '/root/.acme.sh/hy2.node.example.com_ecc/hy2.node.example.com.key' },
    });
    fireEvent.change(screen.getByLabelText('TLS 证书 SHA-256 指纹'), {
      target: { value: 'abcd1234' },
    });

    fireEvent.click(screen.getByRole('button', { name: '创建入站' }));

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledTimes(1);
    });
    const sentPayload = postSpy.mock.calls[0]?.[1] as { streamSettings: string };
    const parsedStream = JSON.parse(sentPayload.streamSettings) as {
      network: string;
      security: string;
      finalmask: {
        quicParams: {
          congestion: string;
          bbrProfile: string;
          udpHop: { ports: string; interval: string };
        };
        udp: Array<{ type: string; settings: { password: string } }>;
      };
      tlsSettings: {
        serverName: string;
        alpn: string[];
        certificates: Array<{ certificateFile: string; keyFile: string }>;
        settings: { pinnedPeerCertSha256: string[] };
      };
    };

    expect(parsedStream.network).toBe('hysteria');
    expect(parsedStream.security).toBe('tls');
    expect(parsedStream.finalmask.quicParams).toEqual({
      congestion: 'bbr',
      bbrProfile: 'aggressive',
      udpHop: { ports: '25000-45000', interval: '8-15' },
    });
    expect(parsedStream.finalmask.udp).toEqual([
      { type: 'salamander', settings: { password: 'my-salamander-secret' } },
    ]);
    expect(parsedStream.tlsSettings.serverName).toBe('hy2.node.example.com');
    expect(parsedStream.tlsSettings.alpn).toEqual(['h3']);
    expect(parsedStream.tlsSettings.certificates[0]?.certificateFile).toBe(
      '/root/.acme.sh/hy2.node.example.com_ecc/fullchain.cer',
    );
    expect(parsedStream.tlsSettings.settings.pinnedPeerCertSha256).toEqual(['abcd1234']);
  });

  it('2.0.6-2: NodeFirewallTab shows UDP Hop redirect summary and applies protocol-aware port conflict checks', async () => {
    const fakeNode: Node = {
      ...(EXAMPLES.Node as Node),
      id: 5,
      name: 'hy2-agent',
      mode: 'agent',
    };
    const fwView: NodeFirewallView = {
      ...(EXAMPLES.NodeFirewallView as NodeFirewallView),
      nodeId: 5,
      fwEnabled: true,
      fwSshPort: 22282,
      fwSshEnabled: true,
      fwAutoEnabled: true,
      fwCustomEnabled: true,
      safetyRules: [
        { action: 'accept', proto: 'tcp', portFrom: 22282, portTo: 22282, remark: 'SSH' },
      ],
      autoRules: [
        { action: 'accept', proto: 'udp', portFrom: 8443, portTo: 8443, remark: 'Hy2' },
        {
          action: 'accept',
          proto: 'udp',
          portFrom: 20000,
          portTo: 50000,
          redirectToPort: 8443,
          remark: '端口跳跃 · Hy2 (→ :8443)',
        },
      ],
      customRules: [],
    };

    vi.spyOn(HttpUtil, 'get').mockResolvedValue({ success: true, msg: '', obj: fwView });
    const postSpy = vi.spyOn(HttpUtil, 'post').mockResolvedValue({
      success: true,
      msg: 'ok',
      obj: {},
    });

    renderWithProviders(<NodeFirewallTab node={fakeNode} onUpdated={() => {}} />);

    await waitFor(() => {
      expect(screen.getByText(/重定向 → :8443/)).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: '新增' }));
    const portInputs = screen.getAllByRole('spinbutton');
    fireEvent.change(portInputs[portInputs.length - 2]!, { target: { value: '25000' } });
    fireEvent.change(portInputs[portInputs.length - 1]!, { target: { value: '25000' } });

    const protoSelects = screen.getAllByRole('combobox');
    const protoSelect = protoSelects[protoSelects.length - 1]!;
    fireEvent.change(protoSelect, { target: { value: 'udp' } });
    const saveBtn = screen.getByRole('button', { name: '保存规则' }) as HTMLButtonElement;
    expect(saveBtn.disabled).toBe(true);

    fireEvent.change(protoSelect, { target: { value: 'tcp' } });
    expect(saveBtn.disabled).toBe(false);

    fireEvent.click(saveBtn);
    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(
        '/panel/api/nodes/firewall/rules/add/5',
        expect.objectContaining({
          proto: 'tcp',
          portFrom: 25000,
          portTo: 25000,
        }),
      );
    });
  });

  it('2.0.6-3: configures XHTTP separated downloadSettings + advanced options and HTTPUpgrade options', async () => {
    vi.spyOn(HttpUtil, 'get').mockResolvedValue({ success: true, msg: '', obj: [] });
    const postSpy = vi.spyOn(HttpUtil, 'post').mockResolvedValue({
      success: true,
      msg: 'ok',
      obj: { id: 103 },
    });

    const validPubKey = 'AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE';

    const { unmount } = renderWithProviders(
      <NodeInboundDrawer
        open={true}
        onOpenChange={() => {}}
        nodeId={2}
        isLocalNode={false}
        nodeAddress="dl-node.example.com"
        editingRow={null}
        siblingInbounds={[
          {
            id: 55,
            remark: 'Sibling-XHTTP',
            protocol: 'vless',
            port: 9443,
            streamSettings: JSON.stringify({
              network: 'xhttp',
              security: 'reality',
              xhttpSettings: { path: '/dl-fast', host: 'dl.host.test' },
              realitySettings: {
                serverNames: ['www.apple.com'],
                shortIds: ['1a2b'],
                settings: { publicKey: validPubKey, fingerprint: 'firefox', spiderX: '/sp' },
              },
            }),
          },
        ]}
        onSaved={() => {}}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '2. 传输配置' }));
    const netSelect = screen.getAllByRole('combobox')[0] as HTMLSelectElement;
    fireEvent.change(netSelect, { target: { value: 'xhttp' } });

    fireEvent.change(screen.getByLabelText('XHTTP Path'), { target: { value: '/up-cdn' } });
    fireEvent.change(screen.getByLabelText('XHTTP 传输模式'), { target: { value: 'packet-up' } });

    fireEvent.click(screen.getByRole('switch', { name: '启用 XHTTP 独立下载通道' }));
    fireEvent.change(screen.getByLabelText('从已有 XHTTP 入站带入下载通道参数'), {
      target: { value: '55' },
    });

    expect((screen.getByLabelText('XHTTP 下载通道地址') as HTMLInputElement).value).toBe(
      'dl-node.example.com',
    );
    expect((screen.getByLabelText('XHTTP 下载通道端口') as HTMLInputElement).value).toBe('9443');
    expect((screen.getByLabelText('XHTTP 下载通道 Path') as HTMLInputElement).value).toBe(
      '/dl-fast',
    );

    fireEvent.click(screen.getByRole('button', { name: /高级传输选项/ }));
    fireEvent.change(screen.getByLabelText('XHTTP Padding 字节范围'), {
      target: { value: '200-800' },
    });
    fireEvent.click(screen.getByRole('button', { name: '添加请求头' }));
    fireEvent.change(screen.getByLabelText('请求头 1 名称'), {
      target: { value: 'X-Custom-Edge' },
    });
    fireEvent.change(screen.getByLabelText('请求头 1 值'), {
      target: { value: 'cf-worker' },
    });

    fireEvent.click(screen.getByRole('button', { name: '3. 安全与 REALITY' }));
    fireEvent.click(screen.getByRole('button', { name: '无加密' }));
    fireEvent.click(screen.getByRole('button', { name: '创建入站' }));

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledTimes(1);
    });
    const xhttpPayload = postSpy.mock.calls[0]?.[1] as { streamSettings: string };
    const parsedXhttp = JSON.parse(xhttpPayload.streamSettings) as {
      xhttpSettings: {
        path: string;
        mode: string;
        xPaddingBytes: string;
        headers: Record<string, string>;
        downloadSettings: {
          network: string;
          address: string;
          port: number;
          security: string;
          xhttpSettings: { path: string; host: string };
          realitySettings: {
            password: string;
            serverName: string;
            shortId: string;
            fingerprint: string;
          };
        };
      };
    };

    expect(parsedXhttp.xhttpSettings.path).toBe('/up-cdn');
    expect(parsedXhttp.xhttpSettings.mode).toBe('packet-up');
    expect(parsedXhttp.xhttpSettings.xPaddingBytes).toBe('200-800');
    expect(parsedXhttp.xhttpSettings.headers).toEqual({ 'X-Custom-Edge': 'cf-worker' });
    expect(parsedXhttp.xhttpSettings.downloadSettings).toMatchObject({
      network: 'xhttp',
      address: 'dl-node.example.com',
      port: 9443,
      security: 'reality',
      xhttpSettings: { path: '/dl-fast', host: 'dl.host.test' },
      realitySettings: {
        password: validPubKey,
        serverName: 'www.apple.com',
        shortId: '1a2b',
        fingerprint: 'firefox',
      },
    });

    unmount();
    postSpy.mockClear();

    renderWithProviders(
      <NodeInboundDrawer
        open={true}
        onOpenChange={() => {}}
        nodeId={2}
        isLocalNode={false}
        editingRow={null}
        onSaved={() => {}}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '2. 传输配置' }));
    fireEvent.change(screen.getAllByRole('combobox')[0]!, { target: { value: 'httpupgrade' } });
    fireEvent.change(screen.getByLabelText('HTTPUpgrade Path'), {
      target: { value: '/hu-path' },
    });
    fireEvent.change(screen.getByLabelText('HTTPUpgrade Host'), {
      target: { value: 'hu.example.com' },
    });
    fireEvent.click(
      screen.getByRole('switch', { name: '启用 HTTPUpgrade Accept Proxy Protocol' }),
    );
    fireEvent.click(screen.getByRole('button', { name: '添加请求头' }));
    fireEvent.change(screen.getByLabelText('请求头 1 名称'), {
      target: { value: 'X-Forwarded-Proto' },
    });
    fireEvent.change(screen.getByLabelText('请求头 1 值'), {
      target: { value: 'https' },
    });

    fireEvent.click(screen.getByRole('button', { name: '3. 安全与 REALITY' }));
    fireEvent.click(screen.getByRole('button', { name: '无加密' }));
    fireEvent.click(screen.getByRole('button', { name: '创建入站' }));

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledTimes(1);
    });
    const huPayload = postSpy.mock.calls[0]?.[1] as { streamSettings: string };
    const parsedHu = JSON.parse(huPayload.streamSettings) as {
      httpupgradeSettings: {
        path: string;
        host: string;
        acceptProxyProtocol: boolean;
        headers: Record<string, string>;
      };
    };
    expect(parsedHu.httpupgradeSettings).toEqual({
      path: '/hu-path',
      host: 'hu.example.com',
      acceptProxyProtocol: true,
      headers: { 'X-Forwarded-Proto': 'https' },
    });
  });

  it('2.0.6-4: supports omitting port and custom subscription base URI in buildClientSubUrl and SettingsPage', async () => {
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
        buildClientSubUrl('tok123', { subPath: 's', webDomain: 'panel.example.com' }),
      ).toBe('https://panel.example.com:20223/s/tok123');

      expect(
        buildClientSubUrl('tok123', {
          subPath: 's',
          webDomain: 'panel.example.com',
          subNoPort: true,
        }),
      ).toBe('https://panel.example.com/s/tok123');

      expect(
        buildClientSubUrl('tok123', {
          subPath: 's',
          webDomain: 'panel.example.com',
          subURI: 'https://sub.cf-edge.example.com/',
        }),
      ).toBe('https://sub.cf-edge.example.com/s/tok123');

      expect(
        buildClientSubUrl('tok123', {
          subPath: 's',
          subURI: 'https://sub.cf-edge.example.com/s/',
        }),
      ).toBe('https://sub.cf-edge.example.com/s/tok123');

      vi.spyOn(HttpUtil, 'get').mockResolvedValue({ success: true, msg: '', obj: [] });
      const postSpy = vi.spyOn(HttpUtil, 'post').mockImplementation(async (url: string) => {
        if (url === '/panel/api/setting/all') {
          return {
            success: true,
            msg: '',
            obj: {
              webListen: '',
              webDomain: 'panel.example.com',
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
            },
          };
        }
        return { success: true, msg: 'ok', obj: null };
      });

      renderWithProviders(<SettingsPage />);

      await waitFor(() => {
        expect(screen.getByText('对外订阅链接配置')).toBeTruthy();
      });

      expect(screen.getByText('https://panel.example.com:20223/s/<SubID>')).toBeTruthy();

      fireEvent.click(screen.getByRole('switch', { name: '订阅地址省略端口' }));
      expect(screen.getByText('https://panel.example.com/s/<SubID>')).toBeTruthy();

      fireEvent.click(screen.getByRole('button', { name: '保存配置' }));
      await waitFor(() => {
        expect(postSpy).toHaveBeenCalledWith(
          '/panel/api/setting/update',
          expect.objectContaining({
            subPath: 's',
            subNoPort: true,
          }),
        );
      });
    } finally {
      Object.defineProperty(window, 'location', {
        configurable: true,
        value: originalLocation,
      });
    }
  });
});
