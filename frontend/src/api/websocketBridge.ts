import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';

import { getSharedWebSocketClient } from '@/api/websocket';
import { keys } from '@/api/queryKeys';
import { isRecentLocalInvalidate } from '@/api/invalidationTracker';
import type { Forward, ForwardProbeSnapshot, PanelAlert } from '@/generated/zod';

type Handler = (payload: unknown) => void;

let invalidateTimer: number | null = null;

export function useWebSocketBridge() {
  const queryClient = useQueryClient();

  useEffect(() => {
    const client = getSharedWebSocketClient();

    const onInvalidate: Handler = (payload) => {
      const p = payload as { type?: string } | undefined;
      if (
        !p ||
        (p.type !== 'inbounds' &&
          p.type !== 'clients' &&
          p.type !== 'forwards' &&
          p.type !== 'alerts')
      ) {
        return;
      }
      if (invalidateTimer != null) clearTimeout(invalidateTimer);
      invalidateTimer = window.setTimeout(() => {
        invalidateTimer = null;
        if (isRecentLocalInvalidate()) return;
        if (p.type === 'inbounds') {
          void queryClient.invalidateQueries({ queryKey: ['inbounds'] });
        } else if (p.type === 'forwards') {
          void queryClient.invalidateQueries({ queryKey: keys.forwards.root() });
        } else if (p.type === 'alerts') {
          void queryClient.invalidateQueries({ queryKey: keys.alerts.root() });
        } else {
          void queryClient.invalidateQueries({ queryKey: ['clients'] });
        }
      }, 200);
    };

    const onOutbounds: Handler = (payload) => {
      if (!Array.isArray(payload)) return;
      queryClient.setQueryData(keys.xray.outboundsTraffic(), payload);
    };

    const onNodes: Handler = (payload) => {
      if (!Array.isArray(payload)) return;
      queryClient.setQueryData(keys.nodes.list(), payload);
    };

    const onInbounds: Handler = (payload) => {
      if (!Array.isArray(payload)) return;
      queryClient.setQueryData(keys.inbounds.slim(), payload);
    };

    const onForwards: Handler = (payload) => {
      if (!Array.isArray(payload)) return;
      queryClient.setQueryData(keys.forwards.list(), payload as Forward[]);
    };

    const onAlerts: Handler = (payload) => {
      if (!Array.isArray(payload)) return;
      queryClient.setQueryData(keys.alerts.list(), payload as PanelAlert[]);
    };

    const onForwardProbes: Handler = (payload) => {
      if (!Array.isArray(payload)) return;
      const snaps = payload as ForwardProbeSnapshot[];
      if (snaps.length === 0) return;
      const snapById = new Map<number, ForwardProbeSnapshot>();
      for (const s of snaps) {
        if (s && typeof s.forwardId === 'number') {
          snapById.set(s.forwardId, s);
        }
      }
      queryClient.setQueryData<Forward[]>(keys.forwards.list(), (prev) => {
        if (!Array.isArray(prev)) return prev;
        return prev.map((f) => {
          const hit = snapById.get(f.id);
          if (!hit) return f;
          return {
            ...f,
            latencyMs: hit.latencyMs,
            lossPct: hit.lossPct,
            consecutiveFails: hit.consecutiveFails,
            probeSamples: hit.probeSamples ?? [],
          };
        });
      });
    };

    client.on('invalidate', onInvalidate);
    client.on('outbounds', onOutbounds);
    client.on('nodes', onNodes);
    client.on('inbounds', onInbounds);
    client.on('forwards', onForwards);
    client.on('forward_probes', onForwardProbes);
    client.on('alerts', onAlerts);
    client.connect();

    return () => {
      client.off('invalidate', onInvalidate);
      client.off('outbounds', onOutbounds);
      client.off('nodes', onNodes);
      client.off('inbounds', onInbounds);
      client.off('forwards', onForwards);
      client.off('forward_probes', onForwardProbes);
      client.off('alerts', onAlerts);
      if (invalidateTimer != null) {
        clearTimeout(invalidateTimer);
        invalidateTimer = null;
      }
    };
  }, [queryClient]);
}
