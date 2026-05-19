import { db } from '@chatbot/db';
import { decrypt, withRetry } from '@chatbot/shared';

const SHOPIFY_API_VERSION = '2024-04';

// ── Types ────────────────────────────────────────────────
export interface ShopInfo {
  name: string;
  domain: string;
  email: string;
  currency: string;
  country: string;
  plan: string;
  myshopifyDomain: string;
}

export interface ProductResult {
  id: string;
  title: string;
  handle: string;
  status: string;
  description: string;
  tags: string[];
  url: string | null;
  image: string | null;
  variants: {
    title: string;
    price: string;
    sku: string;
    inventoryQuantity: number;
  }[];
  priceRange: { min: number; max: number };
  totalInventory: number;
}

export interface Collection {
  id: string;
  title: string;
  handle: string;
  description: string;
  productsCount: number;
  image: string | null;
}

export interface OrderResult {
  id: string;
  name: string;
  email: string;
  totalPrice: string;
  currency: string;
  financialStatus: string;
  fulfillmentStatus: string;
  createdAt: string;
  lineItems: { title: string; quantity: number; price: string }[];
}

// ── GraphQL Queries ──────────────────────────────────────

const SEARCH_PRODUCTS_QUERY = `
  query SearchProducts($query: String!, $first: Int!) {
    products(first: $first, query: $query) {
      edges {
        node {
          id title handle status description tags
          onlineStoreUrl
          featuredImage { url }
          variants(first: 10) {
            edges { node { title price sku inventoryQuantity } }
          }
        }
      }
    }
  }
`;

const GET_PRODUCT_QUERY = `
  query GetProduct($handle: String!) {
    productByHandle(handle: $handle) {
      id title handle status description tags
      onlineStoreUrl
      featuredImage { url }
      images(first: 5) { edges { node { url altText } } }
      variants(first: 20) {
        edges { node { title price sku inventoryQuantity } }
      }
    }
  }
`;

const GET_COLLECTIONS_QUERY = `
  query GetCollections($first: Int!) {
    collections(first: $first) {
      edges {
        node {
          id title handle description
          productsCount { count }
          image { url }
        }
      }
    }
  }
`;

const GET_ORDERS_QUERY = `
  query GetOrders($first: Int!, $query: String) {
    orders(first: $first, query: $query, sortKey: CREATED_AT, reverse: true) {
      edges {
        node {
          id name email
          totalPriceSet { shopMoney { amount currencyCode } }
          displayFinancialStatus displayFulfillmentStatus
          createdAt
          lineItems(first: 10) {
            edges { node { title quantity originalUnitPriceSet { shopMoney { amount } } } }
          }
        }
      }
    }
  }
`;

// ── Service ──────────────────────────────────────────────

export class ShopifyApiService {
  private accessToken: string;

  constructor(
    private readonly shopDomain: string,
    encryptedToken: string,
  ) {
    this.accessToken = decrypt(encryptedToken);
  }

  /**
   * Load a ShopifyApiService from a tenant ID. Returns null if no token.
   */
  static async fromTenantId(tenantId: string): Promise<ShopifyApiService | null> {
    const { rows } = await db.query(
      `SELECT shop_domain, access_token FROM tenants WHERE id = $1 AND status = 'active'`,
      [tenantId],
    );
    const row = rows[0] as { shop_domain: string; access_token: string } | undefined;
    if (!row || !row.access_token) return null;
    return new ShopifyApiService(row.shop_domain, row.access_token);
  }

