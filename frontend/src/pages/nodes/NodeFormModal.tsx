import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Form, Input, Modal, Switch, message } from 'antd';

import {
  AgentNodeProvisionResultSchema,
  NodeSchema,
  type AgentNodeProvisionResult,
  type Node,
} from '@/generated/zod';
import { HttpUtil } from '@/utils';
import { parseMsg } from '@/utils/zodValidate';

interface NodeFormModalProps {
  open: boolean;
  mode: 'add' | 'edit';
  node: Node | null;
  onClose: () => void;
  onSaved: (provision?: AgentNodeProvisionResult) => void;
}

interface NodeFormValues {
  name: string;
  address: string;
  remark: string;
  enable: boolean;
}

export default function NodeFormModal({
  open,
  mode,
  node,
  onClose,
  onSaved,
}: NodeFormModalProps) {
  const { t } = useTranslation();
  const [form] = Form.useForm<NodeFormValues>();
  const [saving, setSaving] = useState(false);
  const [messageApi, messageHolder] = message.useMessage();

  useEffect(() => {
    if (!open) return;
    if (mode === 'edit' && node) {
      form.setFieldsValue({
        name: node.name,
        address: node.address,
        remark: node.remark || '',
        enable: node.enable,
      });
    } else {
      form.setFieldsValue({
        name: '',
        address: '',
        remark: '',
        enable: true,
      });
    }
  }, [open, mode, node, form]);

  const handleSubmit = async () => {
    let values: NodeFormValues;
    try {
      values = await form.validateFields();
    } catch {
      return;
    }

    setSaving(true);
    try {
      const payload = {
        name: values.name.trim(),
        address: values.address.trim(),
        remark: (values.remark || '').trim(),
        enable: Boolean(values.enable),
      };

      if (mode === 'edit' && node) {
        const msg = await HttpUtil.post(`/panel/api/nodes/update/${node.id}`, payload);
        if (!msg?.success) return;
        parseMsg(msg, NodeSchema, 'nodes/update');
        onSaved();
        onClose();
        return;
      }

      const msg = await HttpUtil.post('/panel/api/nodes/add', payload);
      if (!msg?.success) return;
      const parsed = parseMsg(msg, AgentNodeProvisionResultSchema, 'nodes/add');
      if (!parsed.obj) {
        messageApi.error(t('somethingWentWrong'));
        return;
      }
      onSaved(parsed.obj);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      title={mode === 'edit' ? t('pages.nodes.editNode') : t('pages.nodes.addNode')}
      okText={mode === 'edit' ? t('save') : t('create')}
      cancelText={t('cancel')}
      confirmLoading={saving}
      onCancel={onClose}
      onOk={() => { void handleSubmit(); }}
      destroyOnHidden
    >
      {messageHolder}
      <Form form={form} layout="vertical">
        <Form.Item name="enable" label={t('enable')} valuePropName="checked">
          <Switch />
        </Form.Item>
        <Form.Item
          name="name"
          label={t('pages.nodes.name')}
          rules={[{ required: true, whitespace: true, message: t('pages.nodes.nameRequired') }]}
        >
          <Input placeholder="hk-edge-1" maxLength={64} />
        </Form.Item>
        <Form.Item
          name="address"
          label={t('pages.nodes.address')}
          extra={t('pages.nodes.addressHelp')}
          rules={[{ required: true, whitespace: true, message: t('pages.nodes.addressRequired') }]}
        >
          <Input placeholder="hk1.example.com" maxLength={255} />
        </Form.Item>
        <Form.Item name="remark" label={t('remark')}>
          <Input placeholder={t('pages.nodes.remarkPlaceholder')} maxLength={255} />
        </Form.Item>
      </Form>
    </Modal>
  );
}
