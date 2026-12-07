import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { renderWithProviders } from './test-utils';
import { queryClient } from '@/queryClient';
import { EXAMPLES } from '@/generated/examples';
import type { Forward, Node, PanelAlert } from '@/generated/zod';
import { HttpUtil } from '@/utils';
import { nodeSyncBadge, nodeTrafficUsed } from '@/components/xmb/NodeBadges';
import OverviewPage from '@/features/overview/OverviewPage';
import { CommandPalette } from '@/app/CommandPalette';

const relayNode: Node = {
  ...(EXAMPLES.Node as Node),
  id: 11,
  name: 'SH-Relay-01',
  mode: 'agent',
  role: 'relay',
  status: 'online',
  enable: true,
  countryCode: 'CN',
  publicHost: 'sh1.example.com',
  forwardCount: 1,
  quotaExceeded: false,
};

const landingNode: Node = {
  ...(EXAMPLES.Node as Node),
  id: 21,
  name: 'SG-09',
  mode: 'agent',
  role: 'landing',
  status: 'online',
  enable: true,
  countryCode: 'SG',
  publicHost: 'sg09.example.com',
  inboundCount: 2,
  quotaBytes: 1000,
  periodUp: 1050,
  periodDown: 0,
  periodStart: 1700000000,
  quotaExceeded: true,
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
  landingNodeId: 21,
  landingNodeName: 'SG-09',
  landingCountryCode: 'SG',
  targetHost: 'sg09.example.com',
  targetPort: 443,
  tag: 'fwd-101',
  enable: true,
  autoDisabled: false,
  latencyMs: 28,
  lossPct: 0,
  consecutiveFails: 0,
  probeSamples: [{ timestamp: 1700000000000, latencyMs: 28, ok: true }],
};

const sampleAlerts: PanelAlert[] = [
  {
    id: 'node-quota-21',
    level: 'danger',
    category: 'node',
    text: 'SG-09 月流量已达 105%，已自动停用该节点入站与转发',
    to: '/nodes/21',
  },
  {
    id: 'client-exp-7',
    level: 'warn',
    category: 'client',
    text: '用户 alice@example.com（主力订阅） 将在 2 天内到期',
    to: '/users?search=alice%40example.com',
  },
];

function LocationProbe() {
  const loc = useLocation();
  return <div data-testid="loc">{`${loc.pathname}${loc.search}`}</div>;
}

describe('P5 node quota helpers, Overview mini-topology & alerts, and CommandPalette', () => {
  beforeEach(() => {
    queryClient.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('computes nodeTrafficUsed accurately across modes and after period reset', () => {
    const resetNode: Node = {
      ...(EXAMPLES.Node as Node),
      periodStart: 1733529900,
      periodUp: 0,
      periodDown: 0,
      inboundUp: 999999,
      inboundDown: 888888,
      quotaMode: 'both',
    };
    expect(nodeTrafficUsed(resetNode)).toBe(0);

    expect(
      nodeTrafficUsed({
        ...resetNode,
        periodUp: 300,
        periodDown: 700,
        quotaMode: 'out',
      }),
    ).toBe(300);

    expect(
      nodeTrafficUsed({
        ...resetNode,
        periodUp: 300,
        periodDown: 700,
        quotaMode: 'max',
      }),
    ).toBe(700);

    expect(nodeSyncBadge(landingNode)).toEqual({ label: '超额停用', tone: 'red' });
  });

  it('renders OverviewPage mini-topology curves, backend alerts, and navigates to /topology', async () => {
    vi.spyOn(HttpUtil, 'get').mockImplementation((async (url: string) => {
      if (url === '/panel/api/nodes/list') {
        return { success: true, msg: '', obj: [relayNode, landingNode] };
      }
      if (url === '/panel/api/forwards/list') {
        return { success: true, msg: '', obj: [sampleForward] };
      }
      if (url === '/panel/api/alerts') {
        return { success: true, msg: '', obj: sampleAlerts };
      }
      return { success: true, msg: '', obj: [] };
    }) as typeof HttpUtil.get);

    renderWithProviders(
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route path="/" element={<OverviewPage />} />
          <Route path="/topology" element={<LocationProbe />} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('用户 alice@example.com（主力订阅） 将在 2 天内到期')).toBeTruthy();
    });
    expect(screen.getByText('SG-09 月流量已达 105%，已自动停用该节点入站与转发')).toBeTruthy();
    expect(screen.getByText('28ms')).toBeTruthy();

    const miniCanvas = screen.getByRole('button', {
      name: '迷你拓扑缩略图，点击进入拓扑画布',
    });
    fireEvent.click(miniCanvas);

    await waitFor(() => {
      expect(screen.getByTestId('loc').textContent).toBe('/topology');
    });
  });

  it('searches users and triggers quick actions & restart Xray in CommandPalette', async () => {
    vi.spyOn(HttpUtil, 'get').mockImplementation((async (url: string) => {
      if (url === '/panel/api/nodes/list') {
        return { success: true, msg: '', obj: [relayNode] };
      }
      if (url === '/panel/api/clients/list/paged') {
        return {
          success: true,
          msg: '',
          obj: {
            items: [
              {
                id: 7,
                email: 'alice@example.com',
                comment: 'VIP专线',
                subId: 'subalice',
                enable: true,
                inboundIds: [501],
              },
            ],
            total: 1,
            filtered: 1,
            page: 1,
            pageSize: 8,
          },
        };
      }
      return { success: true, msg: '', obj: [] };
    }) as typeof HttpUtil.get);

    const postSpy = vi.spyOn(HttpUtil, 'post').mockResolvedValue({
      success: true,
      msg: 'Xray 已重启',
      obj: null,
    });

    const onOpenChange = vi.fn();

    renderWithProviders(
      <MemoryRouter initialEntries={['/']}>
        <LocationProbe />
        <CommandPalette open={true} onOpenChange={onOpenChange} />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('alice@example.com')).toBeTruthy();
    });

    expect(screen.getByText('新增被控节点')).toBeTruthy();
    expect(screen.getByText('新增中转转发端口')).toBeTruthy();

    const restartBtn = screen.getByTitle('重启 SH-Relay-01 的 Xray');
    fireEvent.click(restartBtn);

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith('/panel/api/nodes/restartXray/11');
    });

    fireEvent.click(screen.getByText('alice@example.com'));
    await waitFor(() => {
      expect(screen.getByTestId('loc').textContent).toBe('/users?search=alice%40example.com');
    });
  });
});
