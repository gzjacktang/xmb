import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { renderWithProviders } from './test-utils';
import { queryClient } from '@/queryClient';
import { EXAMPLES } from '@/generated/examples';
import type { Forward, Node } from '@/generated/zod';
import { HttpUtil } from '@/utils';
import ForwardsPage from '@/features/forwards/ForwardsPage';
import { ForwardFormDrawer } from '@/features/forwards/ForwardFormDrawer';
import { NodeFormDrawer } from '@/features/nodes/NodeFormDrawer';
import { NodeForwardsTab } from '@/features/nodes/NodeForwardsTab';
import { MiniTopology } from '@/features/overview/MiniTopology';
import { computeNodeDagLayout } from '@/features/topology/dagLayout';
import TopologyPage from '@/features/topology/TopologyPage';
import { loadClientShareLinks } from '@/lib/clients/share-links';

const relayNodeA: Node = {
  ...(EXAMPLES.Node as Node),
  id: 11,
  name: 'SH-Relay-01',
  mode: 'agent',
  role: 'relay',
  status: 'online',
  enable: true,
  countryCode: 'CN',
  publicHost: 'sh1.example.com',
  provider: 'Tencent Cloud',
  forwardCount: 1,
  topoX: 80,
  topoY: 80,
};

const relayNodeB: Node = {
  ...(EXAMPLES.Node as Node),
  id: 12,
  name: 'GZ-Relay-02',
  mode: 'agent',
  role: 'relay',
  status: 'online',
  enable: true,
  countryCode: 'CN',
  publicHost: 'gz2.example.com',
  provider: 'Aliyun',
  forwardCount: 0,
  topoX: 80,
  topoY: 260,
};

const hybridNode: Node = {
  ...(EXAMPLES.Node as Node),
  id: 13,
  name: 'HK-Hybrid-03',
  mode: 'agent',
  role: 'both',
  status: 'online',
  enable: true,
  countryCode: 'HK',
  publicHost: 'hk3.example.com',
  provider: 'HKIX',
  forwardCount: 0,
  inboundCount: 1,
  topoX: 80,
  topoY: 420,
};

const landingNode: Node = {
  ...(EXAMPLES.Node as Node),
  id: 21,
  name: 'JP-Landing-20',
  mode: 'agent',
  role: 'landing',
  status: 'online',
  enable: true,
  countryCode: 'JP',
  publicHost: 'jp20.example.com',
  provider: 'NetLab AS4785',
  inboundCount: 1,
  onlineCount: 3,
  topoX: 560,
  topoY: 80,
};

const sampleForward: Forward = {
  ...(EXAMPLES.Forward as Forward),
  id: 101,
  relayNodeId: 11,
  relayNodeName: 'SH-Relay-01',
  relayCountryCode: 'CN',
  relayPublicHost: 'sh1.example.com',
  listenPort: 30101,
  network: 'tcp,udp',
  targetInboundId: 501,
  targetInboundRemark: 'JP-VLESS-Reality',
  targetInboundProtocol: 'vless',
  landingNodeId: 21,
  landingNodeName: 'JP-Landing-20',
  landingCountryCode: 'JP',
  targetHost: 'jp20.example.com',
  targetPort: 443,
  tag: 'fwd-101',
  remark: 'VIP 专线',
  clientId: 7,
  clientEmail: 'alice@example.com',
  up: 1073741824,
  down: 2147483648,
  totalBytes: 10737418240,
  expiryTime: 0,
  enable: true,
  autoDisabled: false,
  liveUp: 10240,
  liveDown: 40960,
  latencyMs: 28,
  lossPct: 0,
  consecutiveFails: 0,
  probeSamples: [
    { timestamp: 1700000000, latencyMs: 30, ok: true },
    { timestamp: 1700000030, latencyMs: 28, ok: true },
  ],
};

function mockTopologyEndpoints() {
  vi.spyOn(HttpUtil, 'get').mockImplementation(async (url: string) => {
    if (url === '/panel/api/nodes/list') {
      return { success: true, msg: '', obj: [relayNodeA, relayNodeB, hybridNode, landingNode] };
    }
    if (url === '/panel/api/forwards/list') {
      return { success: true, msg: '', obj: [sampleForward] };
    }
    if (url === '/panel/api/inbounds/options') {
      return {
        success: true,
        msg: '',
        obj: [
          {
            id: 501,
            remark: 'JP-VLESS-Reality',
            tag: 'inbound-443',
            protocol: 'vless',
            port: 443,
            nodeId: 21,
            nodeAddress: 'jp20.example.com',
          },
        ],
      };
    }
    if (url === '/panel/api/inbounds/list') {
      return {
        success: true,
        msg: '',
        obj: [
          {
            id: 501,
            nodeId: 21,
            remark: 'JP-VLESS-Reality',
            tag: 'inbound-443',
            protocol: 'vless',
            port: 443,
            up: 10485760,
            down: 20971520,
            enable: true,
            streamSettings: JSON.stringify({ network: 'xhttp', security: 'reality' }),
          },
        ],
      };
    }
    if (url === '/panel/api/forwards/links/101') {
      return {
        success: true,
        msg: '',
        obj: [
          {
            clientId: 7,
            clientEmail: 'alice@example.com',
            remark: 'SH-Relay-01 → JP-Landing-20',
            link: 'vless://uuid@sh1.example.com:30101?security=reality#SH-Relay-01%20%E2%86%92%20JP-Landing-20',
          },
        ],
      };
    }
    if (url === '/panel/api/clients/list') {
      return { success: true, msg: '', obj: [] };
    }
    return { success: true, msg: '', obj: [] };
  });
}

