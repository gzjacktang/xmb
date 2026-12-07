import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';

import { keys } from '@/api/queryKeys';
import { ForwardSchema, type Forward } from '@/generated/zod';
import { HttpUtil } from '@/utils';
import { parseMsg } from '@/utils/zodValidate';

const ForwardListSchema = z.array(ForwardSchema);

export async function fetchForwardsList(): Promise<Forward[]> {
  const msg = await HttpUtil.get('/panel/api/forwards/list', undefined, { silent: true });
  if (!msg?.success) {
    throw new Error(msg?.msg || '获取转发规则列表失败');
  }
  const validated = parseMsg(msg, ForwardListSchema, 'forwards/list');
  return Array.isArray(validated.obj) ? validated.obj : [];
}

export function useForwardsQuery() {
  return useQuery({
    queryKey: keys.forwards.list(),
    queryFn: fetchForwardsList,
    staleTime: 8000,
    refetchInterval: 15000,
  });
}
