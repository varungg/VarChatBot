import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '@/lib/api';
import type { KnowledgeSource } from '@chatbot/shared';

interface CreateSourceInput {
  name: string;
  sourceType: string;
  file?: File;
  config?: Record<string, unknown>;
}

export function useSources() {
  const queryClient = useQueryClient();

  const { data: sources = [], isLoading, error } = useQuery<KnowledgeSource[]>({
    queryKey: ['sources'],
    queryFn: async () => {
      const { data } = await apiClient.get('/api/sources');
      return data.data;
    },
    retry: 2,
  });

  const createMutation = useMutation({
    mutationFn: async (input: CreateSourceInput) => {
      const formData = new FormData();
      formData.append('name', input.name);
      formData.append('sourceType', input.sourceType);
      if (input.file) formData.append('file', input.file);
      if (input.config) formData.append('config', JSON.stringify(input.config));

      // Use native fetch instead of axios for FormData uploads.
      // Axios 1.x keeps Content-Type: application/json from instance defaults even when overridden
      // with null/undefined, which breaks multer's multipart parsing on the API server.
      const baseURL = apiClient.defaults.baseURL ?? 'http://localhost:4000';
      const shopHeader = apiClient.defaults.headers?.['x-shopify-shop-domain'] as string | undefined
        ?? (typeof window !== 'undefined'
          ? (new URLSearchParams(window.location.search).get('shop')
              ?? (process.env.NODE_ENV === 'development' ? 'custom-test-dev.myshopify.com' : ''))
          : '');

      const res = await fetch(`${baseURL}/api/sources`, {
        method: 'POST',
        headers: { 'x-shopify-shop-domain': shopHeader },
        body: formData,
        credentials: 'include',
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: 'Upload failed' }));
        throw new Error(err.error ?? 'Upload failed');
      }
      const json = await res.json();
      return json.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['sources'] });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      await apiClient.delete(`/api/sources/${id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['sources'] });
    },
  });

  const syncMutation = useMutation({
    mutationFn: async (id: string) => {
      await apiClient.post(`/api/sources/${id}/sync`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['sources'] });
    },
  });

  return {
    sources,
    isLoading,
    error,
    createSource: createMutation.mutateAsync,
    isCreating: createMutation.isPending,
    deleteSource: deleteMutation.mutate,
    syncSource: syncMutation.mutate,
  };
}
