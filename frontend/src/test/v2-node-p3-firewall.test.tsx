import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { renderWithProviders } from './test-utils';
import { queryClient } from '@/queryClient';
import { EXAMPLES } from '@/generated/examples';
import type { Forward, ForwardShareLink, Node, NodeFirewallView } from '@/generated/zod';
import { HttpUtil } from '@/utils';
import { NodeFirewallTab } from '@/features/nodes/NodeFirewallTab';
import { loadClientShareLinks } from '@/lib/clients/share-links';
import type { ClientRecord } from '@/schemas/client';

const mockNode: Node = {
  ...(EXAMPLES.Node as Node),
  id: 15,
  name: 'SG-Landing-01',
  mode: 'agent',
  role: 'landing',
  status: 'online',
  enable: true,
  firewallBackend: 'nftables',
};

describe('XMB v2 P3 node firewall tab & countdown banner', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    queryClient.clear();
  });

  it('renders three rule groups, ruleset diff, and 60s confirm/rollback banner', async () => {
    const mockView: NodeFirewallView = {
      nodeId: 15,
      fwEnabled: true,
      fwSshPort: 22,
      fwSshEnabled: true,
      fwAutoEnabled: true,
      fwCustomEnabled: true,
      safetyRules: [
        { action: 'accept', proto: 'tcp', portFrom: 22, portTo: 22, remark: 'SSH 远程登录保底' },
      ],
      autoRules: [
        { action: 'accept', proto: 'tcp', portFrom: 443, portTo: 443, remark: '入站联动 · VLESS-443' },
      ],
      customRules: [
        {
          id: 1,
          nodeId: 15,
          action: 'accept',
          proto: 'tcp',
          portFrom: 8080,
          portTo: 8080,
          source: '203.0.113.0/24',
          remark: '反代回源',
          enable: true,
          sortOrder: 1,
          createdAt: 1700000000,
          updatedAt: 1700000000,
        },
      ],
      desiredRuleset:
        'table inet xmb {}\ndelete table inet xmb\ntable inet xmb {\n  chain input {\n    tcp dport 22 accept\n    tcp dport 443 accept\n    ip saddr 203.0.113.0/24 tcp dport 8080 accept\n  }\n}\n',
      desiredHash: 'abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890',
      appliedRuleset:
        'table inet xmb {}\ndelete table inet xmb\ntable inet xmb {\n  chain input {\n    tcp dport 22 accept\n  }\n}\n',
      appliedHash: '1111111111111111111111111111111111111111111111111111111111111111',
      hasDiff: true,
      offline: false,
      backend: 'nftables',
      nftInstalled: true,
      ufwActive: false,
      ufwRules: [],
      pending: true,
      pendingHash: 'abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890',
      rollbackDeadline: Date.now() + 55000,
    };

    vi.spyOn(HttpUtil, 'get').mockResolvedValue({
      success: true,
      msg: '',
      obj: mockView,
    });

    const postSpy = vi.spyOn(HttpUtil, 'post').mockResolvedValue({
      success: true,
      msg: 'ok',
      obj: { ok: true, appliedHash: mockView.pendingHash },
    });

    renderWithProviders(<NodeFirewallTab node={mockNode} onUpdated={() => {}} />);

    await waitFor(() => {
      expect(screen.getByText(/防火墙新规则验证中/)).toBeTruthy();
    });

    expect(screen.getByText('1. 保护组 (1)')).toBeTruthy();
    expect(screen.getByText('2. 自动关联组 (1)')).toBeTruthy();
    expect(screen.getByText('3. 自定义组 (1)')).toBeTruthy();
    expect(screen.getByText('SSH 远程登录保底')).toBeTruthy();
    expect(screen.getByText('入站联动 · VLESS-443')).toBeTruthy();
    expect(screen.getByText('反代回源')).toBeTruthy();
    expect(screen.getByText(/\+ .*ip saddr 203\.0\.113\.0\/24 tcp dport 8080 accept/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '新增' }));
    const startInput = screen.getByLabelText(/起始端口/) as HTMLInputElement;
    fireEvent.change(startInput, { target: { value: '22' } });
    expect(screen.getByText(/端口 22 已在「保护组」中管理/)).toBeTruthy();
    expect((screen.getByRole('button', { name: '保存规则' }) as HTMLButtonElement).disabled).toBe(true);

    fireEvent.change(startInput, { target: { value: '443' } });
    expect(screen.getByText(/端口 443 已在「自动关联组」中管理/)).toBeTruthy();
    expect((screen.getByRole('button', { name: '保存规则' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: '取消' }));

    fireEvent.click(screen.getByRole('button', { name: '确认保留当前规则' }));

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(
        '/panel/api/nodes/firewall/confirm/15',
        { hash: mockView.pendingHash },
      );
    });
  });

  it('shows UFW takeover prompt when ufwActive is true and calls takeover endpoint', async () => {
    const ufwView: NodeFirewallView = {
      nodeId: 15,
      fwEnabled: false,
      fwSshPort: 22,
      fwSshEnabled: true,
      fwAutoEnabled: true,
      fwCustomEnabled: true,
      safetyRules: [],
      autoRules: [],
      customRules: [],
      desiredRuleset: 'table inet xmb {}\ndelete table inet xmb\n',
      desiredHash: '2222222222222222222222222222222222222222222222222222222222222222',
      appliedRuleset: '',
      appliedHash: '',
      hasDiff: false,
      offline: false,
      backend: 'ufw-active',
      nftInstalled: true,
      ufwActive: true,
      ufwRules: [
        {
          number: 1,
          raw: '[ 1] 51820/udp ALLOW IN Anywhere',
          action: 'accept',
          proto: 'udp',
          portFrom: 51820,
          portTo: 51820,
        },
      ],
      pending: false,
    };

    vi.spyOn(HttpUtil, 'get').mockResolvedValue({
      success: true,
      msg: '',
      obj: ufwView,
    });

    const postSpy = vi.spyOn(HttpUtil, 'post').mockResolvedValue({
      success: true,
      msg: 'ok',
      obj: { ok: true, appliedHash: 'abc', previousHash: 'def', rollbackDeadline: Date.now() + 60000 },
    });

    renderWithProviders(<NodeFirewallTab node={mockNode} onUpdated={() => {}} />);

    await waitFor(() => {
      expect(screen.getByText(/检测到此节点正在运行 UFW 防火墙/)).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: '导入 UFW 规则并切换至 nftables' }));

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(
        '/panel/api/nodes/firewall/takeover/15',
        { rollbackSecs: 60 },
      );
    });
  });

  it('omits direct landing share links when a relay forward is configured for that inbound', async () => {
    const client: ClientRecord = {
      id: 7,
      email: 'alice@xmb',
      subId: 'subalice01',
      enable: true,
      inboundIds: [101, 102],
    } as ClientRecord;

    vi.spyOn(HttpUtil, 'get').mockImplementation(async (url: string) => {
      if (url === '/panel/api/forwards/list') {
        const fwds: Forward[] = [
          {
            ...(EXAMPLES.Forward as Forward),
            id: 55,
            enable: true,
            autoDisabled: false,
            targetInboundId: 101,
            clientId: undefined,
          },
        ];
        return { success: true, msg: '', obj: fwds };
      }
      if (url === '/panel/api/forwards/links/55') {
        const links: ForwardShareLink[] = [
          {
            clientId: 7,
            clientEmail: 'alice@xmb',
            remark: '主控 → zouter',
            link: 'vless://11111111-2222-3333-4444-555555555555@relay.example.com:30100?security=none&type=tcp#%E4%B8%BB%E6%8E%A7%20%E2%86%92%20zouter',
          },
        ];
        return { success: true, msg: '', obj: links };
      }
      if (url === '/panel/api/inbounds/get/101') {
        throw new Error('direct inbound 101 must not be exported when relay forward is configured');
      }
      if (url === '/panel/api/inbounds/get/102') {
        return {
          success: true,
          msg: '',
          obj: {
            id: 102,
            port: 8443,
            protocol: 'vless',
            remark: 'US-Direct',
            enable: true,
            tag: 'us-vless',
            listen: '',
            settings: JSON.stringify({
              clients: [
                {
                  id: '11111111-2222-3333-4444-555555555555',
                  email: 'alice@xmb',
                  enable: true,
                },
              ],
              decryption: 'none',
            }),
            streamSettings: JSON.stringify({ network: 'tcp', security: 'none' }),
            sniffing: JSON.stringify({ enabled: false, destOverride: [] }),
          },
        };
      }
      return { success: false, msg: 'not found', obj: null };
    });

    const links = await loadClientShareLinks(client, {
      101: { id: 101, remark: 'zzz', protocol: 'vless', port: 443, tag: 'z-443', nodeAddress: 'zouter.example.com' },
      102: { id: 102, remark: 'US-Direct', protocol: 'vless', port: 8443, tag: 'us-vless', nodeAddress: 'us.example.com' },
    });

    expect(links).toHaveLength(2);
    expect(links[0]).toContain('@relay.example.com:30100');
    expect(links[1]).toContain('@us.example.com:8443');
    expect(links.some((u) => u.includes('zouter.example.com'))).toBe(false);
  });
});
