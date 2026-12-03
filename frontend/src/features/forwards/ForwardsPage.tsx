import { ArrowLeftRight, Network } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { GlassCard } from '@/components/xmb/GlassCard';

export default function ForwardsPage() {
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-lg font-bold text-[color:var(--xmb-text)]">中转转发端口</h1>
            <Badge tone="amber">P4 开放</Badge>
          </div>
          <p className="text-xs text-[color:var(--xmb-text-muted)]">
            汇总管理所有中转机上的 dokodemo-door 端口、独立流量配额、到期时间与线路 TCPing 延迟
          </p>
        </div>
        <Button asChild variant="secondary" size="sm">
          <Link to="/topology">
            <Network className="h-4 w-4" />
            查看拓扑画布
          </Link>
        </Button>
      </div>

      <GlassCard className="overflow-x-auto p-0">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-[color:var(--xmb-border-subtle)] text-xs text-[color:var(--xmb-text-muted)]">
              <th className="px-4 py-3 font-medium">中转端口</th>
              <th className="px-4 py-3 font-medium">中转 → 落地入站</th>
              <th className="px-4 py-3 font-medium">归属 / 备注</th>
              <th className="px-4 py-3 font-medium">已用 / 额度</th>
              <th className="px-4 py-3 font-medium">到期时间</th>
              <th className="px-4 py-3 font-medium">线路延迟</th>
              <th className="px-4 py-3 font-medium">状态</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td colSpan={7} className="px-4 py-14 text-center">
                <div className="mx-auto flex max-w-md flex-col items-center gap-2.5">
                  <ArrowLeftRight className="h-8 w-8 text-[color:var(--xmb-forward)] opacity-80" />
                  <div className="text-sm font-medium text-[color:var(--xmb-text)]">
                    暂无中转转发规则
                  </div>
                  <p className="text-xs text-[color:var(--xmb-text-muted)]">
                    当前版本已完成节点集群、入站编排与用户订阅闭环；中转端口自动展开至订阅链接将在 P4 迭代上线。
                  </p>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </GlassCard>
    </div>
  );
}
