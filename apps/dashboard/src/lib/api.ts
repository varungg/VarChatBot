import axios from 'axios';

export const apiClient = axios.create({
  baseURL: process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000',
  withCredentials: true,
  headers: { 'Content-Type': 'application/json' },
});

/**
 * Get the shop domain, persisting it in sessionStorage so it survives
 * page navigations (URL ?shop= param is only present on initial redirect).
 */
function getShopDomain(): string | null {
  if (typeof window === 'undefined') return null;

  const params = new URLSearchParams(window.location.search);
  const shopFromUrl = params.get('shop');

  if (shopFromUrl) {
    sessionStorage.setItem('varchatbot_shop', shopFromUrl);
    return shopFromUrl;
  }

  return (
    sessionStorage.getItem('varchatbot_shop') ??
    (process.env.NODE_ENV === 'development' ? 'custom-test-dev.myshopify.com' : null)
  );
}

// Attach shop domain on every request
apiClient.interceptors.request.use((config) => {
  const shop = getShopDomain();
  if (shop) config.headers['x-shopify-shop-domain'] = shop;
  return config;
});

// Handle auth errors
apiClient.interceptors.response.use(
  (res) => res,
  (err) => {
    if (err.response?.status === 401) {
      const shop = getShopDomain();
      if (shop) window.location.href = `/api/auth?shop=${shop}`;
    }
    return Promise.reject(err);
  }
);
