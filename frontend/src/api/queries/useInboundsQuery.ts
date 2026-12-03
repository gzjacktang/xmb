import { useQuery } from '@tanstack/react-query';
import { keys } from '@/api/queryKeys';
import { SlimInboundListSchema, type SlimInbound } from '@/schemas/inbound';
import { HttpUtil } from '@/utils';
import { parseMsg } from '@/utils/zodValidate';

export async function fetchSlimInboundsList(): Promise<SlimInbound[]> {
  const msg = await HttpUtil.get('/panel/api/inbounds/list/slim', undefined, { silent: true });
  if (!msg?.success) {
    throw new Error(msg?.msg || '获取入站列表失败');
  }
  const validated = parseMsg(msg, SlimInboundListSchema, 'inbounds/list/slim');
  return Array.isArray(validated.obj) ? validated.obj : [];
}

export function useSlimInboundsQuery() {
  return useQuery({
    queryKey: keys.inbounds.slim(),
    queryFn: fetchSlimInboundsList,
    staleTime: 10000,
    refetchInterval: 15000,
  });
}
