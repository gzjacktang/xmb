import { HttpUtil } from '@/utils';
import type { ClientRecord, InboundOption } from '@/schemas/client';
import { InboundDetailSchema } from '@/schemas/inbound';
import type { Forward, ForwardShareLink } from '@/generated/zod';
import { inboundFromDb } from '@/lib/xray/inbound-from-db';
import { formatUrlHost, genAllLinks, getInboundClients, preferPublicHost } from '@/lib/xray/inbound-link';

export function buildClientSubUrl(
  subId: string | undefined,
  opts?: { subPath?: string; webDomain?: string },
): string {
  const token = (subId ?? '').trim();
  if (!token) return '';
  const cleanPath = (opts?.subPath || 's').trim().replace(/^\/+|\/+$/g, '') || 's';
  const host = preferPublicHost(window.location.hostname, opts?.webDomain || '');
  const authorityHost = formatUrlHost(host);
  const portPart = window.location.port ? `:${window.location.port}` : '';
  return `${window.location.protocol}//${authorityHost}${portPart}/${cleanPath}/${encodeURIComponent(token)}`;
}

export async function loadClientShareLinks(
  client: ClientRecord,
  inboundsById: Record<number, InboundOption>,
): Promise<string[]> {
  const attachedSet = new Set(client.inboundIds ?? []);
  const batches = await Promise.all((client.inboundIds ?? []).map(async (id) => {
    const msg = await HttpUtil.get(`/panel/api/inbounds/get/${id}`, undefined, { silent: true });
    if (!msg?.success || !msg.obj) return [];
    const parsed = InboundDetailSchema.safeParse(msg.obj);
    if (!parsed.success) return [];

    const inbound = inboundFromDb(parsed.data as unknown as Parameters<typeof inboundFromDb>[0]);
    const attached = getInboundClients(inbound)?.find((entry) => entry.email === client.email);
    if (!attached) return [];

    const option = inboundsById[id];
    const fallbackHostname = preferPublicHost(window.location.hostname, '');
    return genAllLinks({
      inbound,
      remark: typeof parsed.data.remark === 'string' ? parsed.data.remark : '',
      client: attached,
      hostOverride: option?.nodeAddress || '',
      fallbackHostname,
    }).map((entry) => entry.link).filter(Boolean);
  }));

  const relayLinks: string[] = [];
  if (attachedSet.size > 0) {
    const fwdMsg = await HttpUtil.get<Forward[]>('/panel/api/forwards/list', undefined, {
      silent: true,
    }).catch(() => null);
    if (fwdMsg?.success && Array.isArray(fwdMsg.obj)) {
      const matchedForwards = fwdMsg.obj.filter(
        (f) =>
          f.enable &&
          !f.autoDisabled &&
          f.targetInboundId != null &&
          attachedSet.has(f.targetInboundId) &&
          (f.clientId == null || f.clientId <= 0 || f.clientId === client.id),
      );
      const linkLists = await Promise.all(
        matchedForwards.map(async (f) => {
          const res = await HttpUtil.get<ForwardShareLink[]>(
            `/panel/api/forwards/links/${f.id}`,
            undefined,
            { silent: true },
          ).catch(() => null);
          if (!res?.success || !Array.isArray(res.obj)) return [];
          return res.obj
            .filter((item) => item.clientEmail.toLowerCase() === client.email.toLowerCase())
            .map((item) => item.link)
            .filter(Boolean);
        }),
      );
      relayLinks.push(...linkLists.flat());
    }
  }

  return [...new Set([...batches.flat(), ...relayLinks])];
}
