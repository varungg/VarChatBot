import type { FunctionCall } from '@google/generative-ai';
import type { ShopifyApiService, ProductResult } from '../services/shopifyApiService.js';

// Allowlist of function names we accept — prevents injection
const ALLOWED_FUNCTIONS = new Set([
  'search_products',
  'get_product_details',
  'get_collections',
  'get_orders',
  'get_shop_info',
]);

export interface FunctionResponse {
  name: string;
  response: { success: boolean; data?: unknown; error?: string; relevanceNote?: string };
}

/**
 * Naive stemming: strip common English suffixes so "bags" matches "bag", etc.
 */
function simpleStem(word: string): string {
  if (word.length <= 3) return word;
  if (word.endsWith('ies') && word.length > 4) return word.slice(0, -3) + 'y';
  if (word.endsWith('es') && word.length > 4) return word.slice(0, -2);
  if (word.endsWith('s') && !word.endsWith('ss') && word.length > 3) return word.slice(0, -1);
  if (word.endsWith('ing') && word.length > 5) return word.slice(0, -3);
  return word;
}

/**
 * Check if a product title/tags/description contains any of the query terms.
 * Applies naive stemming so "bags" matches "bag", "shoes" matches "shoe", etc.
 */
function productMatchesQuery(product: ProductResult, query: string): boolean {
  const stopWords = new Set([
    'do', 'you', 'have', 'any', 'the', 'a', 'an', 'i', 'me', 'my',
    'can', 'want', 'need', 'like', 'looking', 'for', 'about', 'tell',
    'show', 'give', 'find', 'get', 'some', 'please', 'your', 'what',
    'is', 'are', 'there', 'of', 'in', 'on', 'with', 'collection',
  ]);

  const queryTerms = query.toLowerCase()
    .replace(/[^a-z0-9\s]/g, '')
    .split(/\s+/)
    .filter(w => w.length >= 3 && !stopWords.has(w));

  if (queryTerms.length === 0) return true; // broad query → all relevant

  const haystack = [product.title, product.description, ...product.tags]
    .join(' ').toLowerCase();

  return queryTerms.some(term => {
    if (haystack.includes(term)) return true;
    const stemmed = simpleStem(term);
    if (stemmed !== term && haystack.includes(stemmed)) return true;
    const haystackWords = haystack.split(/\s+/);
    return haystackWords.some(hw => simpleStem(hw) === stemmed);
  });
}

/**
 * Dispatches a single Gemini function call to the appropriate ShopifyApiService method.
 * For search_products: applies a relevance filter so unrelated products are removed.
 */
async function dispatchCall(
  call: FunctionCall,
  shopify: ShopifyApiService,
): Promise<{ data: unknown; relevanceNote?: string }> {
  const args = (call.args as Record<string, unknown>) ?? {};

  switch (call.name) {
    case 'search_products': {
      const query = (args.query as string) ?? '';
      const products = await shopify.searchProducts(query, (args.limit as number) ?? 5);

      // Filter: only keep products that actually match the query
      const relevant = products.filter(p => productMatchesQuery(p, query));

      if (relevant.length > 0) {
        return { data: relevant };
      }
      if (products.length > 0) {
        // Shopify returned results but none match — tell the LLM explicitly
        return {
          data: [],
          relevanceNote: `No products matching "${query}" were found. The store carries: ${products.slice(0, 3).map(p => p.title).join(', ')}. Do NOT rename these as "${query}" — honestly tell the customer this product type is not available.`,
        };
      }
      return { data: [], relevanceNote: `No products found for "${query}".` };
    }

    case 'get_product_details':
      return { data: await shopify.getProduct((args.handle as string) ?? '') };

    case 'get_collections':
      return { data: await shopify.getCollections((args.limit as number) ?? 10) };

    case 'get_orders':
      return { data: await shopify.getOrders(args.status as string | undefined, (args.limit as number) ?? 5) };

    case 'get_shop_info':
      return { data: await shopify.getShopInfo() };

    default:
      throw new Error(`Unknown function: ${call.name}`);
  }
}

/**
 * Execute all function calls returned by Gemini and return structured responses
 * that can be fed back into the next generateContent call.
 */
export async function executeToolCalls(
  calls: FunctionCall[],
  shopify: ShopifyApiService,
): Promise<FunctionResponse[]> {
  const results: FunctionResponse[] = [];

  for (const call of calls) {
    // Security: only dispatch allowed functions
    if (!ALLOWED_FUNCTIONS.has(call.name)) {
      results.push({
        name: call.name,
        response: { success: false, error: `Unknown function: ${call.name}` },
      });
      continue;
    }

    try {
      const { data, relevanceNote } = await dispatchCall(call, shopify);
      const responseData = relevanceNote
        ? { results: data, note: relevanceNote }
        : data;
      results.push({
        name: call.name,
        response: { success: true, data: responseData },
      });
    } catch (err: any) {
      console.error(`[toolExecutor] ${call.name} failed:`, err.message);
      results.push({
        name: call.name,
        response: {
          success: false,
          error: err.message?.includes('SHOPIFY_AUTH_ERROR')
            ? 'Store connection expired. Please reconnect your Shopify store.'
            : 'Failed to fetch data from Shopify. Please try again.',
        },
      });
    }
  }

  return results;
}
