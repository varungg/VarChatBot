'use client';

import { useAnalytics } from '@/hooks/useAnalytics';

export function TopQuestions() {
  const { data, isLoading } = useAnalytics('7d');
  const questions = data?.topQuestions ?? [];
  const maxCount = questions[0]?.count ?? 1;

  return (
    <div className="bg-card border border-border rounded-xl p-5 h-full">
      <h3 className="text-sm font-semibold text-foreground mb-1">Top Questions</h3>
      <p className="text-xs text-muted-foreground mb-5">Most asked in last 7 days</p>

      {isLoading ? (
        <div className="space-y-3">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="h-8 bg-secondary rounded animate-pulse" />
          ))}
        </div>
      ) : (
        <div className="space-y-3">
          {questions.slice(0, 7).map((q, i) => (
            <div key={i} className="flex items-center gap-2.5">
              <span className="text-xs text-muted-foreground w-4 text-right font-mono">
                {i + 1}
              </span>
              <div className="flex-1 relative h-7 bg-secondary rounded-md overflow-hidden">
                <div
                  className="absolute inset-y-0 left-0 bg-primary/20 rounded-md transition-all"
                  style={{ width: `${(q.count / maxCount) * 100}%` }}
                />
                <span className="absolute inset-0 flex items-center px-2.5 text-xs text-muted-foreground truncate">
                  {q.question}
                </span>
              </div>
              <span className="text-xs text-primary font-semibold w-8 text-right font-mono">
                {q.count}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
