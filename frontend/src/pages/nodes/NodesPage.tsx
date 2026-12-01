import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import {
  Button,
  Card,
  Col,
  ConfigProvider,
  Input,
  Layout,
  Modal,
  Result,
  Row,
  Space,
  Spin,
  Statistic,
  Switch,
  Table,
  Tag,
  Tooltip,
  Typography,
  message,
  type TableColumnType,
} from 'antd';
import {
  CheckCircleOutlined,
  CloudDownloadOutlined,
  ClusterOutlined,
  CodeOutlined,
  DeleteOutlined,
  DisconnectOutlined,
  EditOutlined,
  PlusOutlined,
  ReloadOutlined,
  SearchOutlined,
  SyncOutlined,
  TeamOutlined,
} from '@ant-design/icons';

import { keys } from '@/api/queryKeys';
import { useNodesQuery } from '@/api/queries/useNodesQuery';
import {
  AgentNodeProvisionResultSchema,
  type AgentNodeProvisionResult,
  type Node,
} from '@/generated/zod';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { useTheme } from '@/hooks/useTheme';
import AppSidebar from '@/layouts/AppSidebar';
import { HttpUtil, SizeFormatter } from '@/utils';
import { setMessageInstance } from '@/utils/messageBus';
import { parseMsg } from '@/utils/zodValidate';

import NodeFormModal from './NodeFormModal';
import NodeInstallModal from './NodeInstallModal';
import NodeXrayModal from './NodeXrayModal';
import './NodesPage.css';