const originalResizeObserver = window.ResizeObserver;
const originalDOMMatrixReadOnly = window.DOMMatrixReadOnly;
const originalGetBoundingClientRect = Element.prototype.getBoundingClientRect;
const originalOffsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight');
const originalOffsetWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth');

function installReactFlowDomMocks() {
  const MockResizeObserver = class {
    callback: ResizeObserverCallback;
    constructor(callback: ResizeObserverCallback) {
      this.callback = callback;
    }
    observe(target: Element) {
      queueMicrotask(() => {
        const rect = {
          width: 320,
          height: 140,
          top: 0,
          left: 0,
          bottom: 140,
          right: 320,
          x: 0,
          y: 0,
          toJSON: () => ({}),
        };
        this.callback(
          [{ target, contentRect: rect } as unknown as ResizeObserverEntry],
          this as unknown as ResizeObserver,
        );
      });
    }
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  globalThis.ResizeObserver = MockResizeObserver;
  window.ResizeObserver = MockResizeObserver;

  const MockDOMMatrix = class {
    m22 = 1;
    constructor(transform?: string) {
      const scaleMatch = transform?.match(/scale\(([1-9.]+)\)/);
      this.m22 = scaleMatch ? Number(scaleMatch[1]) : 1;
    }
  } as unknown as typeof DOMMatrixReadOnly;
  globalThis.DOMMatrixReadOnly = MockDOMMatrix;
  window.DOMMatrixReadOnly = MockDOMMatrix;

  Element.prototype.getBoundingClientRect = () =>
    ({
      width: 260,
      height: 120,
      top: 0,
      left: 0,
      bottom: 120,
      right: 260,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    }) as DOMRect;

  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    value: 500,
  });
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
    configurable: true,
    value: 800,
  });
}

function restoreReactFlowDomMocks() {
  globalThis.ResizeObserver = originalResizeObserver;
  window.ResizeObserver = originalResizeObserver;
  globalThis.DOMMatrixReadOnly = originalDOMMatrixReadOnly;
  window.DOMMatrixReadOnly = originalDOMMatrixReadOnly;
  Element.prototype.getBoundingClientRect = originalGetBoundingClientRect;
  if (originalOffsetHeight) {
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', originalOffsetHeight);
  }
  if (originalOffsetWidth) {
    Object.defineProperty(HTMLElement.prototype, 'offsetWidth', originalOffsetWidth);
  }
}