  private async graphql<T>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
    return withRetry(async () => {
      const res = await fetch(
        `https://${this.shopDomain}/admin/api/${SHOPIFY_API_VERSION}/graphql.json`,
        {
          method: 'POST',
          headers: {
            'X-Shopify-Access-Token': this.accessToken,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ query, variables }),
          signal: AbortSignal.timeout(10_000),
        },
      );

      if (res.status === 401 || res.status === 403) {
        throw new Error('SHOPIFY_AUTH_ERROR: Access token is invalid or expired. Please reconnect your Shopify store.');
      }
      if (res.status === 429) {
        throw new Error('SHOPIFY_RATE_LIMIT: Too many requests to Shopify API. Please try again in a moment.');
      }
      if (!res.ok) {
        throw new Error(`Shopify API error: ${res.status} ${await res.text()}`);
      }

      const json = await res.json() as { data?: T; errors?: unknown[] };
      if (json.errors) {
        throw new Error(`Shopify GraphQL error: ${JSON.stringify(json.errors)}`);
      }
      return json.data as T;
    }, 2, 1000);
  }

  private async rest<T>(endpoint: string): Promise<T> {
    return withRetry(async () => {
      const res = await fetch(
        `https://${this.shopDomain}/admin/api/${SHOPIFY_API_VERSION}/${endpoint}`,
        {
          headers: {
            'X-Shopify-Access-Token': this.accessToken,
            'Content-Type': 'application/json',
          },
          signal: AbortSignal.timeout(10_000),
        },
      );

      if (res.status === 401 || res.status === 403) {
        throw new Error('SHOPIFY_AUTH_ERROR: Access token is invalid or expired.');
      }
      if (!res.ok) {
        throw new Error(`Shopify REST error: ${res.status}`);
      }
      return res.json() as Promise<T>;
    }, 2, 1000);
  }

  // ── Public methods ─────────────────────────────────────

  async getShopInfo(): Promise<ShopInfo> {
    const data = await this.rest<{ shop: any }>('shop.json');
    const s = data.shop;
    return {
      name: s.name,
      domain: s.domain,
      email: s.email,
      currency: s.currency,
      country: s.country_name,
      plan: s.plan_display_name,
      myshopifyDomain: s.myshopify_domain,
    };
  }

  async searchProducts(query: string, limit = 5): Promise<ProductResult[]> {
    const data = await this.graphql<{ products: { edges: any[] } }>(
      SEARCH_PRODUCTS_QUERY,
      { query, first: Math.min(limit, 20) },
    );
    return data.products.edges.map(({ node }: any) => this.mapProduct(node));
  }

  async getProduct(handle: string): Promise<ProductResult | null> {
    const data = await this.graphql<{ productByHandle: any }>(
      GET_PRODUCT_QUERY,
      { handle },
    );
    if (!data.productByHandle) return null;
    return this.mapProduct(data.productByHandle);
  }

  async getCollections(limit = 10): Promise<Collection[]> {
    const data = await this.graphql<{ collections: { edges: any[] } }>(
      GET_COLLECTIONS_QUERY,
      { first: Math.min(limit, 50) },
    );
    return data.collections.edges.map(({ node }: any) => ({
      id: node.id,
      title: node.title,
      handle: node.handle,
      description: node.description ?? '',
      productsCount: node.productsCount?.count ?? node.productsCount ?? 0,
      image: node.image?.url ?? null,
    }));
  }

  async getOrders(status?: string, limit = 5): Promise<OrderResult[]> {
    const queryFilter = status ? `financial_status:${status}` : undefined;
    const data = await this.graphql<{ orders: { edges: any[] } }>(
      GET_ORDERS_QUERY,
      { first: Math.min(limit, 20), query: queryFilter },
    );
    return data.orders.edges.map(({ node }: any) => ({
      id: node.id,
      name: node.name,
      email: node.email ?? '',
      totalPrice: node.totalPriceSet?.shopMoney?.amount ?? '0',
      currency: node.totalPriceSet?.shopMoney?.currencyCode ?? 'USD',
      financialStatus: node.displayFinancialStatus ?? 'unknown',
      fulfillmentStatus: node.displayFulfillmentStatus ?? 'unfulfilled',
      createdAt: node.createdAt,
      lineItems: (node.lineItems?.edges ?? []).map(({ node: li }: any) => ({
        title: li.title,
        quantity: li.quantity,
        price: li.originalUnitPriceSet?.shopMoney?.amount ?? '0',
      })),
    }));
  }

  async testConnection(): Promise<{ connected: boolean; shopName: string; domain: string }> {
    try {
      const info = await this.getShopInfo();
      return { connected: true, shopName: info.name, domain: info.myshopifyDomain };
    } catch {
      return { connected: false, shopName: '', domain: '' };
    }
  }

  // ── Helpers ────────────────────────────────────────────

  private mapProduct(node: any): ProductResult {
    const variants = (node.variants?.edges ?? []).map(({ node: v }: any) => ({
      title: v.title,
      price: v.price,
      sku: v.sku || '',
      inventoryQuantity: v.inventoryQuantity ?? 0,
    }));

    const prices = variants.map((v: any) => parseFloat(v.price)).filter((p: number) => !isNaN(p));

    return {
      id: node.id,
      title: node.title,
      handle: node.handle,
      status: node.status,
      description: (node.description ?? '').slice(0, 500),
      tags: node.tags ?? [],
      url: node.onlineStoreUrl ?? null,
      image: node.featuredImage?.url ?? null,
      variants,
      priceRange: {
        min: prices.length ? Math.min(...prices) : 0,
        max: prices.length ? Math.max(...prices) : 0,
      },
      totalInventory: variants.reduce((sum: number, v: any) => sum + v.inventoryQuantity, 0),
    };
  }
}
