'use client';

import { useState } from 'react';
import { useAnalytics } from '@/hooks/useAnalytics';
import { QueryChart } from '@/components/dashboard/QueryChart';
import { TopQuestions } from '@/components/dashboard/TopQuestions';
import { TrendingUp, MessageSquare, CheckCircle, Clock, ThumbsUp, ThumbsDown } from 'lucide-react';

type Period = '7d' | '30d' | '90d';

export default function AnalyticsPage() {
  const [period, setPeriod] = useState<Period>('7d');
  const { data, isLoading, error } = useAnalytics(period);

  if (error) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="text-center">
          <p className="text-sm font-medium text-foreground">Failed to load analytics</p>
          <p className="text-xs text-muted-foreground mt-1">Make sure the API server is running</p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-foreground">Analytics</h1>
          <p className="text-sm text-muted-foreground mt-1">Detailed performance metrics for your AI chatbot</p>
        </div>
        <div className="flex gap-1.5">
          {(['7d', '30d', '90d'] as Period[]).map((p) => (
            <button
              key={p}
              onClick={() => setPeriod(p)}
              className={`px-3 py-1.5 text-xs rounded-md transition-colors border ${
                period === p
                  ? 'bg-primary/20 text-primary border-primary/30'
                  : 'text-muted-foreground border-border hover:text-foreground'
              }`}
            >
              Last {p}
            </button>
          ))}
        </div>
      </div>

      {/* Summary cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          { label: 'Total Queries', icon: MessageSquare, color: 'text-blue-400', bg: 'bg-blue-400/10',
            value: isLoading ? '—' : (data?.totalQueries ?? 0).toLocaleString() },
          { label: 'Resolved by AI', icon: CheckCircle, color: 'text-emerald-400', bg: 'bg-emerald-400/10',
            value: isLoading ? '—' : `${data && data.totalQueries > 0 ? Math.round((data.resolvedByAI / data.totalQueries) * 100) : 0}%` },
          { label: 'Avg Response Time', icon: Clock, color: 'text-violet-400', bg: 'bg-violet-400/10',
            value: isLoading ? '—' : `${((data?.avgResponseMs ?? 0) / 1000).toFixed(1)}s` },
          { label: 'Escalated', icon: TrendingUp, color: 'text-amber-400', bg: 'bg-amber-400/10',
            value: isLoading ? '—' : (data?.escalated ?? 0).toLocaleString() },
        ].map((card) => (
          <div key={card.label} className="bg-card border border-border rounded-xl p-5">
            {isLoading ? (
              <div className="h-16 animate-pulse" />
            ) : (
              <>
                <div className="flex items-center justify-between mb-3">
                  <span className="text-xs text-muted-foreground font-medium uppercase tracking-wider">{card.label}</span>
                  <div className={`p-1.5 rounded-md ${card.bg}`}>
                    <card.icon size={14} className={card.color} />
                  </div>
                </div>
                <div className="text-2xl font-bold text-foreground">{card.value}</div>
              </>
            )}
          </div>
        ))}
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2">
          <QueryChart />
        </div>
        <div>
          <TopQuestions />
        </div>
      </div>

      {/* Daily breakdown table */}
      <div className="bg-card border border-border rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-border">
          <h3 className="text-sm font-semibold text-foreground">Daily Breakdown</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="border-b border-border">
                {['Date', 'Queries', 'Responses', 'Avg Response', 'Tokens', 'Thumbs Up', 'Thumbs Down'].map((h) => (
                  <th key={h} className="text-left px-5 py-3 text-xs font-medium text-muted-foreground uppercase tracking-wider whitespace-nowrap">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {isLoading
                ? Array.from({ length: 5 }).map((_, i) => (
                    <tr key={i}>
                      {Array.from({ length: 7 }).map((_, j) => (
                        <td key={j} className="px-5 py-3">
                          <div className="h-3 bg-secondary rounded animate-pulse w-16" />
                        </td>
                      ))}
                    </tr>
                  ))
                : (data?.daily ?? []).length === 0
                ? (
                  <tr>
                    <td colSpan={7} className="px-5 py-12 text-center text-sm text-muted-foreground">
                      No data yet for this period
                    </td>
                  </tr>
                )
                : data?.daily.map((row) => (
                  <tr key={row.day} className="hover:bg-accent/40 transition-colors">
                    <td className="px-5 py-3 text-sm text-foreground font-medium">{row.day}</td>
                    <td className="px-5 py-3 text-sm text-muted-foreground">{row.totalQueries.toLocaleString()}</td>
                    <td className="px-5 py-3 text-sm text-muted-foreground">{row.totalResponses.toLocaleString()}</td>
                    <td className="px-5 py-3 text-sm text-muted-foreground">{(row.avgResponseMs / 1000).toFixed(1)}s</td>
                    <td className="px-5 py-3 text-sm text-muted-foreground">{row.totalTokens.toLocaleString()}</td>
                    <td className="px-5 py-3">
                      <span className="flex items-center gap-1 text-sm text-emerald-400">
                        <ThumbsUp size={12} /> {row.thumbsUp}
                      </span>
                    </td>
                    <td className="px-5 py-3">
                      <span className="flex items-center gap-1 text-sm text-red-400">
                        <ThumbsDown size={12} /> {row.thumbsDown}
                      </span>
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
