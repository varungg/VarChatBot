import {
  SchemaType,
  FunctionCallingMode,
  type FunctionDeclaration,
  type FunctionDeclarationsTool,
} from '@google/generative-ai';

/**
 * Shopify tool declarations for Gemini function calling.
 * These tell the LLM which live Shopify APIs it can invoke.
 */
export const SHOPIFY_FUNCTION_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: 'search_products',
    description:
      'Search for products in the Shopify store by name, keyword, category, or attribute. Use when the user asks about products, availability, pricing, or wants product recommendations.',
    parameters: {
      type: SchemaType.OBJECT,
      properties: {
        query: {
          type: SchemaType.STRING,
          description: 'Search query — product name, keyword, or category (e.g. "blue t-shirt", "shoes under $50")',
        },
        limit: {
          type: SchemaType.INTEGER,
          description: 'Maximum number of results to return (default 5, max 20)',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'get_product_details',
    description:
      'Get detailed information about a specific product by its handle/slug. Use when the user asks about a specific product they already mentioned or wants more details.',
    parameters: {
      type: SchemaType.OBJECT,
      properties: {
        handle: {
          type: SchemaType.STRING,
          description: 'Product handle/slug (e.g. "classic-blue-tshirt")',
        },
      },
      required: ['handle'],
    },
  },
  {
    name: 'get_collections',
    description:
      'List product collections/categories in the store. Use when the user asks what categories or collections are available, or wants to browse by category.',
    parameters: {
      type: SchemaType.OBJECT,
      properties: {
        limit: {
          type: SchemaType.INTEGER,
          description: 'Maximum number of collections to return (default 10)',
        },
      },
    },
  },
  {
    name: 'get_orders',
    description:
      'Look up recent orders from the store. Use when the user asks about order status, recent orders, or order history.',
    parameters: {
      type: SchemaType.OBJECT,
      properties: {
        status: {
          type: SchemaType.STRING,
          description: 'Filter by financial status: "paid", "pending", "refunded", or leave empty for all',
        },
        limit: {
          type: SchemaType.INTEGER,
          description: 'Maximum number of orders to return (default 5)',
        },
      },
    },
  },
  {
    name: 'get_shop_info',
    description:
      'Get general store information like store name, currency, country, contact email. Use when the user asks about the store itself.',
    parameters: {
      type: SchemaType.OBJECT,
      properties: {},
    },
  },
];

/**
 * Builds the tools config for Gemini's generateContent call.
 */
export function buildShopifyTools(): FunctionDeclarationsTool[] {
  return [{ functionDeclarations: SHOPIFY_FUNCTION_DECLARATIONS }];
}

/**
 * Tool config that lets Gemini decide when to call functions.
 */
export const SHOPIFY_TOOL_CONFIG = {
  functionCallingConfig: { mode: FunctionCallingMode.AUTO },
};
