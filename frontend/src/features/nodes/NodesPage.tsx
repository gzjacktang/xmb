import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { LayoutGrid, List, Plus, RefreshCw, Search } from 'lucide-react';
import { keys } from '@/api/queryKeys';
import { useNodesQuery } from '@/api/queries/useNodesQuery';
import {
  AgentNodeProvisionResultSchema,
  type AgentNodeProvisionResult,
  type Node,
} from '@/generated/zod';
import { HttpUtil } from '@/utils';
import { parseMsg } from '@/utils/zodValidate';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Modal } from '@/components/ui/dialog';
import { GlassCard } from '@/components/xmb/GlassCard';
import { NodeCard, NodeRow, type NodeItemActions } from '@/components/xmb/NodeCard';
import { Flag } from '@/components/xmb/NodeBadges';
import { NodeFormDrawer } from './NodeFormDrawer';
import { NodeInstallModal } from './NodeInstallModal';

export default function NodesPage() {
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const { data: nodes = [], isLoading } = useNodesQuery();

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'online' | 'offline'>('all');
  const [countryFilter, setCountryFilter] = useState<string>('');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerMode, setDrawerMode] = useState<'add' | 'edit'>('add');
  const [editingNode, setEditingNode] = useState<Node | null>(null);

  const [installOpen, setInstallOpen] = useState(false);
  const [installNodeId, setInstallNodeId] = useState<number | null>(null);
  const [provisionInfo, setProvisionInfo] = useState<AgentNodeProvisionResult | null>(null);

  const [syncingId, setSyncingId] = useState<number | null>(null);
  const [deletingNode, setDeletingNode] = useState<Node | null>(null);
  const [deleting, setDeleting] = useState(false);

  const refresh = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: keys.nodes.root() });
    void queryClient.invalidateQueries({ queryKey: keys.inbounds.root() });
  }, [queryClient]);

  const countries = useMemo(() => {
    const set = new Set<string>();
    for (const n of nodes) {
      const cc = (n.countryCode || '').trim().toUpperCase();
      if (cc.length === 2) set.add(cc);
    }
    return Array.from(set).sort();
  }, [nodes]);

  const filteredNodes = useMemo(() => {
    const q = search.trim().toLowerCase();
    return nodes.filter((n) => {
      const isOnline =
        n.mode === 'local' ||
        (n.mode === 'external' ? n.enable : n.enable && n.status === 'online');
      if (statusFilter === 'online' && !isOnline) return false;
      if (statusFilter === 'offline' && isOnline) return false;
      if (countryFilter && (n.countryCode || '').toUpperCase() !== countryFilter) return false;
      if (!q) return true;
      return (
        n.name.toLowerCase().includes(q) ||
        (n.publicHost || '').toLowerCase().includes(q) ||
        n.address.toLowerCase().includes(q) ||
        (n.provider || '').toLowerCase().includes(q) ||
        (n.remark || '').toLowerCase().includes(q)
      );
    });
  }, [nodes, statusFilter, countryFilter, search]);

  const openAdd = useCallback(() => {
    setDrawerMode('add');
    setEditingNode(null);
    setDrawerOpen(true);
  }, []);

  useEffect(() => {
    if (searchParams.get('action') === 'add') {
      openAdd();
      const next = new URLSearchParams(searchParams);
      next.delete('action');
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams, openAdd]);

  const openEdit = useCallback((node: Node) => {
    setDrawerMode('edit');
    setEditingNode(node);
    setDrawerOpen(true);
  }, []);

  const openInstall = useCallback(async (node: Node) => {
    const msg = await HttpUtil.get(`/panel/api/nodes/installCommand/${node.id}`);
    if (!msg?.success) return;
    const parsed = parseMsg(msg, AgentNodeProvisionResultSchema, 'nodes/installCommand');
    if (!parsed.obj) return;
    setInstallNodeId(node.id);
    setProvisionInfo(parsed.obj);
    setInstallOpen(true);
  }, []);

  const handleSync = useCallback(
    async (node: Node) => {
      setSyncingId(node.id);
      try {
        const msg = await HttpUtil.post(`/panel/api/nodes/sync/${node.id}`);
        if (msg?.success) refresh();
      } finally {
        setSyncingId(null);
      }
    },
    [refresh],
  );

  const handleToggleEnable = useCallback(
    async (node: Node, next: boolean) => {
      const msg = await HttpUtil.post(`/panel/api/nodes/setEnable/${node.id}`, { enable: next });
      if (msg?.success) refresh();
    },
    [refresh],
  );

  const confirmDelete = async () => {
    if (!deletingNode) return;
    setDeleting(true);
    try {
      const msg = await HttpUtil.post(`/panel/api/nodes/del/${deletingNode.id}`);
      if (msg?.success) {
        setDeletingNode(null);
        refresh();
      }
    } finally {
      setDeleting(false);
    }
  };

  const itemActions: NodeItemActions = useMemo(
    () => ({
      onEdit: openEdit,
      onInstall: openInstall,
      onSync: handleSync,
      onToggleEnable: handleToggleEnable,
      onDelete: (node) => setDeletingNode(node),
      syncingId,
    }),
    [openEdit, openInstall, handleSync, handleToggleEnable, syncingId],
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-[color:var(--xmb-text)]">节点集群管理</h1>
          <p className="text-xs text-[color:var(--xmb-text-muted)]">
            主控本机与全部 xmb-agent 被控节点统一管理；点击节点名称或「节点入站与详情」管理其上的入站
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="secondary" size="sm" onClick={refresh}>
            <RefreshCw className="h-3.5 w-3.5" />
            刷新
          </Button>
          <Button size="sm" onClick={openAdd}>
            <Plus className="h-4 w-4" />
            新增节点
          </Button>
        </div>
      </div>

      <GlassCard className="flex flex-wrap items-center justify-between gap-3 p-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ['all', '全部节点'],
              ['online', '在线'],
              ['offline', '离线/停用'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setStatusFilter(key)}
              className={`rounded-full px-3 py-1 text-xs font-medium cursor-pointer ${
                statusFilter === key
                  ? 'bg-[color:var(--xmb-inbound)] text-white'
                  : 'bg-[color:var(--xmb-card-inner)] text-[color:var(--xmb-text-muted)] hover:text-[color:var(--xmb-text)]'
              }`}
            >
              {label}
            </button>
          ))}

          {countries.length > 0 ? (
            <div className="ml-1 flex flex-wrap items-center gap-1 border-l border-[color:var(--xmb-border-subtle)] pl-2.5">
              {countries.map((cc) => (
                <button
                  key={cc}
                  type="button"
                  onClick={() => setCountryFilter((prev) => (prev === cc ? '' : cc))}
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium cursor-pointer ${
                    countryFilter === cc
                      ? 'bg-[color:var(--xmb-traffic)] text-white'
                      : 'bg-[color:var(--xmb-card-inner)] text-[color:var(--xmb-text-muted)] hover:text-[color:var(--xmb-text)]'
                  }`}
                >
                  <Flag code={cc} className="text-[11px]" />
                  {cc}
                </button>
              ))}
            </div>
          ) : null}
        </div>

        <div className="flex items-center gap-2">
          <div className="relative w-52 sm:w-64">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[color:var(--xmb-text-muted)]" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜索名称、地址、厂商..."
              className="h-8 pl-8 text-xs"
            />
          </div>

          <div className="xmb-inner inline-flex p-0.5">
            <button
              type="button"
              aria-label="卡片视图"
              onClick={() => setViewMode('grid')}
              className={`rounded-md p-1.5 cursor-pointer ${
                viewMode === 'grid'
                  ? 'bg-[color:var(--xmb-card-solid)] text-[color:var(--xmb-text)] shadow-2xs'
                  : 'text-[color:var(--xmb-text-muted)]'
              }`}
            >
              <LayoutGrid className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              aria-label="列表视图"
              onClick={() => setViewMode('list')}
              className={`rounded-md p-1.5 cursor-pointer ${
                viewMode === 'list'
                  ? 'bg-[color:var(--xmb-card-solid)] text-[color:var(--xmb-text)] shadow-2xs'
                  : 'text-[color:var(--xmb-text-muted)]'
              }`}
            >
              <List className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </GlassCard>

      {isLoading ? (
        <GlassCard className="py-12 text-center text-sm text-[color:var(--xmb-text-muted)]">
          正在加载节点列表…
        </GlassCard>
      ) : viewMode === 'grid' ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {filteredNodes.map((node) => (
            <NodeCard key={node.id} node={node} actions={itemActions} />
          ))}
        </div>
      ) : (
        <GlassCard className="overflow-x-auto p-0">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-[color:var(--xmb-border-subtle)] text-xs text-[color:var(--xmb-text-muted)]">
                <th className="px-3.5 py-2.5 font-medium">节点</th>
                <th className="px-3.5 py-2.5 font-medium">地址 / 厂商</th>
                <th className="px-3.5 py-2.5 font-medium">周期流量 / 额度</th>
                <th className="px-3.5 py-2.5 font-medium">入站与在线</th>
                <th className="px-3.5 py-2.5 font-medium">实时速率</th>
                <th className="px-3.5 py-2.5 font-medium">同步</th>
                <th className="px-3.5 py-2.5 text-right font-medium">操作</th>
              </tr>
            </thead>
            <tbody>
              {filteredNodes.map((node) => (
                <NodeRow key={node.id} node={node} actions={itemActions} />
              ))}
            </tbody>
          </table>
        </GlassCard>
      )}

      <NodeFormDrawer
        open={drawerOpen}
        onOpenChange={setDrawerOpen}
        mode={drawerMode}
        node={editingNode}
        onSaved={(provision) => {
          refresh();
          if (provision?.node && provision.node.mode !== 'external' && provision.installCommand) {
            setInstallNodeId(provision.node.id);
            setProvisionInfo(provision);
            setInstallOpen(true);
          }
        }}
      />

      <NodeInstallModal
        open={installOpen}
        onOpenChange={setInstallOpen}
        nodeId={installNodeId}
        info={provisionInfo}
        onUpdatedInfo={(next) => {
          setProvisionInfo(next);
          refresh();
        }}
      />

      <Modal
        open={deletingNode != null}
        onOpenChange={(open) => {
          if (!open) setDeletingNode(null);
        }}
        title={`删除节点「${deletingNode?.name ?? ''}」`}
        description="删除后将断开该节点的 Agent 连接，并移除绑定到该节点的入站配置。此操作不可撤销。"
        footer={
          <>
            <Button variant="secondary" onClick={() => setDeletingNode(null)}>
              取消
            </Button>
            <Button variant="danger" disabled={deleting} onClick={confirmDelete}>
              {deleting ? '正在删除…' : '确认删除'}
            </Button>
          </>
        }
      >
        <p className="text-xs text-[color:var(--xmb-text-muted)]">
          若远端服务器仍在运行 `xmb-agent.service`，可在删除后登录服务器执行卸载命令清理。
        </p>
      </Modal>
    </div>
  );
}
