import { ArrowDown, ArrowUp, Pencil, RefreshCw, Terminal, Trash2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { Node } from '@/generated/zod';
import { SizeFormatter } from '@/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { GlassCard, InnerTile } from './GlassCard';
import { MetricBar } from './MetricBar';
import { Flag, RoleBadge, StatusDot, nodeSyncBadge, nodeTrafficUsed } from './NodeBadges';

export interface NodeItemActions {
  onEdit?: (node: Node) => void;
  onInstall?: (node: Node) => void;
  onSync?: (node: Node) => void;
  onToggleEnable?: (node: Node, enable: boolean) => void;
  onDelete?: (node: Node) => void;
  syncingId?: number | null;
}

export function NodeCard({ node, actions }: { node: Node; actions?: NodeItemActions }) {
  const isLocal = node.mode === 'local';
  const isExternal = node.mode === 'external';
  const used = nodeTrafficUsed(node);
  const quota = node.quotaBytes || 0;
  const syncInfo = nodeSyncBadge(node);
  const hostLabel = node.publicHost || node.address || node.remoteIp || (isLocal ? '本机' : '待连接');

  return (
    <GlassCard
      className={`flex flex-col gap-3 p-4 hover:bg-[color:var(--xmb-card-hover)] ${
        isExternal ? 'border-dashed' : ''
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <StatusDot status={node.status} enable={node.enable} />
          <Flag code={node.countryCode} />
          <Link
            to={`/nodes/${node.id}`}
            className="truncate text-sm font-semibold text-[color:var(--xmb-text)] hover:text-[color:var(--xmb-inbound)]"
          >
            {node.name}
          </Link>
          <RoleBadge role={node.role} isLocal={isLocal} isExternal={isExternal} />
        </div>
        {actions?.onToggleEnable && !isLocal ? (
          <Switch
            checked={node.enable}
            aria-label={`启用节点 ${node.name}`}
            onCheckedChange={(checked) => actions.onToggleEnable?.(node, checked)}
          />
        ) : null}
      </div>

      <div className="flex items-center justify-between gap-2 text-[11px] text-[color:var(--xmb-text-muted)]">
        <span className="truncate tabular-nums">
          {hostLabel}
          {node.provider ? ` · ${node.provider}` : ''}
        </span>
        {node.os ? <span className="shrink-0 truncate max-w-[110px]">{node.os}</span> : null}
      </div>

      {isExternal ? (
        <div className="grid grid-cols-2 gap-2">
          <InnerTile className="col-span-2 flex items-center justify-between text-[11px]">
            <span className="text-[color:var(--xmb-text-muted)]">托管模式</span>
            <span className="font-medium text-[color:var(--xmb-text)]">
              仅登记入口 IP · 不安装软件 / 不探测
            </span>
          </InnerTile>
          <InnerTile className="col-span-2 flex items-center justify-between">
            <span className="text-[11px] text-[color:var(--xmb-text-muted)]">已登记前置转发</span>
            <span className="text-sm font-semibold text-[color:var(--xmb-forward)] tabular-nums">
              {node.forwardCount || 0} 条
            </span>
          </InnerTile>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-2">
          <InnerTile className="col-span-2 flex flex-col gap-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-[color:var(--xmb-text-muted)]">周期流量 / 额度</span>
              <span className="font-medium text-[color:var(--xmb-text)] tabular-nums">
                {SizeFormatter.sizeFormat(used)}
                <span className="text-[color:var(--xmb-text-muted)]">
                  {' / '}
                  {quota > 0 ? SizeFormatter.sizeFormat(quota) : '不限'}
                </span>
              </span>
            </div>
            <MetricBar used={used} total={quota} />
          </InnerTile>

          <InnerTile className="flex items-center justify-between">
            <span className="text-[11px] text-[color:var(--xmb-text-muted)]">入站 / 转发</span>
            <span className="text-sm font-semibold tabular-nums">
              <span className="text-[color:var(--xmb-inbound)]">{node.inboundCount || 0}</span>
              <span className="mx-1 text-xs font-normal text-[color:var(--xmb-text-muted)]">/</span>
              <span className="text-[color:var(--xmb-forward)]">{node.forwardCount || 0}</span>
            </span>
          </InnerTile>

          <InnerTile className="flex items-center justify-between">
            <span className="text-[11px] text-[color:var(--xmb-text-muted)]">在线 / 用户</span>
            <span className="text-sm font-semibold text-[color:var(--xmb-user)] tabular-nums">
              {node.onlineCount || 0}
              <span className="text-xs font-normal text-[color:var(--xmb-text-muted)]">
                /{node.clientCount || 0}
              </span>
            </span>
          </InnerTile>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[color:var(--xmb-border-subtle)] pt-2.5 text-[11px]">
        {isExternal ? (
          <span className="truncate text-[color:var(--xmb-text-muted)]">
            {node.remark || '订阅入口与多跳转发前置'}
          </span>
        ) : (
          <div className="flex items-center gap-2.5 tabular-nums">
            <span className="inline-flex items-center gap-0.5 text-[color:var(--xmb-up)]">
              <ArrowUp className="h-3 w-3" />
              {SizeFormatter.speedFormat(node.liveUp || 0)}
            </span>
            <span className="inline-flex items-center gap-0.5 text-[color:var(--xmb-down)]">
              <ArrowDown className="h-3 w-3" />
              {SizeFormatter.speedFormat(node.liveDown || 0)}
            </span>
          </div>
        )}

        <div className="flex items-center gap-1.5">
          {!isExternal && node.xrayVersion ? (
            <span className="text-[color:var(--xmb-text-muted)] tabular-nums">{node.xrayVersion}</span>
          ) : null}
          <Badge tone={syncInfo.tone}>{syncInfo.label}</Badge>
        </div>
      </div>

      {node.lastError ? (
        <div className="rounded-lg bg-[color:var(--xmb-danger)]/10 px-2.5 py-1.5 text-[11px] text-[color:var(--xmb-danger)] line-clamp-1">
          {node.lastError}
        </div>
      ) : null}

      {actions ? (
        <div className="flex items-center justify-between gap-1.5 pt-0.5">
          <Button asChild variant="secondary" size="sm">
            <Link to={isExternal ? `/nodes/${node.id}/forwards` : `/nodes/${node.id}`}>
              {isExternal ? '前置转发与详情' : '节点入站与详情'}
            </Link>
          </Button>
          <div className="flex items-center gap-1">
            {!isLocal && !isExternal && actions.onInstall ? (
              <Button
                variant="ghost"
                size="icon"
                title="Agent 安装命令"
                aria-label="Agent 安装命令"
                onClick={() => actions.onInstall?.(node)}
              >
                <Terminal className="h-3.5 w-3.5" />
              </Button>
            ) : null}
            {!isExternal && actions.onSync ? (
              <Button
                variant="ghost"
                size="icon"
                title="同步配置"
                aria-label="同步配置"
                disabled={actions.syncingId === node.id}
                onClick={() => actions.onSync?.(node)}
              >
                <RefreshCw className={`h-3.5 w-3.5 ${actions.syncingId === node.id ? 'animate-spin' : ''}`} />
              </Button>
            ) : null}
            {actions.onEdit ? (
              <Button
                variant="ghost"
                size="icon"
                title="编辑节点"
                aria-label="编辑节点"
                onClick={() => actions.onEdit?.(node)}
              >
                <Pencil className="h-3.5 w-3.5" />
              </Button>
            ) : null}
            {!isLocal && actions.onDelete ? (
              <Button
                variant="ghost"
                size="icon"
                title="删除节点"
                aria-label="删除节点"
                onClick={() => actions.onDelete?.(node)}
              >
                <Trash2 className="h-3.5 w-3.5 text-[color:var(--xmb-danger)]" />
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}
    </GlassCard>
  );
}

export function NodeRow({ node, actions }: { node: Node; actions?: NodeItemActions }) {
  const isLocal = node.mode === 'local';
  const isExternal = node.mode === 'external';
  const used = nodeTrafficUsed(node);
  const quota = node.quotaBytes || 0;
  const syncInfo = nodeSyncBadge(node);
  const hostLabel = node.publicHost || node.address || node.remoteIp || (isLocal ? '本机' : '待连接');

  return (
    <tr className="border-b border-[color:var(--xmb-border-subtle)] last:border-b-0 hover:bg-[color:var(--xmb-card-inner)] transition-colors">
      <td className="px-3.5 py-3">
        <div className="flex items-center gap-2">
          <StatusDot status={node.status} enable={node.enable} />
          <Flag code={node.countryCode} />
          <Link
            to={isExternal ? `/nodes/${node.id}/forwards` : `/nodes/${node.id}`}
            className="font-medium text-[color:var(--xmb-text)] hover:text-[color:var(--xmb-inbound)]"
          >
            {node.name}
          </Link>
          <RoleBadge role={node.role} isLocal={isLocal} isExternal={isExternal} />
        </div>
      </td>
      <td className="px-3.5 py-3 text-xs text-[color:var(--xmb-text-muted)] tabular-nums">
        {hostLabel}
        {node.provider ? <span className="ml-1 opacity-75">· {node.provider}</span> : null}
      </td>
      <td className="px-3.5 py-3 min-w-[160px]">
        {isExternal ? (
          <span className="text-xs text-[color:var(--xmb-text-muted)]">—（手动前置）</span>
        ) : (
          <div className="flex flex-col gap-1">
            <div className="flex justify-between text-[11px] tabular-nums">
              <span>{SizeFormatter.sizeFormat(used)}</span>
              <span className="text-[color:var(--xmb-text-muted)]">
                {quota > 0 ? SizeFormatter.sizeFormat(quota) : '不限'}
              </span>
            </div>
            <MetricBar used={used} total={quota} />
          </div>
        )}
      </td>
      <td className="px-3.5 py-3 text-xs tabular-nums">
        {isExternal ? (
          <>
            <span className="font-semibold text-[color:var(--xmb-forward)]">{node.forwardCount || 0}</span> 条前置转发
          </>
        ) : (
          <>
            <span className="font-semibold text-[color:var(--xmb-inbound)]">{node.inboundCount || 0}</span> 入站 ·{' '}
            <span className="font-semibold text-[color:var(--xmb-forward)]">{node.forwardCount || 0}</span> 转发 ·{' '}
            <span className="font-semibold text-[color:var(--xmb-user)]">{node.onlineCount || 0}</span>/{node.clientCount || 0} 在线
          </>
        )}
      </td>
      <td className="px-3.5 py-3 text-xs tabular-nums">
        {isExternal ? (
          <span className="text-[color:var(--xmb-text-muted)]">—</span>
        ) : (
          <>
            <span className="text-[color:var(--xmb-up)]">↑{SizeFormatter.speedFormat(node.liveUp || 0)}</span>{' '}
            <span className="text-[color:var(--xmb-down)]">↓{SizeFormatter.speedFormat(node.liveDown || 0)}</span>
          </>
        )}
      </td>
      <td className="px-3.5 py-3 text-xs">
        <Badge tone={syncInfo.tone}>{syncInfo.label}</Badge>
      </td>
      <td className="px-3.5 py-3 text-right">
        <div className="inline-flex items-center gap-1">
          <Button asChild variant="secondary" size="sm">
            <Link to={isExternal ? `/nodes/${node.id}/forwards` : `/nodes/${node.id}`}>管理</Link>
          </Button>
          {!isLocal && !isExternal && actions?.onInstall ? (
            <Button variant="ghost" size="icon" title="安装命令" onClick={() => actions.onInstall?.(node)}>
              <Terminal className="h-3.5 w-3.5" />
            </Button>
          ) : null}
          {!isExternal && actions?.onSync ? (
            <Button variant="ghost" size="icon" title="同步" onClick={() => actions.onSync?.(node)}>
              <RefreshCw className={`h-3.5 w-3.5 ${actions.syncingId === node.id ? 'animate-spin' : ''}`} />
            </Button>
          ) : null}
          {actions?.onEdit ? (
            <Button variant="ghost" size="icon" title="编辑" onClick={() => actions.onEdit?.(node)}>
              <Pencil className="h-3.5 w-3.5" />
            </Button>
          ) : null}
          {!isLocal && actions?.onDelete ? (
            <Button variant="ghost" size="icon" title="删除" onClick={() => actions.onDelete?.(node)}>
              <Trash2 className="h-3.5 w-3.5 text-[color:var(--xmb-danger)]" />
            </Button>
          ) : null}
        </div>
      </td>
    </tr>
  );
}
