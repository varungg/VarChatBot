'use client';

import { ThumbsUp, ThumbsDown, Minus } from 'lucide-react';
import { cn } from '@/lib/utils';

// In production, this would fetch from /api/analytics/recent
const mockActivity = [
  { session: 'a3b...', question: 'Is the blue hoodie in stock?', response: 'Yes! The Blue Hoodie (Size M, L) is currently in stock at $49.99.', feedback: 1, time: '2m ago' },
  { session: 'f7c...', question: "What's your return policy?", response: 'We offer 30-day hassle-free returns on all items.', feedback: 1, time: '5m ago' },
  { session: 'b2d...', question: 'Do you ship to Canada?', response: 'Yes, we ship internationally including Canada. Shipping takes 7-14 days.', feedback: null, time: '8m ago' },
  { session: 'e9a...', question: 'Can I change my order?', response: "I don't have that information. Please contact our support team.", feedback: -1, time: '12m ago' },
];

export function RecentActivity() {
  return (
    <div className="bg-card border border-border rounded-xl overflow-hidden">
      <div className="px-5 py-4 border-b border-border flex items-center justify-between">
        <h3 className="text-sm font-semibold text-foreground">Recent Conversations</h3>
        <a href="/conversations" className="text-xs text-primary hover:underline">View all</a>
      </div>
      <div className="divide-y divide-border">
        {mockActivity.map((item, i) => (
          <div key={i} className="px-5 py-3.5 flex items-start gap-4">
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 mb-1">
                <span className="text-xs font-mono text-muted-foreground">#{item.session}</span>
                <span className="text-xs text-muted-foreground">·</span>
                <span className="text-xs text-muted-foreground">{item.time}</span>
              </div>
              <p className="text-sm font-medium text-foreground truncate">Q: {item.question}</p>
              <p className="text-xs text-muted-foreground truncate mt-0.5">A: {item.response}</p>
            </div>
            <div className="flex-shrink-0">
              {item.feedback === 1 && (
                <ThumbsUp size={14} className="text-emerald-400" />
              )}
              {item.feedback === -1 && (
                <ThumbsDown size={14} className="text-red-400" />
              )}
              {item.feedback === null && (
                <Minus size={14} className="text-muted-foreground" />
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
