import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { QueryProvider } from '@/api/QueryProvider';
import { renderWithProviders } from './test-utils';
import { queryClient } from '@/queryClient';
import { EXAMPLES } from '@/generated/examples';
import type { AgentNodeProvisionResult, Node, NodeFirewallView } from '@/generated/zod';
import { HttpUtil } from '@/utils';
import { getMessage } from '@/utils/messageBus';
import { NodeInboundDrawer } from '@/features/nodes/NodeInboundDrawer';
import { ForwardFormDrawer } from '@/features/forwards/ForwardFormDrawer';
import { NodeFirewallTab } from '@/features/nodes/NodeFirewallTab';
import { NodeFormDrawer } from '@/features/nodes/NodeFormDrawer';
import { NodeAgentLogsTab } from '@/features/nodes/NodeAgentLogsTab';
import { UserFormDrawer } from '@/features/users/UserFormDrawer';

describe('TEST_ISSUES regression coverage', () => {
  beforeEach(() => {
    queryClient.clear();
    vi.restoreAllMocks();
  });

  it('supports VLESS ENC key generation, Fallbacks rules, and REALITY limitFallback in NodeInboundDrawer', async () => {
    vi.spyOn(HttpUtil, 'get').mockImplementation(async (url: string) => {
      if (url === '/panel/api/server/getNewVlessEnc') {
        return {
          success: true,
          msg: '',
          obj: {
            auths: [
              {
                id: 'x25519',
                label: 'X25519 (native)',
                decryption: 'mlkem768x25519plus.native.600s.server-dec-key',
                encryption: 'mlkem768x25519plus.native.0rtt.client-enc-key',
              },
            ],
          },
        };
      }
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

    const postSpy = vi.spyOn(HttpUtil, 'post').mockImplementation(async (url: string) => {
      if (url === '/panel/api/inbounds/add') {
        return { success: true, msg: 'ok', obj: { id: 88 } };
      }
      return { success: true, msg: 'ok', obj: {} };
    });

    const onSaved = vi.fn();
    renderWithProviders(
      <NodeInboundDrawer
        open={true}
        onOpenChange={() => {}}
        nodeId={2}
        isLocalNode={false}
        editingRow={null}
        siblingInbounds={[
          {
            id: 77,
            remark: 'WS-Child',
            protocol: 'vless',
            port: 10086,
            streamSettings: JSON.stringify({
              network: 'ws',
              wsSettings: { path: '/ws-sub' },
            }),
          },
        ]}
        onSaved={onSaved}
      />,
    );

    expect(screen.getByText(/VLESS ENC/)).toBeTruthy();
    expect(screen.getByText('Fallbacks 回落设置')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '生成密钥' }));
    await waitFor(() => {
      const decInput = screen.getByLabelText('VLESS 服务端解密 Decryption') as HTMLInputElement;
      expect(decInput.value).toBe('mlkem768x25519plus.native.600s.server-dec-key');
    });

    fireEvent.click(screen.getByRole('button', { name: '清空' }));
    expect(
      (screen.getByLabelText('VLESS 服务端解密 Decryption') as HTMLInputElement).value,
    ).toBe('none');

    fireEvent.click(screen.getByRole('button', { name: '添加回落' }));
    fireEvent.change(screen.getByLabelText('回落规则 1 关联入站'), {
      target: { value: '77' },
    });
    expect((screen.getByLabelText('回落规则 1 Path') as HTMLInputElement).value).toBe('/ws-sub');

    fireEvent.click(screen.getByRole('button', { name: '3. 安全与 REALITY' }));
    fireEvent.click(screen.getByRole('button', { name: '一键生成密钥对' }));
    await waitFor(() => {
      expect(HttpUtil.get).toHaveBeenCalledWith(
        '/panel/api/server/getNewX25519Cert',
        undefined,
        { silent: true },
      );
    });

    fireEvent.click(screen.getByRole('button', { name: /Fallbacks 限制/ }));
    fireEvent.change(screen.getByLabelText('Fallback 下载速率上限'), {
      target: { value: '262144' },
    });

    fireEvent.click(screen.getByRole('button', { name: '4. 嗅探与高级' }));
    const sniffingSwitch = screen.getByRole('switch', { name: '启用流量嗅探' });
    expect(sniffingSwitch.getAttribute('aria-checked')).toBe('false');

    fireEvent.click(screen.getByRole('button', { name: '创建入站' }));

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(
        '/panel/api/inbounds/add',
        expect.objectContaining({
          protocol: 'vless',
          sniffing: JSON.stringify({ enabled: false }),
          streamSettings: expect.stringContaining('"limitFallbackDownload"'),
        }),
      );
      expect(postSpy).toHaveBeenCalledWith(
        '/panel/api/inbounds/88/fallbacks',
        {
          fallbacks: [
            expect.objectContaining({
              childId: 77,
              path: '/ws-sub',
              sortOrder: 0,
            }),
          ],
        },
        { silentSuccess: true },
      );
      expect(onSaved).toHaveBeenCalledTimes(1);
    });
  });

  it('preserves user relay/landing selections across WS node updates and allows clearing expiry in ForwardFormDrawer', async () => {
    vi.spyOn(HttpUtil, 'get').mockResolvedValue({ success: true, msg: '', obj: [] });
    const postSpy = vi.spyOn(HttpUtil, 'post').mockResolvedValue({
      success: true,
      msg: 'ok',
      obj: null,
    });

    const masterNode: Node = {
      ...(EXAMPLES.Node as Node),
      id: 1,
      name: '主控',
      mode: 'local',
      role: 'landing',
      publicHost: 'master.example.com',
    };
    const zouterNode: Node = {
      ...(EXAMPLES.Node as Node),
      id: 2,
      name: 'zouter',
      mode: 'agent',
      role: 'landing',
      publicHost: 'zouter.example.com',
    };
    const inboundsA = [
      { id: 10, remark: 'Master-IB', protocol: 'vless', port: 443, nodeId: 1 },
      { id: 20, remark: 'Zouter-IB', protocol: 'vless', port: 8443, nodeId: 2 },
    ];

    const { rerender } = renderWithProviders(
      <ForwardFormDrawer
        open={true}
        onOpenChange={() => {}}
        nodes={[masterNode, zouterNode]}
        inbounds={inboundsA}
      />,
    );

    const relaySelect = screen.getByLabelText('中转入口节点') as HTMLSelectElement;
    const inboundSelect = screen.getByLabelText('选择目标落地入站') as HTMLSelectElement;

    fireEvent.change(relaySelect, { target: { value: '1' } });
    fireEvent.change(inboundSelect, { target: { value: '20' } });
    expect(relaySelect.value).toBe('1');
    expect(inboundSelect.value).toBe('20');

    rerender(
      <QueryProvider>
        <ForwardFormDrawer
          open={true}
          onOpenChange={() => {}}
          nodes={[
            { ...masterNode, liveUp: 1024 },
            { ...zouterNode, liveUp: 2048 },
          ]}
          inbounds={[...inboundsA]}
        />
      </QueryProvider>,
    );

    expect((screen.getByLabelText('中转入口节点') as HTMLSelectElement).value).toBe('1');
    expect((screen.getByLabelText('选择目标落地入站') as HTMLSelectElement).value).toBe('20');

    expect(screen.getByText('永久有效（不过期）')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '+30 天' }));
    expect(screen.queryByText('永久有效（不过期）')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '清空（永久）' }));
    expect(screen.getByText('永久有效（不过期）')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '创建并热更新' }));

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(
        '/panel/api/forwards/add',
        expect.objectContaining({
          relayNodeId: 1,
          targetInboundId: 20,
          expiryTime: 0,
        }),
      );
    });
  });

  it('does not show false success toast when saving SSH port fails in NodeFirewallTab', async () => {
    const mockNode: Node = {
      ...(EXAMPLES.Node as Node),
      id: 2,
      name: 'zouter',
      mode: 'agent',
    };
    const mockView: NodeFirewallView = {
      nodeId: 2,
      fwEnabled: true,
      fwSshPort: 22,
      detectedSshPort: 22282,
      fwSshEnabled: true,
      fwAutoEnabled: true,
      fwCustomEnabled: true,
      safetyRules: [],
      autoRules: [],
      customRules: [],
      desiredRuleset: 'table inet xmb {}\n',
      desiredHash: '1111111111111111',
      appliedRuleset: 'table inet xmb {}\n',
      appliedHash: '1111111111111111',
      hasDiff: false,
      offline: false,
      backend: 'nftables',
      nftInstalled: true,
      ufwActive: false,
      ufwRules: [],
      pending: false,
    };

    vi.spyOn(HttpUtil, 'get').mockResolvedValue({
      success: true,
      msg: '',
      obj: mockView,
    });
    vi.spyOn(HttpUtil, 'post').mockResolvedValueOnce({
      success: false,
      msg: '模拟保存失败',
      obj: null,
    });

    const msgApi = getMessage();
    const successSpy = vi.spyOn(msgApi, 'success');
    const errorSpy = vi.spyOn(msgApi, 'error');

    renderWithProviders(<NodeFirewallTab node={mockNode} onUpdated={() => {}} />);

    await waitFor(() => {
      expect(screen.getByText(/检测到节点实际 SSH 监听端口：22282/)).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: '保存端口' }));

    await waitFor(() => {
      expect(errorSpy).toHaveBeenCalledWith('模拟保存失败');
    });
    expect(successSpy).not.toHaveBeenCalled();
  });

  it('allows creating a user without attaching any node inbounds in UserFormDrawer', async () => {
    vi.spyOn(HttpUtil, 'get').mockResolvedValue({ success: true, msg: '', obj: [] });
    const onSave = vi.fn().mockResolvedValue(true);

    renderWithProviders(
      <UserFormDrawer
        open={true}
        onOpenChange={() => {}}
        mode="add"
        client={null}
        hydrated={null}
        inbounds={[
          { id: 10, remark: 'Node1-VLESS', protocol: 'vless', port: 443, tag: 'n1-443', nodeId: 1 },
        ]}
        onSave={onSave}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '清空' }));
    expect(screen.getByText('挂载节点入站（已选 0/1）')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '创建用户' }));

    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({
          isEdit: false,
          inboundIds: [],
        }),
      );
    });
  });

  it('allows creating an agent node with empty publicHost/address in NodeFormDrawer', async () => {
    const provision: AgentNodeProvisionResult = {
      ...(EXAMPLES.AgentNodeProvisionResult as AgentNodeProvisionResult),
      node: {
        ...(EXAMPLES.Node as Node),
        id: 12,
        name: 'auto-ip-node',
        address: '',
        publicHost: '',
      },
    };
    const postSpy = vi.spyOn(HttpUtil, 'post').mockResolvedValue({
      success: true,
      msg: 'ok',
      obj: provision,
    });
    const onSaved = vi.fn();

    renderWithProviders(
      <NodeFormDrawer
        open={true}
        onOpenChange={() => {}}
        mode="add"
        node={null}
        onSaved={onSaved}
      />,
    );

    fireEvent.change(screen.getByPlaceholderText('例如 JP-Tokyo-01'), {
      target: { value: 'auto-ip-node' },
    });
    fireEvent.click(screen.getByRole('button', { name: '创建并获取安装命令' }));

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(
        '/panel/api/nodes/add',
        expect.objectContaining({
          name: 'auto-ip-node',
          address: '',
          publicHost: '',
        }),
        expect.anything(),
      );
    });
    expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ masterWsUrl: provision.masterWsUrl }));
  });

  it('displays outdated agent badge and triggers remote agent upgrade in NodeAgentLogsTab', async () => {
    const outdatedNode: Node = {
      ...(EXAMPLES.Node as Node),
      id: 9,
      name: 'jp-edge-9',
      mode: 'agent',
      status: 'online',
      agentVersion: '2.0.2',
      agentLatestVersion: '2.0.3',
      agentUpgradeState: '',
      agentUpgradeError: '',
    };
    vi.spyOn(HttpUtil, 'get').mockResolvedValue({
      success: true,
      msg: '',
      obj: { lines: [], offline: false },
    });
    const postSpy = vi.spyOn(HttpUtil, 'post').mockResolvedValue({
      success: true,
      msg: '已下发 Agent 升级',
      obj: { ...outdatedNode, agentUpgradeState: 'restarting', agentUpgradeTarget: '2.0.3' },
    });

    renderWithProviders(
      <NodeAgentLogsTab
        node={outdatedNode}
        onOpenInstallModal={() => {}}
        onRotateToken={() => {}}
        onRestartXray={async () => {}}
        restartingXray={false}
      />,
    );

    expect(screen.getByText('待升级 → 2.0.3')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '升级 Agent' }));

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith('/panel/api/nodes/upgradeAgent/9');
    });
  });
});
