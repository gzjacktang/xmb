import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';

import { keys } from '@/api/queryKeys';
import { NodeSchema, type Node } from '@/generated/zod';
import { HttpUtil } from '@/utils';
import { parseMsg } from '@/utils/zodValidate';

const NodeListSchema = z.array(NodeSchema);

export async function fetchNodesList(): Promise<Node[]> {
  const msg = await HttpUtil.get('/panel/api/nodes/list', undefined, { silent: true });
  if (!msg?.success) {
    throw new Error(msg?.msg || 'Failed to fetch nodes');
  }
  const validated = parseMsg(msg, NodeListSchema, 'nodes/list');
  return Array.isArray(validated.obj) ? validated.obj : [];
}

export function useNodesQuery() {
  return useQuery({
    queryKey: keys.nodes.list(),
    queryFn: fetchNodesList,
    staleTime: 10000,
    refetchInterval: 15000,
  });
}
