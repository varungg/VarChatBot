'use client';

import { TrendingUp, TrendingDown, MessageSquare, CheckCircle, Clock, AlertTriangle } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useAnalytics } from '@/hooks/useAnalytics';

const metricConfig = [
  {
    key: 'totalQueries',
    label: 'Total Queries',
    icon: MessageSquare,
    format: (v: number) => v.toLocaleString(),
    color: 'text-blue-400',
    bg: 'bg-blue-400/10',
  },
  {
    key: 'resolvedByAI',
    label: 'AI Resolution Rate',
    icon: CheckCircle,
    format: (v: number, total: number) => `${total > 0 ? Math.round((v / total) * 100) : 0}%`,
    color: 'text-emerald-400',
    bg: 'bg-emerald-400/10',
  },
  {
    key: 'avgResponseMs',
    label: 'Avg. Response Time',
    icon: Clock,
    format: (v: number) => `${(v / 1000).toFixed(1)}s`,
    color: 'text-violet-400',
    bg: 'bg-violet-400/10',
  },
  {
    key: 'escalated',
    label: 'Escalated Chats',
    icon: AlertTriangle,
    format: (v: number) => v.toLocaleString(),
    color: 'text-amber-400',
    bg: 'bg-amber-400/10',
  },
];

export function MetricsGrid() {
  const { data, isLoading } = useAnalytics('7d');

  if (isLoading || !data) {
    return (
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="h-28 bg-card rounded-xl border border-border animate-pulse" />
        ))}
      </div>
    );
  }

  return (
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
      {metricConfig.map((config) => {
        const Icon = config.icon;
        const rawValue = data[config.key as keyof typeof data] as number;
        const formatted = config.key === 'resolvedByAI'
          ? config.format(rawValue, data.totalQueries)
          : config.format(rawValue, 0);

        return (
          <div key={config.key} className="bg-card border border-border rounded-xl p-5">
            <div className="flex items-center justify-between mb-4">
              <span className="text-xs text-muted-foreground font-medium uppercase tracking-wider">
                {config.label}
              </span>
              <div className={cn('p-1.5 rounded-md', config.bg)}>
                <Icon size={14} className={config.color} />
              </div>
            </div>
            <div className="text-2xl font-bold text-foreground">{formatted}</div>
            <div className="flex items-center gap-1 mt-1.5">
              <TrendingUp size={12} className="text-emerald-400" />
              <span className="text-xs text-emerald-400 font-medium">+12.4%</span>
              <span className="text-xs text-muted-foreground">vs last period</span>
            </div>
          </div>
        );
      })}
    </div>
  );
}
