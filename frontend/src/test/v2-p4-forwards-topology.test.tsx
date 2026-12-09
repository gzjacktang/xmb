import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { renderWithProviders } from './test-utils';
import { queryClient } from '@/queryClient';
import { EXAMPLES } from '@/generated/examples';
import type { Forward, Node } from '@/generated/zod';
import { HttpUtil } from '@/utils';
import ForwardsPage from '@/features/forwards/ForwardsPage';
import { NodeForwardsTab } from '@/features/nodes/NodeForwardsTab';
import TopologyPage from '@/features/topology/TopologyPage';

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
});
