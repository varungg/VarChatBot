/** @type {import('next').NextConfig} */
const nextConfig = {
  // Standalone output enables minimal Docker image (no node_modules copy)
  output: 'standalone',
  experimental: {
    serverActions: { allowedOrigins: ['localhost:3000'] },
  },
  // Shopify OAuth redirects require these headers
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'X-Frame-Options', value: 'ALLOWALL' }, // Shopify embeds in iframe
          { key: 'Content-Security-Policy', value: "frame-ancestors 'self' https://*.myshopify.com https://admin.shopify.com" },
        ],
      },
    ];
  },
  transpilePackages: ['@chatbot/shared'],
};

module.exports = nextConfig;