function formatUptime(secs: number): string {
  if (!secs || secs <= 0) return '—';
  const days = Math.floor(secs / 86400);
  const hours = Math.floor((secs % 86400) / 3600);
  const mins = Math.floor((secs % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m`;
}

export default function NodesPage() {
  const { t } = useTranslation();
  const { isDark, isUltra, antdThemeConfig } = useTheme();
  const { isMobile } = useMediaQuery();
  const queryClient = useQueryClient();

  const [modal, modalContextHolder] = Modal.useModal();
  const [messageApi, messageContextHolder] = message.useMessage();
  useEffect(() => { setMessageInstance(messageApi); }, [messageApi]);

  const nodesQuery = useNodesQuery();
  const nodes = useMemo(() => nodesQuery.data ?? [], [nodesQuery.data]);

  const [searchKey, setSearchKey] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const [formMode, setFormMode] = useState<'add' | 'edit'>('add');
  const [editingNode, setEditingNode] = useState<Node | null>(null);

  const [installOpen, setInstallOpen] = useState(false);
  const [installNodeId, setInstallNodeId] = useState<number | null>(null);
  const [provisionInfo, setProvisionInfo] = useState<AgentNodeProvisionResult | null>(null);
  const [syncingId, setSyncingId] = useState<number | null>(null);
  const [xrayNodeId, setXrayNodeId] = useState<number | null>(null);

  const xrayNode = useMemo(
    () => (xrayNodeId == null ? null : nodes.find((n) => n.id === xrayNodeId) ?? null),
    [nodes, xrayNodeId],
  );

  const refresh = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: keys.nodes.root() });
  }, [queryClient]);

  const filteredNodes = useMemo(() => {
    const q = searchKey.trim().toLowerCase();
    if (!q) return nodes;
    return nodes.filter((n) => (
      n.name.toLowerCase().includes(q)
      || n.address.toLowerCase().includes(q)
      || (n.remark || '').toLowerCase().includes(q)
      || (n.remoteIp || '').toLowerCase().includes(q)
    ));
  }, [nodes, searchKey]);

  const summary = useMemo(() => {
    let online = 0;
    let offline = 0;
    let inbounds = 0;
    for (const n of nodes) {
      if (n.enable && n.status === 'online') online += 1;
      else offline += 1;
      inbounds += n.inboundCount || 0;
    }
    return { total: nodes.length, online, offline, inbounds };
  }, [nodes]);

  const openAdd = () => {
    setFormMode('add');
    setEditingNode(null);
    setFormOpen(true);
  };

  const openEdit = useCallback((record: Node) => {
    setFormMode('edit');
    setEditingNode(record);
    setFormOpen(true);
  }, []);

  const openInstallModal = useCallback(async (record: Node) => {
    const msg = await HttpUtil.get(`/panel/api/nodes/installCommand/${record.id}`);
    if (!msg?.success) return;
    const parsed = parseMsg(msg, AgentNodeProvisionResultSchema, 'nodes/installCommand');
    if (!parsed.obj) return;
    setInstallNodeId(record.id);
    setProvisionInfo(parsed.obj);
    setInstallOpen(true);
  }, []);

  const handleToggleEnable = useCallback(async (record: Node, next: boolean) => {
    const msg = await HttpUtil.post(`/panel/api/nodes/setEnable/${record.id}`, { enable: next });
    if (msg?.success) {
      refresh();
    }
  }, [refresh]);

  const handleSync = useCallback(async (record: Node) => {
    setSyncingId(record.id);
    try {
      const msg = await HttpUtil.post(`/panel/api/nodes/sync/${record.id}`);
      if (msg?.success) {
        refresh();
      }
    } finally {
      setSyncingId(null);
    }
  }, [refresh]);

  const handleDelete = useCallback((record: Node) => {
    modal.confirm({
      title: t('pages.nodes.deleteConfirmTitle', { name: record.name }),
      content: t('pages.nodes.deleteConfirmContent'),
      okText: t('delete'),
      okButtonProps: { danger: true },
      cancelText: t('cancel'),
      onOk: async () => {
        const msg = await HttpUtil.post(`/panel/api/nodes/del/${record.id}`);
        if (msg?.success) {
          refresh();
          void queryClient.invalidateQueries({ queryKey: keys.inbounds.root() });
        }
      },
    });
  }, [modal, queryClient, refresh, t]);

  const columns = useMemo<TableColumnType<Node>[]>(() => [
    {
      title: t('enable'),
      key: 'enable',
      width: 80,
      align: 'center',
      render: (_, record) => (
        <Switch
          checked={record.enable}
          onChange={(checked) => { void handleToggleEnable(record, checked); }}
        />
      ),
    },
    {
      title: t('pages.nodes.name'),
      key: 'name',
      width: 170,
      render: (_, record) => (
        <div>
          <Typography.Text strong>{record.name}</Typography.Text>
          {record.remark && (
            <div className="nodes-subtext">{record.remark}</div>
          )}
        </div>
      ),
    },
    {
      title: t('pages.nodes.address'),
      key: 'address',
      width: 180,
      render: (_, record) => (
        <div>
          <Typography.Text code>{record.address}</Typography.Text>
          {record.remoteIp && record.remoteIp !== record.address && (
            <div className="nodes-subtext">WSS: {record.remoteIp}</div>
          )}
        </div>
      ),
    },
    {
      title: t('status'),
      key: 'status',
      width: 190,
      render: (_, record) => {
        const isOnline = record.enable && record.status === 'online';
        const isPendingSync = record.configDirty || (record.configRev > 0 && record.appliedRev !== record.configRev);
        return (
          <Space size={4} wrap>
            <Tag color={isOnline ? 'success' : 'default'}>
              {isOnline ? t('online') : t('offline')}
            </Tag>
            {isOnline && record.latencyMs > 0 && (
              <Tag color="blue">{record.latencyMs} ms</Tag>
            )}
            <Tooltip title={`rev ${record.appliedRev}/${record.configRev}${record.lastError ? ` · ${record.lastError}` : ''}`}>
              <Tag color={isPendingSync ? 'warning' : 'cyan'}>
                {isPendingSync ? t('pages.nodes.syncPending') : t('pages.nodes.synced')}
              </Tag>
            </Tooltip>
          </Space>
        );
      },
    },
    {
      title: 'Xray',
      key: 'xray',
      width: 150,
      render: (_, record) => {
        const state = record.xrayState || '—';
        const stateColor = state === 'running' ? 'green' : state === 'error' ? 'error' : 'default';
        return (
          <Space size={4} wrap>
            <Tooltip title={record.xrayError || undefined}>
              <Tag color={stateColor}>{state}</Tag>
            </Tooltip>
            {record.xrayVersion && (
              <span className="nodes-subtext">{record.xrayVersion}</span>
            )}
          </Space>
        );
      },
    },
    {
      title: t('pages.nodes.resources'),
      key: 'resources',
      width: 210,
      render: (_, record) => {
        if (!record.enable || record.status !== 'online') {
          return <span className="nodes-subtext">—</span>;
        }
        return (
          <div>
            <div className="nodes-metrics-line">
              CPU {record.cpuPct.toFixed(1)}% · Mem {record.memPct.toFixed(1)}% · {formatUptime(record.uptimeSecs)}
            </div>
            <div className="nodes-subtext">
              ↑ {SizeFormatter.sizeFormat(record.netUp)}/s · ↓ {SizeFormatter.sizeFormat(record.netDown)}/s
            </div>
          </div>
        );
      },
    },
    {
      title: t('pages.nodes.workload'),
      key: 'workload',
      width: 150,
      render: (_, record) => (
        <Space size={4} wrap>
          <Tag>{t('menu.inbounds')}: {record.inboundCount}</Tag>
          <Tag icon={<TeamOutlined />}>
            {record.clientCount}
            {record.onlineCount > 0 ? ` (${record.onlineCount})` : ''}
          </Tag>
        </Space>
      ),
    },
    {
      title: t('pages.inbounds.operate'),
      key: 'actions',
      width: 190,
      align: 'center',
      render: (_, record) => {
        const isOnline = record.enable && record.status === 'online';
        return (
          <Space size={4}>
            <Tooltip title={t('pages.nodes.installScript')}>
              <Button
                size="small"
                icon={<CodeOutlined />}
                aria-label={t('pages.nodes.installScript')}
                onClick={() => { void openInstallModal(record); }}
              />
            </Tooltip>
            <Tooltip title={t('pages.nodes.syncNow')}>
              <Button
                size="small"
                icon={<SyncOutlined spin={syncingId === record.id} />}
                aria-label={t('pages.nodes.syncNow')}
                onClick={() => { void handleSync(record); }}
              />
            </Tooltip>
            <Tooltip title={isOnline ? t('pages.nodes.upgradeXray') : t('pages.nodes.upgradeXrayOfflineHint')}>
              <Button
                size="small"
                icon={<CloudDownloadOutlined />}
                aria-label={t('pages.nodes.upgradeXray')}
                disabled={!isOnline}
                onClick={() => setXrayNodeId(record.id)}
              />
            </Tooltip>
            <Tooltip title={t('edit')}>
              <Button
                size="small"
                icon={<EditOutlined />}
                aria-label={t('edit')}
                onClick={() => openEdit(record)}
              />
            </Tooltip>
            <Tooltip title={t('delete')}>
              <Button
                size="small"
                danger
                icon={<DeleteOutlined />}
                aria-label={t('delete')}
                onClick={() => handleDelete(record)}
              />
            </Tooltip>
          </Space>
        );
      },
    },
  ], [handleDelete, handleSync, handleToggleEnable, openEdit, openInstallModal, syncingId, t]);

  const errorMessage = nodesQuery.error instanceof Error ? nodesQuery.error.message : '';

  return (
    <ConfigProvider theme={antdThemeConfig}>
      {messageContextHolder}
      {modalContextHolder}
      <Layout className={`nodes-page${isDark ? ' is-dark' : ''}${isUltra ? ' is-ultra' : ''}`}>
        <AppSidebar />

        <Layout className="content-shell">
          <Layout.Content id="content-layout" className="content-area">
            <Spin spinning={nodesQuery.isLoading} delay={200} description={t('loading')} size="large">
              {nodesQuery.isLoading ? (
                <div className="loading-spacer" />
              ) : errorMessage ? (
                <Result
                  status="error"
                  title={t('somethingWentWrong')}
                  subTitle={errorMessage}
                  extra={<Button type="primary" onClick={refresh}>{t('refresh')}</Button>}
                />
              ) : (
                <Row gutter={[isMobile ? 8 : 16, 12]}>
                  <Col span={24}>
                    <Card size="small" hoverable className="summary-card">
                      <Row gutter={[16, 12]}>
                        <Col xs={12} sm={6}>
                          <Statistic
                            title={t('pages.nodes.totalNodes')}
                            value={summary.total}
                            prefix={<ClusterOutlined />}
                          />
                        </Col>
                        <Col xs={12} sm={6}>
                          <Statistic
                            title={t('online')}
                            value={summary.online}
                            prefix={<CheckCircleOutlined />}
                          />
                        </Col>
                        <Col xs={12} sm={6}>
                          <Statistic
                            title={t('offline')}
                            value={summary.offline}
                            prefix={<DisconnectOutlined />}
                          />
                        </Col>
                        <Col xs={12} sm={6}>
                          <Statistic
                            title={t('pages.nodes.attachedInbounds')}
                            value={summary.inbounds}
                          />
                        </Col>
                      </Row>
                    </Card>
                  </Col>

                  <Col span={24}>
                    <Card size="small">
                      <div className="nodes-toolbar">
                        <Space wrap>
                          <Button type="primary" icon={<PlusOutlined />} onClick={openAdd}>
                            {t('pages.nodes.addNode')}
                          </Button>
                          <Button icon={<ReloadOutlined />} onClick={refresh}>
                            {t('refresh')}
                          </Button>
                        </Space>
                        <Input
                          allowClear
                          prefix={<SearchOutlined />}
                          placeholder={t('pages.nodes.searchPlaceholder')}
                          value={searchKey}
                          onChange={(e) => setSearchKey(e.target.value)}
                          style={{ maxWidth: 280 }}
                        />
                      </div>

                      <Table<Node>
                        rowKey="id"
                        size="small"
                        columns={columns}
                        dataSource={filteredNodes}
                        scroll={{ x: 1210 }}
                        pagination={{ pageSize: 25, hideOnSinglePage: true }}
                      />
                    </Card>
                  </Col>
                </Row>
              )}
            </Spin>
          </Layout.Content>
        </Layout>

        <NodeFormModal
          open={formOpen}
          mode={formMode}
          node={editingNode}
          onClose={() => setFormOpen(false)}
          onSaved={(provision) => {
            refresh();
            if (provision) {
              setInstallNodeId(provision.node?.id ?? null);
              setProvisionInfo(provision);
              setInstallOpen(true);
            }
          }}
        />

        <NodeInstallModal
          open={installOpen}
          nodeId={installNodeId}
          provision={provisionInfo}
          onClose={() => setInstallOpen(false)}
          onTokenRotated={(next) => {
            setProvisionInfo(next);
            refresh();
          }}
        />

        <NodeXrayModal
          open={xrayNodeId !== null}
          node={xrayNode}
          onClose={() => setXrayNodeId(null)}
          onUpgraded={refresh}
        />
      </Layout>
    </ConfigProvider>
  );
}
