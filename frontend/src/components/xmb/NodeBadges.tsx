import { Badge, type BadgeTone } from '@/components/ui/badge';
import { cn } from '@/components/ui/utils';
import type { Node } from '@/generated/zod';

export function StatusDot({
  status,
  enable = true,
  className,
}: {
  status?: string;
  enable?: boolean;
  className?: string;
}) {
  if (!enable) {
    return (
      <span
        title="已停用"
        className={cn('inline-block h-2.5 w-2.5 shrink-0 rounded-full bg-[color:var(--xmb-text-muted)]/45', className)}
      />
    );
  }
  if (status === 'online') {
    return (
      <span
        title="在线"
        className={cn('relative inline-flex h-2.5 w-2.5 shrink-0', className)}
      >
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[color:var(--xmb-online)] opacity-45" />
        <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-[color:var(--xmb-online)]" />
      </span>
    );
  }
  if (status === 'upgrade_required') {
    return (
      <span
        title="Agent 需要升级"
        className={cn('inline-block h-2.5 w-2.5 shrink-0 rounded-full bg-[color:var(--xmb-warn)]', className)}
      />
    );
  }
  return (
    <span
      title="离线"
      className={cn('inline-block h-2.5 w-2.5 shrink-0 rounded-full bg-[color:var(--xmb-danger)]', className)}
    />
  );
}

export function RoleBadge({ role, isLocal }: { role?: string; isLocal?: boolean }) {
  if (isLocal) {
    return <Badge tone="purple">主控</Badge>;
  }
  const r = (role || 'landing').toLowerCase();
  if (r === 'relay') {
    return <Badge tone="amber">中转</Badge>;
  }
  if (r === 'both') {
    return <Badge tone="green">混合</Badge>;
  }
  return <Badge tone="primary">落地</Badge>;
}

export function Flag({ code, className }: { code?: string; className?: string }) {
  const clean = (code || '').trim().toLowerCase();
  if (!/^[a-z]{2}$/.test(clean)) {
    return (
      <span
        className={cn(
          'inline-flex h-4 min-w-5 items-center justify-center rounded-[4px] bg-[color:var(--xmb-card-inner)] px-1 text-[10px] font-semibold uppercase text-[color:var(--xmb-text-muted)]',
          className,
        )}
      >
        --
      </span>
    );
  }
  return (
    <span
      title={clean.toUpperCase()}
      className={cn(`fi fi-${clean} shrink-0 rounded-[3px] text-sm`, className)}
    />
  );
}

export function ProtoTag({ protocol, network, security }: { protocol: string; network?: string; security?: string }) {
  const p = protocol.toUpperCase();
  let tone: BadgeTone = 'primary';
  if (protocol === 'trojan' || protocol === 'hysteria') tone = 'amber';
  if (protocol === 'shadowsocks') tone = 'purple';
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <Badge tone={tone}>{p}</Badge>
      {network ? <Badge tone="neutral">{network.toUpperCase()}</Badge> : null}
      {security && security !== 'none' ? <Badge tone="green">{security.toUpperCase()}</Badge> : null}
    </span>
  );
}

export function nodeSyncBadge(node: Node): { label: string; tone: BadgeTone } {
  if (node.mode === 'local') {
    return { label: '本机直管', tone: 'purple' };
  }
  if (node.status === 'upgrade_required') {
    return { label: 'Agent 需升级', tone: 'amber' };
  }
  if (node.lastError) {
    return { label: '同步异常', tone: 'red' };
  }
  if (node.configDirty || (node.configRev > 0 && node.appliedRev !== node.configRev)) {
    return { label: '待同步', tone: 'amber' };
  }
  return { label: '已同步', tone: 'green' };
}

export function nodeTrafficUsed(node: Node): number {
  const mode = (node.quotaMode || 'both').toLowerCase();
  const up = node.periodUp > 0 || node.periodDown > 0 ? node.periodUp : node.inboundUp || 0;
  const down = node.periodUp > 0 || node.periodDown > 0 ? node.periodDown : node.inboundDown || 0;
  if (mode === 'up') return up;
  if (mode === 'down') return down;
  return up + down;
}
