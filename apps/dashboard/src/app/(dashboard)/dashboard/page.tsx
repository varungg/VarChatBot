import { Suspense } from 'react';
import { MetricsGrid } from '@/components/dashboard/MetricsGrid';
import { QueryChart } from '@/components/dashboard/QueryChart';
import { TopQuestions } from '@/components/dashboard/TopQuestions';
import { RecentActivity } from '@/components/dashboard/RecentActivity';

export default function DashboardPage() {
  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <h1 className="text-2xl font-bold text-foreground">Dashboard</h1>
        <p className="text-sm text-muted-foreground mt-1">
          Monitor your AI chatbot performance and customer interactions
        </p>
      </div>

      {/* Metrics */}
      <Suspense fallback={<MetricsGridSkeleton />}>
        <MetricsGrid />
      </Suspense>

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2">
          <Suspense fallback={<ChartSkeleton />}>
            <QueryChart />
          </Suspense>
        </div>
        <div>
          <Suspense fallback={<ChartSkeleton />}>
            <TopQuestions />
          </Suspense>
        </div>
      </div>

      {/* Recent conversations */}
      <Suspense fallback={<div className="h-48 bg-card rounded-xl border border-border animate-pulse" />}>
        <RecentActivity />
      </Suspense>
    </div>
  );
}

function MetricsGridSkeleton() {
  return (
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
      {Array.from({ length: 4 }).map((_, i) => (
        <div key={i} className="h-28 bg-card rounded-xl border border-border animate-pulse" />
      ))}
    </div>
  );
}

function ChartSkeleton() {
  return <div className="h-72 bg-card rounded-xl border border-border animate-pulse" />;
}
