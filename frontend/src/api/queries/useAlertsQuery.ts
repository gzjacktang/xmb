import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';

import { keys } from '@/api/queryKeys';
import { PanelAlertSchema, type PanelAlert } from '@/generated/zod';
import { HttpUtil } from '@/utils';
import { parseMsg } from '@/utils/zodValidate';

const PanelAlertListSchema = z.array(PanelAlertSchema);

export async function fetchAlertsList(): Promise<PanelAlert[]> {
  const msg = await HttpUtil.get('/panel/api/alerts', undefined, { silent: true });
  if (!msg?.success) {
    throw new Error(msg?.msg || '获取实时告警列表失败');
  }
  const validated = parseMsg(msg, PanelAlertListSchema, 'alerts');
  return Array.isArray(validated.obj) ? validated.obj : [];
}

export function useAlertsQuery() {
  return useQuery({
    queryKey: keys.alerts.list(),
    queryFn: fetchAlertsList,
    staleTime: 8000,
    refetchInterval: 15000,
  });
}
