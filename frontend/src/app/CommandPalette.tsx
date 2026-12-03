import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Search, Server } from 'lucide-react';
import { Modal } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { useNodesQuery } from '@/api/queries/useNodesQuery';
import { Flag, RoleBadge, StatusDot } from '@/components/xmb/NodeBadges';

const QUICK_ROUTES = [
  { path: '/', label: '总览仪表盘', desc: 'KPI、迷你拓扑、节点卡片与实时告警' },
  { path: '/topology', label: '拓扑画布', desc: '中转与落地节点拓扑关系' },
  { path: '/nodes', label: '节点管理', desc: '新增节点、安装命令、配置同步与入站管理' },
  { path: '/forwards', label: '转发端口', desc: '全部中转端口汇总' },
  { path: '/users', label: '用户与订阅', desc: '全局客户端、配额到期与一键复制订阅' },
  { path: '/settings', label: '系统设置', desc: '面板监听、证书、两步验证、令牌与备份' },
] as const;

export function CommandPalette({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const navigate = useNavigate();
  const { data: nodes = [] } = useNodesQuery();
  const [q, setQ] = useState('');

  useEffect(() => {
    if (!open) setQ('');
  }, [open]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        onOpenChange(!open);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onOpenChange]);

  const keyword = q.trim().toLowerCase();

  const matchedRoutes = useMemo(
    () =>
      QUICK_ROUTES.filter(
        (r) =>
          !keyword ||
          r.label.toLowerCase().includes(keyword) ||
          r.desc.toLowerCase().includes(keyword),
      ),
    [keyword],
  );

  const matchedNodes = useMemo(
    () =>
      nodes
        .filter(
          (n) =>
            !keyword ||
            n.name.toLowerCase().includes(keyword) ||
            (n.publicHost || '').toLowerCase().includes(keyword) ||
            n.address.toLowerCase().includes(keyword) ||
            (n.countryCode || '').toLowerCase().includes(keyword),
        )
        .slice(0, 8),
    [nodes, keyword],
  );

  const jump = (path: string) => {
    onOpenChange(false);
    navigate(path);
  };

  return (
    <Modal open={open} onOpenChange={onOpenChange} title="快速跳转与搜索" className="max-w-xl">
      <div className="flex flex-col gap-3">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[color:var(--xmb-text-muted)]" />
          <Input
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="搜索页面、节点名称、IP 或地区代码..."
            className="pl-9"
          />
        </div>

        <div className="max-h-80 overflow-y-auto space-y-3">
          {matchedRoutes.length > 0 ? (
            <div>
              <div className="mb-1 px-1 text-[11px] font-semibold text-[color:var(--xmb-text-muted)]">
                页面导航
              </div>
              <div className="space-y-1">
                {matchedRoutes.map((r) => (
                  <button
                    key={r.path}
                    type="button"
                    onClick={() => jump(r.path)}
                    className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-sm hover:bg-[color:var(--xmb-card-inner)] cursor-pointer"
                  >
                    <div>
                      <div className="font-medium text-[color:var(--xmb-text)]">{r.label}</div>
                      <div className="text-xs text-[color:var(--xmb-text-muted)]">{r.desc}</div>
                    </div>
                    <ArrowRight className="h-3.5 w-3.5 text-[color:var(--xmb-text-muted)]" />
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          {matchedNodes.length > 0 ? (
            <div>
              <div className="mb-1 px-1 text-[11px] font-semibold text-[color:var(--xmb-text-muted)]">
                节点直达
              </div>
              <div className="space-y-1">
                {matchedNodes.map((n) => (
                  <button
                    key={n.id}
                    type="button"
                    onClick={() => jump(`/nodes/${n.id}`)}
                    className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-sm hover:bg-[color:var(--xmb-card-inner)] cursor-pointer"
                  >
                    <div className="flex items-center gap-2">
                      <StatusDot status={n.status} enable={n.enable} />
                      <Flag code={n.countryCode} />
                      <span className="font-medium text-[color:var(--xmb-text)]">{n.name}</span>
                      <RoleBadge role={n.role} isLocal={n.mode === 'local'} />
                    </div>
                    <span className="inline-flex items-center gap-1 text-xs text-[color:var(--xmb-text-muted)] tabular-nums">
                      <Server className="h-3 w-3" />
                      {n.publicHost || n.address || '本机'}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </Modal>
  );
}
