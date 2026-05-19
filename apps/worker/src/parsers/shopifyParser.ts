import type { EnrichedChunk } from '@chatbot/shared';
import { decrypt } from '@chatbot/shared';

interface ShopifyProduct {
  id: string;
  title: string;
  description: string;
  handle: string;
  status: string;
  variants: { node: { title: string; price: string; sku: string; inventoryQuantity: number } }[];
  tags: string[];
}

const PRODUCTS_QUERY = `
  query GetProducts($cursor: String) {
    products(first: 50, after: $cursor) {
      pageInfo { hasNextPage endCursor }
      edges {
        node {
          id title handle status description tags
          onlineStoreUrl
          featuredImage { url altText }
          images(first: 3) {
            edges { node { url altText } }
          }
          variants(first: 10) {
            edges {
              node { title price sku inventoryQuantity }
            }
          }
        }
      }
    }
  }
`;

/**
 * Fetches all Shopify products via GraphQL Admin API.
 * Returns enriched chunks with:
 * 1. Natural language text for semantic search
 * 2. Structured data: product attributes for quick filtering
 *
 * Supports: "show me blue size M in stock"
 */
export async function syncShopifyProducts(
  shopDomain: string,
  encryptedAccessToken: string
): Promise<EnrichedChunk[]> {
  const accessToken = decrypt(encryptedAccessToken);
  const chunks: EnrichedChunk[] = [];
  let cursor: string | null = null;
  let hasNextPage = true;

  while (hasNextPage) {
    const response = await fetch(
      `https://${shopDomain}/admin/api/2024-04/graphql.json`,
      {
        method: 'POST',
        headers: {
          'X-Shopify-Access-Token': accessToken,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          query: PRODUCTS_QUERY,
          variables: { cursor },
        }),
      }
    );

    if (!response.ok) {
      throw new Error(`Shopify API error: ${response.status} ${await response.text()}`);
    }

    const { data } = await response.json() as { data: { products: any } };
    const { products } = data;

    for (const { node: product } of products.edges) {
      const variantLines = product.variants.edges
        .map(({ node: v }: any) => {
          const stock = v.inventoryQuantity > 0
            ? `In stock (${v.inventoryQuantity} available)`
            : 'Out of stock';
          return `  - ${v.title}: $${v.price} | SKU: ${v.sku || 'N/A'} | ${stock}`;
        })
        .join('\n');

      // Compose a natural-language chunk
      const text = [
        `Product: ${product.title}`,
        `Handle: ${product.handle}`,
        `Status: ${product.status}`,
        product.description ? `Description: ${product.description.slice(0, 500)}` : null,
        product.tags.length > 0 ? `Tags: ${product.tags.join(', ')}` : null,
        `Variants:\n${variantLines}`,
      ]
        .filter(Boolean)
        .join('\n');

      // Extract structured attributes from variants
      const variants = product.variants.edges.map(({ node: v }: any) => ({
        title: v.title,
        price: parseFloat(v.price),
        sku: v.sku || null,
        inventory_quantity: v.inventoryQuantity,
      }));

      // Extract images
      const featuredImage = product.featuredImage?.url ?? null;
      const images = (product.images?.edges ?? []).map(({ node: img }: any) => img.url).filter(Boolean);
      const productUrl = product.onlineStoreUrl ?? null;

      // Build structured attributes
      const attributes: Record<string, unknown> = {
        title: product.title,
        handle: product.handle,
        status: product.status,
        tags: product.tags,
        variants,
        price_range: {
          min: Math.min(...variants.map((v: any) => v.price)),
          max: Math.max(...variants.map((v: any) => v.price)),
        },
        total_inventory: variants.reduce((sum: number, v: any) => sum + v.inventory_quantity, 0),
        image: featuredImage,
        images,
        url: productUrl,
      };

      chunks.push({
        text,
        metadata: {
          productId: product.id,
          handle: product.handle,
          status: product.status,
        },
        structuredData: {
          entityType: 'product',
          entityId: product.handle || product.id,
          attributes,
        },
      });
    }

    hasNextPage = products.pageInfo.hasNextPage;
    cursor = products.pageInfo.endCursor;
  }

  return chunks;
}