describe('XMB v2 P4 forwards page, node forwards tab, and React Flow topology', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    queryClient.clear();
    installReactFlowDomMocks();
  });

  afterEach(() => {
    restoreReactFlowDomMocks();
  });

  it('renders ForwardsPage table, latency SparkBars, and submits bulk renew & migrate', async () => {
    mockTopologyEndpoints();
    const postSpy = vi.spyOn(HttpUtil, 'post').mockResolvedValue({
      success: true,
      msg: 'ok',
      obj: { updated: 1, skipped: [] },
    });

    renderWithProviders(
      <MemoryRouter>
        <ForwardsPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText(':30101')).toBeTruthy();
    });

    expect(screen.getByText('VIP 专线')).toBeTruthy();
    expect(screen.getByText('alice@example.com')).toBeTruthy();
    expect(screen.getAllByLabelText('线路探测状态').length).toBeGreaterThanOrEqual(1);

    fireEvent.click(screen.getByLabelText('全选当前列表转发端口'));
    expect(screen.getByText(/已选中/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '批量续期/加额' }));
    fireEvent.click(screen.getByRole('button', { name: '确认执行' }));

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(
        '/panel/api/forwards/bulk',
        expect.objectContaining({
          ids: [101],
          action: 'renew',
          addDays: 30,
        }),
      );
    });

    fireEvent.click(screen.getByRole('button', { name: '迁移中转机' }));
    fireEvent.change(screen.getByLabelText('目标中转节点'), { target: { value: '12' } });
    fireEvent.click(screen.getByRole('button', { name: '开始迁移' }));

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(
        '/panel/api/forwards/bulk',
        expect.objectContaining({
          ids: [101],
          action: 'migrate',
          targetRelayNodeId: 12,
        }),
      );
    });
  });

  it('renders NodeForwardsTab from both relay and landing perspectives', async () => {
    mockTopologyEndpoints();

    const { unmount } = renderWithProviders(
      <MemoryRouter>
        <NodeForwardsTab node={relayNodeA} nodes={[relayNodeA, landingNode]} />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText(/本节点发出的中转转发端口 \(1\)/)).toBeTruthy();
    });
    expect(screen.getByText(':30101')).toBeTruthy();
    unmount();

    renderWithProviders(
      <MemoryRouter>
        <NodeForwardsTab node={landingNode} nodes={[relayNodeA, landingNode]} />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText(/转发至本节点入站的中转入口 \(1\)/)).toBeTruthy();
    });
    expect(screen.getByText('SH-Relay-01')).toBeTruthy();
  });

  it('renders TopologyPage React Flow nodes, inbound handles, and opens edge side drawer', async () => {
    mockTopologyEndpoints();

    renderWithProviders(
      <MemoryRouter>
        <TopologyPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: '节点图' })).toBeTruthy();
      expect(screen.getByText('SH-Relay-01')).toBeTruthy();
      expect(screen.getByText('JP-Landing-20')).toBeTruthy();
    });

    expect(screen.getAllByText('HK-Hybrid-03')).toHaveLength(1);
    expect(screen.getByText('JP-VLESS-Reality')).toBeTruthy();

    await waitFor(() => {
      expect(screen.getByText('28 ms')).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: '显示流量' }));
    await waitFor(() => {
      expect(screen.queryByText('28 ms')).toBeNull();
    });

    fireEvent.click(screen.getByRole('button', { name: '显示延迟' }));
    const edgeLabelBtn = await screen.findByRole('button', { name: /:30101.*28 ms/ });
    fireEvent.click(edgeLabelBtn);

    await waitFor(() => {
      expect(screen.getByText(/线路 TCPing 延迟与丢包/)).toBeTruthy();
      expect(screen.getByText(/经过此中转的分享链接/)).toBeTruthy();
    });
  });

  it('layers multi-hop DAG into entry -> relay -> landing + direct zone with single card per node', async () => {
    const gmHk: Node = { ...(EXAMPLES.Node as Node), id: 31, name: 'GM HK', countryCode: 'HK', enable: true, status: 'online' };
    const akariHk: Node = { ...(EXAMPLES.Node as Node), id: 32, name: 'Akari HK', countryCode: 'HK', enable: true, status: 'online' };
    const akariTw: Node = { ...(EXAMPLES.Node as Node), id: 33, name: 'Akari TW', countryCode: 'TW', enable: true, status: 'online', inboundCount: 1 };
    const usDirect: Node = { ...(EXAMPLES.Node as Node), id: 34, name: 'US Direct', countryCode: 'US', enable: true, status: 'online', inboundCount: 2 };

    const hop2: Forward = {
      ...(EXAMPLES.Forward as Forward),
      id: 202,
      relayNodeId: 32,
      relayNodeName: 'Akari HK',
      listenPort: 30202,
      targetInboundId: 601,
      landingNodeId: 33,
      landingNodeName: 'Akari TW',
      targetHost: 'akari-tw.example.com',
      targetPort: 443,
      chainDisplay: 'Akari HK → Akari TW',
      enable: true,
      autoDisabled: false,
      latencyMs: 18,
    };
    const hop1: Forward = {
      ...(EXAMPLES.Forward as Forward),
      id: 201,
      relayNodeId: 31,
      relayNodeName: 'GM HK',
      listenPort: 30101,
      targetInboundId: null,
      targetForwardId: 202,
      landingNodeId: 32,
      landingNodeName: 'Akari HK',
      terminalInboundId: 601,
      terminalNodeId: 33,
      terminalNodeName: 'Akari TW',
      targetHost: 'akari-hk.example.com',
      targetPort: 30202,
      chainDisplay: 'GM HK → Akari HK → Akari TW',
      enable: true,
      autoDisabled: false,
      latencyMs: 11,
    };

    const dag = computeNodeDagLayout([gmHk, akariHk, akariTw, usDirect], [hop1, hop2]);
    expect(dag.columns).toHaveLength(3);
    expect(dag.columns[0].title).toBe('入口列');
    expect(dag.columns[0].nodes.map((n) => n.name)).toEqual(['GM HK']);
    expect(dag.columns[1].title).toBe('中继列');
    expect(dag.columns[1].nodes.map((n) => n.name)).toEqual(['Akari HK']);
    expect(dag.columns[2].title).toBe('终点落地列');
    expect(dag.columns[2].nodes.map((n) => n.name)).toEqual(['Akari TW']);
    expect(dag.directNodes.map((n) => n.name)).toEqual(['US Direct']);

    renderWithProviders(
      <MemoryRouter>
        <MiniTopology nodes={[gmHk, akariHk, akariTw, usDirect]} forwards={[hop1, hop2]} />
      </MemoryRouter>,
    );
    expect(screen.getAllByText('Akari HK')).toHaveLength(1);
    expect(screen.getByText('11ms')).toBeTruthy();
    expect(screen.getByText('18ms')).toBeTruthy();
    expect(screen.getByText('US Direct')).toBeTruthy();
  });

  it('supports targetForwardId + forceDirectSub in ForwardFormDrawer, removes role selector in NodeFormDrawer, and expands multi-hop share links', async () => {
    const gmHk: Node = { ...(EXAMPLES.Node as Node), id: 31, name: 'GM HK', publicHost: 'gm.example.com' };
    const akariHk: Node = { ...(EXAMPLES.Node as Node), id: 32, name: 'Akari HK', publicHost: 'akari-hk.example.com' };
    const akariTw: Node = { ...(EXAMPLES.Node as Node), id: 33, name: 'Akari TW', publicHost: 'akari-tw.example.com' };

    const hop2: Forward = {
      ...(EXAMPLES.Forward as Forward),
      id: 202,
      relayNodeId: 32,
      relayNodeName: 'Akari HK',
      relayPublicHost: 'akari-hk.example.com',
      listenPort: 30202,
      targetInboundId: 601,
      landingNodeId: 33,
      landingNodeName: 'Akari TW',
      chainDisplay: 'Akari HK → Akari TW',
      enable: true,
      autoDisabled: false,
    };

    const postSpy = vi.spyOn(HttpUtil, 'post').mockResolvedValue({
      success: true,
      msg: 'ok',
      obj: null,
    });
    vi.spyOn(HttpUtil, 'get').mockImplementation(async (url: string) => {
      if (url === '/panel/api/forwards/list') {
        return {
          success: true,
          msg: '',
          obj: [
            hop2,
            {
              ...hop2,
              id: 201,
              relayNodeId: 31,
              listenPort: 30101,
              targetInboundId: null,
              targetForwardId: 202,
              forceDirectSub: false,
            },
          ],
        };
      }
      if (url === '/panel/api/forwards/links/201') {
        return {
          success: true,
          msg: '',
          obj: [
            {
              clientId: 7,
              clientEmail: 'alice@example.com',
              remark: 'GM HK → Akari HK → Akari TW',
              link: 'vless://uuid@gm.example.com:30101#GM-Akari-TW',
            },
          ],
        };
      }
      if (url === '/panel/api/forwards/links/202') {
        return {
          success: true,
          msg: '',
          obj: [
            {
              clientId: 7,
              clientEmail: 'alice@example.com',
              remark: 'Akari HK → Akari TW',
              link: 'vless://uuid@akari-hk.example.com:30202#Akari-TW',
            },
          ],
        };
      }
      return { success: true, msg: '', obj: [] };
    });

    const { unmount } = renderWithProviders(
      <NodeFormDrawer open={true} onOpenChange={() => {}} mode="add" node={null} onSaved={() => {}} />,
    );
    expect(screen.queryByText('节点角色')).toBeNull();
    unmount();

    renderWithProviders(
      <ForwardFormDrawer
        open={true}
        onOpenChange={() => {}}
        nodes={[gmHk, akariHk, akariTw]}
        inbounds={[{ id: 601, remark: 'TW-IB', protocol: 'vless', port: 443, nodeId: 33 }]}
        forwards={[hop2]}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '关联已有转发规则' }));
    const fwdSelect = screen.getByLabelText('选择目标转发规则') as HTMLSelectElement;
    expect(fwdSelect.value).toBe('202');
    expect(screen.getByText(/akari-hk\.example\.com:30202/)).toBeTruthy();

    fireEvent.click(screen.getByLabelText('在订阅中强制保留本转发'));
    fireEvent.click(screen.getByRole('button', { name: '创建并热更新' }));

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(
        '/panel/api/forwards/add',
        expect.objectContaining({
          relayNodeId: 31,
          targetInboundId: null,
          targetForwardId: 202,
          forceDirectSub: true,
        }),
      );
    });

    const urls = await loadClientShareLinks(
      { id: 7, email: 'alice@example.com', inboundIds: [601] },
      { 601: { id: 601, nodeAddress: 'akari-tw.example.com', forceDirectSub: false } },
    );
    expect(urls).toEqual(['vless://uuid@gm.example.com:30101#GM-Akari-TW']);
  });
});
