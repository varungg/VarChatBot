import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '@/lib/api';

interface ConnectionStatus {
  connected: boolean;
  shopDomain: string | null;
}

interface TestResult {
  connected: boolean;
  shopName?: string;
  domain?: string;
  error?: string;
}

interface ShopInfo {
  name: string;
  domain: string;
  email: string;
  currency: string;
  country: string;
  plan: string;
  myshopifyDomain: string;
}

export function useShopifyConnection() {
  const queryClient = useQueryClient();

  // Connection status
  const { data: status, isLoading } = useQuery<ConnectionStatus>({
    queryKey: ['shopify-status'],
    queryFn: async () => {
      const { data } = await apiClient.get('/api/shopify/status');
      return data.data;
    },
    retry: 2,
  });

  // Shop info (only fetch when connected)
  const { data: shopInfo, isLoading: isLoadingShop } = useQuery<ShopInfo>({
    queryKey: ['shopify-shop'],
    queryFn: async () => {
      const { data } = await apiClient.get('/api/shopify/shop');
      return data.data;
    },
    enabled: !!status?.connected,
    retry: 1,
  });

  // Test connection
  const testMutation = useMutation<TestResult>({
    mutationFn: async () => {
      const { data } = await apiClient.get('/api/shopify/test');
      return data.data;
    },
  });

  // Disconnect
  const disconnectMutation = useMutation({
    mutationFn: async () => {
      await apiClient.post('/api/shopify/disconnect');
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['shopify-status'] });
      queryClient.invalidateQueries({ queryKey: ['shopify-shop'] });
    },
  });

  return {
    status,
    shopInfo,
    isLoading,
    isLoadingShop,
    testConnection: testMutation.mutateAsync,
    testResult: testMutation.data,
    isTesting: testMutation.isPending,
    disconnect: disconnectMutation.mutateAsync,
    isDisconnecting: disconnectMutation.isPending,
  };
}
