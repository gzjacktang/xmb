import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Button, Descriptions, Input, Modal, Space, Typography, message } from 'antd';
import { CopyOutlined, KeyOutlined } from '@ant-design/icons';

import {
  AgentNodeProvisionResultSchema,
  type AgentNodeProvisionResult,
} from '@/generated/zod';
import { ClipboardManager, HttpUtil } from '@/utils';
import { parseMsg } from '@/utils/zodValidate';

interface NodeInstallModalProps {
  open: boolean;
  nodeId: number | null;
  provision: AgentNodeProvisionResult | null;
  onClose: () => void;
  onTokenRotated: (next: AgentNodeProvisionResult) => void;
}

export default function NodeInstallModal({
  open,
  nodeId,
  provision,
  onClose,
  onTokenRotated,
}: NodeInstallModalProps) {
  const { t } = useTranslation();
  const [rotating, setRotating] = useState(false);
  const [modal, modalHolder] = Modal.useModal();
  const [messageApi, messageHolder] = message.useMessage();

  const copyValue = async (text: string) => {
    const ok = await ClipboardManager.copyText(text);
    if (ok) {
      messageApi.success(t('copied'));
    }
  };

  const confirmRotate = () => {
    if (!nodeId || rotating) return;
    modal.confirm({
      title: t('pages.nodes.rotateTokenConfirmTitle'),
      content: t('pages.nodes.rotateTokenConfirmContent'),
      okText: t('pages.nodes.rotateToken'),
      okButtonProps: { danger: true },
      cancelText: t('cancel'),
      onOk: async () => {
        setRotating(true);
        try {
          const msg = await HttpUtil.post(`/panel/api/nodes/rotateToken/${nodeId}`);
          if (!msg?.success) return;
          const parsed = parseMsg(msg, AgentNodeProvisionResultSchema, 'nodes/rotateToken');
          if (parsed.obj) {
            onTokenRotated(parsed.obj);
          }
        } finally {
          setRotating(false);
        }
      },
    });
  };

  const hasPlainToken = Boolean(provision?.nodeToken);

  return (
    <Modal
      open={open}
      title={t('pages.nodes.installModalTitle', { name: provision?.node?.name || '' })}
      onCancel={onClose}
      footer={(
        <Space wrap>
          {nodeId != null && (
            <Button
              icon={<KeyOutlined />}
              loading={rotating}
              onClick={confirmRotate}
            >
              {t('pages.nodes.rotateToken')}
            </Button>
          )}
          {provision?.installCommand && (
            <Button
              type="primary"
              icon={<CopyOutlined />}
              onClick={() => { void copyValue(provision.installCommand); }}
            >
              {t('pages.nodes.copyInstallCommand')}
            </Button>
          )}
          <Button onClick={onClose}>{t('close')}</Button>
        </Space>
      )}
      width={680}
      destroyOnHidden
    >
      {modalHolder}
      {messageHolder}
      <Space direction="vertical" size="middle" style={{ width: '100%' }}>
        {hasPlainToken ? (
          <Alert
            type="warning"
            showIcon
            title={t('pages.nodes.tokenShownOnceTitle')}
            description={t('pages.nodes.tokenShownOnceDesc')}
          />
        ) : (
          <Alert
            type="info"
            showIcon
            title={t('pages.nodes.tokenHiddenTitle')}
            description={t('pages.nodes.tokenHiddenDesc')}
          />
        )}

        <Descriptions column={1} size="small" bordered>
          <Descriptions.Item label={t('pages.nodes.masterWsUrl')}>
            <Typography.Text code>{provision?.masterWsUrl || '—'}</Typography.Text>
          </Descriptions.Item>
          {provision?.nodeToken && (
            <Descriptions.Item label={t('pages.nodes.nodeToken')}>
              <Space wrap>
                <Typography.Text code>{provision.nodeToken}</Typography.Text>
                <Button
                  size="small"
                  icon={<CopyOutlined />}
                  onClick={() => { void copyValue(provision.nodeToken || ''); }}
                >
                  {t('copy')}
                </Button>
              </Space>
            </Descriptions.Item>
          )}
          {provision?.certSha256 && (
            <Descriptions.Item label={t('pages.nodes.certPin')}>
              <Typography.Text code>{provision.certSha256}</Typography.Text>
            </Descriptions.Item>
          )}
        </Descriptions>

        <div>
          <Typography.Text strong>{t('pages.nodes.installCommandLabel')}</Typography.Text>
          <Input.TextArea
            readOnly
            value={provision?.installCommand || ''}
            autoSize={{ minRows: 3, maxRows: 6 }}
            style={{ marginTop: 8, fontFamily: 'monospace' }}
          />
        </div>
      </Space>
    </Modal>
  );
}
