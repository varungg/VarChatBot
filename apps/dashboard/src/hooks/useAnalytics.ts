import { useQuery } from '@tanstack/react-query';
import { apiClient } from '@/lib/api';
import type { AnalyticsSummary } from '@chatbot/shared';

export function useAnalytics(period: '7d' | '30d' | '90d' = '7d') {
  return useQuery<AnalyticsSummary>({
    queryKey: ['analytics', period],
    queryFn: async () => {
      const { data } = await apiClient.get(`/api/analytics?period=${period}`);
      return data.data;
    },
    staleTime: 5 * 60 * 1000, // 5 minutes
    retry: 2,
    // Return empty data on error so components render gracefully
    placeholderData: {
      period,
      totalQueries: 0,
      resolvedByAI: 0,
      avgResponseMs: 0,
      escalated: 0,
      daily: [],
      topQuestions: [],
    },
  });
}
