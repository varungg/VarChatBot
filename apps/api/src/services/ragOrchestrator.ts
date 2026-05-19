import { GoogleGenerativeAI, type Content } from '@google/generative-ai';
import { Ollama } from 'ollama';
import { db } from '@chatbot/db';
import type {
  TenantContext,
  ChatMessage,
  ChatResponse,
} from '@chatbot/shared';
import { VectorSearchService } from './vectorSearchService.js';
import { ShopifyApiService } from './shopifyApiService.js';
import { buildSystemPrompt } from '../lib/promptBuilder.js';
import { buildShopifyTools, SHOPIFY_TOOL_CONFIG } from '../lib/shopifyTools.js';
import { executeToolCalls } from '../lib/toolExecutor.js';
import { sendEscalationEmail } from '../lib/emailService.js';
import type { ProductResult } from './shopifyApiService.js';

// ── Helpers ──────────────────────────────────────────────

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
 * Check if a product is relevant to the user's query.
 * Uses simple word overlap between query terms and product title/tags/description.
 * Applies naive stemming so "bags" matches "bag", "shoes" matches "shoe", etc.
 */
function isProductRelevant(product: ProductResult, queryTerms: string[]): boolean {
  const haystack = [
    product.title,
    product.description,
    ...product.tags,
  ].join(' ').toLowerCase();

  // Check if any meaningful query term appears in the product data
  return queryTerms.some(term => {
    if (term.length < 3) return false; // skip tiny words
    // Try exact match first, then stemmed match
    if (haystack.includes(term)) return true;
    const stemmed = simpleStem(term);
    if (stemmed !== term && haystack.includes(stemmed)) return true;
    // Also try stemming haystack words to match query
    // e.g., query "bag" should match "bags" in title
    const haystackWords = haystack.split(/\s+/);
    return haystackWords.some(hw => simpleStem(hw) === stemmed);
  });
}

/**
 * Filter products to only include those relevant to the user's query.
 * If the query is very broad ("what do you sell", "show me everything"),
 * returns all products.
 */
function filterRelevantProducts(
  products: ProductResult[],
  userMessage: string,
): { relevant: ProductResult[]; isExactMatch: boolean } {
  const msg = userMessage.toLowerCase();

  // Broad queries should return everything
  const broadPatterns = [
    'what do you', 'show me everything', 'all products', 'what products',
    'everything you', 'your catalog', 'what can i buy', 'show me all',
    'what do you sell', 'what do you have', 'browse', 'catalog',
  ];
  if (broadPatterns.some(p => msg.includes(p))) {
    return { relevant: products, isExactMatch: true };
  }

  // Extract meaningful terms from the query (skip common filler words)
  const stopWords = new Set([
    'do', 'you', 'have', 'any', 'the', 'a', 'an', 'i', 'me', 'my',
    'can', 'want', 'need', 'like', 'looking', 'for', 'about', 'tell',
    'show', 'give', 'find', 'get', 'some', 'please', 'your', 'what',
    'is', 'are', 'there', 'of', 'in', 'on', 'with', 'this', 'that',
    'how', 'much', 'many', 'where', 'which', 'collection', 'collections',
  ]);

  const queryTerms = msg
    .replace(/[^a-z0-9\s]/g, '')
    .split(/\s+/)
    .filter(w => w.length >= 3 && !stopWords.has(w));

  if (queryTerms.length === 0) {
    return { relevant: products, isExactMatch: true };
  }

  const relevant = products.filter(p => isProductRelevant(p, queryTerms));
  return { relevant, isExactMatch: relevant.length > 0 };
}

// ── LLM Providers ────────────────────────────────────────
const GOOGLE_AI_KEY = process.env.GOOGLE_AI_API_KEY ?? '';
const genAI = GOOGLE_AI_KEY ? new GoogleGenerativeAI(GOOGLE_AI_KEY) : null;
const GEMINI_MODEL = process.env.GEMINI_CHAT_MODEL ?? 'gemini-2.5-flash';

const ollama = new Ollama({ host: process.env.OLLAMA_URL ?? 'http://127.0.0.1:11434' });
const OLLAMA_MODEL = process.env.OLLAMA_CHAT_MODEL ?? 'gemma3:4b';

// Model label for DB logging — whichever was actually used
const MODEL_LABEL = genAI ? GEMINI_MODEL : OLLAMA_MODEL;

const MAX_TOKENS = 1024;
const MAX_HISTORY_TURNS = 10;

// ── Intent Classification ────────────────────────────────
// Classifies user message into intent categories to route correctly.
// Key distinction: "do you have bags?" = product query vs
// "do you sell to dubai?" = policy/info question.

type MessageIntent = 'greeting' | 'product_search' | 'broad_browse' | 'policy_info' | 'order_status' | 'general';

function classifyIntent(message: string): MessageIntent {
  const msg = message.toLowerCase().trim();

  // Greetings
  if (/^(hi|hello|hey|thanks|thank you|bye|goodbye|ok|okay|good morning|good evening|how are you|what's up)\b/.test(msg)) {
    return 'greeting';
  }

  // Order status (has order number, tracking, or mentions "my order")
  if (/\border\s*(#|number|num|no\.?)?\s*\d+/.test(msg)
    || /\btrack(ing)?\b/.test(msg)
    || /\b(my order|order status|check.{0,10}order|where.{0,10}order)\b/.test(msg)) {
    return 'order_status';
  }

  // Policy/info questions — shipping, returns, payment, location, hours, contact, etc.
  // These ask about HOW the store operates, not WHAT it sells.
  const policyPatterns = [
    /\b(ship|shipping|deliver|delivery)\b.*\b(to|in|from|cost|fee|time|how long|international|worldwide)\b/,
    /\b(sell|deliver|available)\b.*\b(to|in)\s+(a\s+)?(specific\s+)?\w{3,}\b/,  // "sell to dubai", "deliver to canada"
    /\b(do you|can you|will you)\b.*\b(ship|deliver|send)\b/,
    /\b(return|refund|exchange|warranty|guarantee)\b/,
    /\b(payment|pay|accept|credit card|paypal|cash on delivery|cod)\b/,
    /\b(contact|email|phone|call|reach|support|help desk)\b/,
    /\b(hours|open|close|location|address|store location|visit)\b/,
    /\b(policy|policies|terms|conditions|faq)\b/,
    /\b(free shipping|shipping cost|delivery charge|delivery fee)\b/,
    /\b(how long|when will|estimated|eta)\b.*\b(deliver|ship|arrive|get here|receive)\b/,
    /\b(international|domestic|worldwide|global|overseas)\b/,
    /\b(discount|coupon|promo|sale|offer)\b.*\b(code|available|running|any)\b/,
    /\b(cancel|cancellation)\b/,
    /\b(size guide|sizing|measure|fit)\b/,
    /\b(gift card|gift wrap|wrapping)\b/,
  ];
  if (policyPatterns.some(p => p.test(msg))) return 'policy_info';

  // Broad browsing — "what do you sell", "show me everything", "what categories"
  const broadPatterns = [
    'what do you have', 'what do you sell', 'what do you offer', 'what do you carry',
    'what products', 'what items', 'show me everything', 'show me all',
    'all products', 'all items', 'your catalog', 'your products', 'your items',
    'everything you', 'what can i buy', 'what can i get', 'what is available',
    'what\'s available', 'browse', 'catalog', 'full menu', 'what are you selling',
    'what kind of', 'what type of', 'what sorts of', 'what categories',
  ];
  if (broadPatterns.some(p => msg.includes(p))) return 'broad_browse';

  // Category/collection questions — flexible regex to catch varied phrasing
  // "what different categories you have", "show me your collections", "list categories", etc.
  if (/\b(categor(y|ies)?|collections?|departments?|sections?)\b/i.test(msg)) return 'broad_browse';

  // Product search — asking about specific items
  const productPatterns = [
    /\b(tell me|more) about\s+(?!my order|our policies|the store|your store)\w/,
    /\b(show|find|looking for|search for|recommend|suggest)\b.*\b\w{3,}/,
    /\b(buy|purchase|price|cost|how much)\b/,
    /\b(do you have|have any|got any|carry any|sell any|offer any)\b.*\b\w{3,}/,
    /\b(in stock|available)\b/,
    /\b(product|item)\b/,
    /\b(best\s*sell|top\s*sell|most popular|best rated|highest rated|trending|popular|best|top\s*product|new arrival)/,
    /\b(cheap|expensive|affordable|premium|budget)\b.*\b\w{3,}/,
  ];
  if (productPatterns.some(p => p.test(msg))) return 'product_search';

  return 'general';
}

// Keep backward compat for existing code paths
function isProductQuery(message: string): boolean {
  return classifyIntent(message) === 'product_search';
}


/**
 * Build a safe, grounded response when the LLM should not be called.
 * Only used for PRODUCT queries where we have zero matching products.
 * Policy/info questions are routed to the LLM instead.
 */
function buildGroundedFallback(
  userMessage: string,
  settings: Partial<import('@chatbot/shared').TenantSettings>,
  availableProducts?: string[],
): string {
  const categories = settings.productCategories;

  // Extract what product the user is looking for
  const subject = userMessage.toLowerCase()
    .replace(/^(tell me|more)\s+(about|on)\s+/i, '')
    .replace(/^(do you|can i|i want|show me|find me)\s+/i, '')
    .replace(/^(have|sell|carry|offer|got|get)\s+(any\s+)?/i, '')
    .replace(/\?+$/, '')
    .trim();

  // Use custom fallback if set, otherwise build a natural response
  let response = settings.fallbackResponse
    || `I'm sorry, we don't currently have ${subject || 'that'} in our store.`;

  if (categories?.length) {
    response += ` We specialize in ${categories.join(', ')}. Would you like to see what we have?`;
  } else if (availableProducts?.length) {
    response += ` Here's what we carry: ${availableProducts.slice(0, 4).join(', ')}. Want to know more about any of these?`;
  } else {
    response += ` Feel free to ask about what we do have available!`;
  }

  return response;
}

/**
 * Semantic keyword expansion map.
 * Maps common words/concepts to related terms so "dubai" can match "international".
 * This bridges the gap between how customers ask and how FAQs are titled.
 */
const KEYWORD_EXPANSIONS: Record<string, string[]> = {
  // Shipping/location related
  international: ['overseas', 'abroad', 'worldwide', 'global', 'foreign', 'outside', 'other country', 'other countries'],
  shipping: ['ship', 'deliver', 'delivery', 'send', 'post', 'mail', 'freight', 'dispatch'],
  return: ['refund', 'exchange', 'send back', 'money back', 'return policy'],
  payment: ['pay', 'credit card', 'debit', 'paypal', 'stripe', 'checkout', 'billing'],
  policy: ['rule', 'term', 'condition', 'guideline'],
  warranty: ['guarantee', 'protection', 'coverage'],
  discount: ['coupon', 'promo', 'promotion', 'sale', 'deal', 'code', 'offer'],
  size: ['sizing', 'fit', 'measure', 'dimension'],
  cancel: ['cancellation', 'cancelled', 'void'],
};

// Known geographic terms that imply "international"
const GEOGRAPHIC_MARKERS = new Set([
  'dubai', 'uae', 'uk', 'canada', 'australia', 'india', 'europe', 'asia',
  'africa', 'japan', 'china', 'germany', 'france', 'brazil', 'mexico',
  'singapore', 'hong kong', 'saudi', 'qatar', 'kuwait', 'oman', 'bahrain',
  'pakistan', 'bangladesh', 'sri lanka', 'nepal', 'egypt', 'turkey',
  'italy', 'spain', 'netherlands', 'sweden', 'norway', 'denmark',
  'new zealand', 'south korea', 'thailand', 'malaysia', 'indonesia',
  'philippines', 'vietnam', 'russia', 'poland', 'ireland', 'scotland',
  'international', 'internationally', 'overseas', 'abroad', 'worldwide',
]);

/**
 * Match user message against stored FAQ entries.
 * Uses keyword overlap with stemming AND semantic expansion so that
 * "do you sell to dubai" can match an FAQ titled "International Policy".
 */
function matchFaq(
  message: string,
  faqs?: import('@chatbot/shared').FaqEntry[],
): string | null {
  if (!faqs?.length) return null;

  const msg = message.toLowerCase();
  const msgWords = msg
    .replace(/[^a-z0-9\s]/g, '')
    .split(/\s+/)
    .filter(w => w.length >= 2);

  if (msgWords.length === 0) return null;

  const stopWords = new Set([
    'what', 'whats', 'is', 'are', 'the', 'your', 'you', 'do', 'does',
    'how', 'can', 'tell', 'me', 'about', 'please', 'hi', 'hello',
    'where', 'when', 'will', 'would', 'could', 'should', 'to', 'in',
    'for', 'of', 'and', 'or', 'but', 'not', 'with', 'from', 'at',
    'any', 'have', 'has', 'had', 'been', 'there', 'also',
  ]);
  const meaningfulMsg = msgWords.filter(w => !stopWords.has(w)).map(w => simpleStem(w));
  if (meaningfulMsg.length === 0) return null;

  // Expand user message with semantic keywords
  const expandedMsg = new Set(meaningfulMsg);

  // If message contains geographic terms, add "international" and "shipping"
  const hasGeo = msgWords.some(w => GEOGRAPHIC_MARKERS.has(w));
  if (hasGeo) {
    expandedMsg.add('international');
    expandedMsg.add('ship');
    expandedMsg.add('deliver');
  }

  // If message contains "sell to [place]" pattern, add shipping/international
  if (/\b(sell|deliver|send|ship)\s+(to|in)\b/.test(msg)) {
    expandedMsg.add('international');
    expandedMsg.add('ship');
  }

  // If the message is a policy/info question, add "policy" to help match FAQ titles
  const msgIntent = classifyIntent(message);
  if (msgIntent === 'policy_info') {
    expandedMsg.add('policy');
    expandedMsg.add('polici');
  }

  // Add keyword expansions for each message word
  for (const word of meaningfulMsg) {
    for (const [key, synonyms] of Object.entries(KEYWORD_EXPANSIONS)) {
      if (word === simpleStem(key) || synonyms.some(s => simpleStem(s) === word)) {
        expandedMsg.add(simpleStem(key));
        for (const s of synonyms) expandedMsg.add(simpleStem(s));
      }
    }
  }

  let bestMatch: { answer: string; score: number } | null = null;

  for (const faq of faqs) {
    // Match primarily on FAQ QUESTION keywords (not answer — answer is what we return)
    const qWords = faq.question.toLowerCase()
      .replace(/[^a-z0-9\s]/g, '')
      .split(/\s+/)
      .filter(w => w.length >= 2)
      .filter(w => !stopWords.has(w))
      .map(w => simpleStem(w));
    const uniqueQ = [...new Set(qWords)];
    if (uniqueQ.length === 0) continue;

    // Count how many FAQ question keywords appear in the expanded user message
    const matchCount = uniqueQ.filter(qw =>
      [...expandedMsg].some(mw => mw === qw || mw.includes(qw) || qw.includes(mw))
    ).length;

    const score = matchCount / uniqueQ.length;

    // Short FAQ questions (1-2 keywords) need ALL keywords to match
    // to avoid false positives like "return policy" matching "international policy"
    const threshold = uniqueQ.length <= 2 ? 1.0 : 0.5;
    if (score >= threshold && (!bestMatch || score > bestMatch.score)) {
      bestMatch = { answer: faq.answer, score };
    }
  }

  return bestMatch ? bestMatch.answer : null;
}

export interface ProductCard {
  name: string;
  price: string;
  image: string | null;
  url: string | null;
  handle: string;
  inStock: boolean;
}

export interface ChatInput {
  sessionId: string;
  userMessage: string;
  conversationHistory?: ChatMessage[];
}

export class RagOrchestrator {
  private readonly vectorSearch: VectorSearchService;

  constructor(private readonly tenant: TenantContext) {
    this.vectorSearch = new VectorSearchService(tenant.id);
  }

  /**
   * Check if this tenant has a live Shopify connection.
   */
  private async getShopifyService(): Promise<ShopifyApiService | null> {
    try {
      return await ShopifyApiService.fromTenantId(this.tenant.id);
    } catch {
      return null;
    }
  }

  /**
   * Extract the meaningful search subject from a user message.
   * Strips filler words to get what they're actually looking for.
   */
  private extractSearchSubject(message: string): string {
    const msg = message.toLowerCase().trim();
    // Iteratively strip common question prefixes and filler words
    let stripped = msg;
    const prefixes = [
      /^(tell me|more|what)\s+(about|on)\s+/i,
      /^(do you|can i|i want to|i need|i'd like|i would like)\s+/i,
      /^(i'm looking for|show me|give me|find me|have you got|where can i find|looking for|search for)\s+/i,
      /^(have|sell|carry|offer|stock|got|buy|purchase|get|see)\s+/i,
      /^(any|some|a few|the)\s+/i,
      /^(your)\s+/i,
    ];
    for (const re of prefixes) {
      stripped = stripped.replace(re, '');
    }
    stripped = stripped.replace(/\?+$/, '').trim();
    const result = stripped || msg;
    // Apply stemming to each word so "snowboards" → "snowboard" for better Shopify search
    return result.split(/\s+/).map(w => simpleStem(w)).join(' ');
  }

  /**
   * For Ollama (no function calling): detect user intent and pre-fetch
   * relevant Shopify data to inject as context in the prompt.
   * Uses conversation history for context-aware intent detection.
   */
  private async prefetchShopifyContext(
    userMessage: string,
    shopify: ShopifyApiService,
    conversationHistory: ChatMessage[] = [],
  ): Promise<string> {
    const msg = userMessage.toLowerCase();
    let intent = classifyIntent(userMessage);
    let intentFromHistory = false;

    // If the current message is too short/vague (greeting, general), check recent
    // history to carry forward product-related context. This handles follow-ups
    // like "yes", "tell me more", "which one is best", etc.
    if ((intent === 'greeting' || intent === 'general') && conversationHistory.length > 0) {
      const recentMsgs = conversationHistory.slice(-6);
      for (let i = recentMsgs.length - 1; i >= 0; i--) {
        const prevIntent = classifyIntent(recentMsgs[i].content);
        if (prevIntent === 'product_search' || prevIntent === 'broad_browse') {
          intent = prevIntent;
          intentFromHistory = true;
          break;
        }
      }
    }
    const parts: string[] = [];

    parts.push(`CUSTOMER ASKED: "${userMessage}"`);
    parts.push('');

    try {
      const fetches: Promise<void>[] = [];

      // Product search or broad browse — fetch products
      const isBroadQuery = intent === 'broad_browse' || intentFromHistory
        || /\b(best|top|popular|trending|recommend|suggest|new arrival|all|everything)\b/i.test(msg);

      if (intent === 'product_search' || intent === 'broad_browse') {
        const searchSubject = (intent === 'broad_browse' || isBroadQuery)
          ? ''
          : this.extractSearchSubject(userMessage);
        fetches.push(
          shopify.searchProducts(searchSubject, 10).then(products => {
            // For broad queries ("best sellers", "recommend"), show ALL products
            if (isBroadQuery && products.length > 0) {
              parts.push('PRODUCTS IN STORE:');
              for (const p of products) {
                const stock = p.totalInventory > 0 ? `In stock (${p.totalInventory})` : 'Out of stock';
                const priceStr = p.priceRange.min !== p.priceRange.max
                  ? `$${p.priceRange.min} - $${p.priceRange.max}`
                  : `$${p.priceRange.min}`;
                parts.push(`- ${p.title}: ${priceStr} | ${stock}` + (p.description ? ` | ${p.description}` : ''));
              }
              parts.push('');
              return;
            }

            const { relevant, isExactMatch } = filterRelevantProducts(products, userMessage);

            if (relevant.length > 0) {
              parts.push('PRODUCTS MATCHING THE QUERY:');
              for (const p of relevant) {
                const stock = p.totalInventory > 0 ? `In stock (${p.totalInventory})` : 'Out of stock';
                const priceStr = p.priceRange.min !== p.priceRange.max
                  ? `$${p.priceRange.min} - $${p.priceRange.max}`
                  : `$${p.priceRange.min}`;
                parts.push(`- ${p.title}: ${priceStr} | ${stock}` + (p.description ? ` | ${p.description}` : ''));
              }
              parts.push('');
            } else if (products.length > 0 && !isExactMatch) {
              parts.push(`NO MATCHING PRODUCTS for "${searchSubject}". Our store sells: ${products.slice(0, 3).map(p => p.title).join(', ')}, etc.`);
              parts.push('');
            } else {
              parts.push(`NO PRODUCTS FOUND for "${searchSubject}".`);
              parts.push('');
            }
          }).catch(err => {
            console.warn('[RagOrchestrator] Shopify product fetch error:', err.message);
          })
        );
      }

      // Broad browse — also fetch collections
      if (intent === 'broad_browse' || /\bcollection|categor|browse|department\b/.test(msg)) {
        fetches.push(
          shopify.getCollections(15).then(collections => {
            if (collections.length > 0) {
              parts.push('COLLECTIONS:');
              for (const c of collections) {
                parts.push(`- ${c.title} (${c.productsCount} products)${c.description ? ': ' + c.description : ''}`);
              }
              parts.push('');
            }
          }).catch(err => {
            console.warn('[RagOrchestrator] Shopify collection fetch error:', err.message);
          })
        );
      }

      // Order status
      if (intent === 'order_status') {
        fetches.push(
          shopify.getOrders(undefined, 5).then(orders => {
            if (orders.length > 0) {
              parts.push('RECENT ORDERS:');
              for (const o of orders) {
                const items = o.lineItems.map(li => `${li.title} x${li.quantity}`).join(', ');
                parts.push(`- ${o.name}: ${o.financialStatus} | $${o.totalPrice} | ${items}`);
              }
              parts.push('');
            }
          }).catch(err => {
            console.warn('[RagOrchestrator] Shopify order fetch error:', err.message);
          })
        );
      }

      // Store info — only when user explicitly asks about the store
      const wantsStoreInfo = /\b(about|contact|email|phone|who are you|store info|your store)\b/i.test(msg);
      if (wantsStoreInfo) {
        fetches.push(
          shopify.getShopInfo().then(info => {
            parts.push(
              `STORE INFO: Name: ${info.name} | Email: ${info.email} | Currency: ${info.currency} | Country: ${info.country}`
            );
          }).catch(err => {
            console.warn('[RagOrchestrator] Shopify store info fetch error:', err.message);
          })
        );
      }

      await Promise.all(fetches);
    } catch (err) {
      console.error('[RagOrchestrator] Shopify prefetch error:', err);
    }

    return parts.join('\n');
  }

  async chat(input: ChatInput): Promise<ChatResponse> {
    const startTime = Date.now();
    const { sessionId, userMessage, conversationHistory = [] } = input;

    // ── 1. Hybrid retrieval (structured_data + embeddings) ──
    let chunks: Awaited<ReturnType<VectorSearchService['hybridSearch']>> = [];
    try {
      chunks = await this.vectorSearch.hybridSearch(userMessage, {
        limit: 6,
        threshold: 0.3,
      });
    } catch (err) {
      console.error('[RagOrchestrator] Search error:', err);
    }

    // ── 1b. FAQ shortcut — match stored FAQs before calling LLM ──
    const faqMatch = matchFaq(userMessage, this.tenant.settings?.faqs);
    if (faqMatch) {
      const responseTimeMs = Date.now() - startTime;
      this.persistMessages({
        sessionId,
        userMessage,
        assistantMessage: faqMatch,
        sourceChunkIds: [],
        tokensUsed: 0,
        responseTimeMs,
        modelUsed: 'faq-match',
      }).catch((err) => console.error('[RagOrchestrator] Persist error:', err));

      return {
        response: faqMatch,
        sources: [],
        grounded: true,
        tokensUsed: 0,
        responseTimeMs,
      };
    }

    // ── 1b2. Category shortcut — answer "what categories" from real data ──
    // Small models hallucinate categories. Build the answer from Shopify data directly.
    if (/\b(categor(y|ies)?|collections?|departments?|sections?)\b/i.test(userMessage)) {
      const shopify = await this.getShopifyService();
      if (shopify) {
        try {
          const [collections, products] = await Promise.all([
            shopify.getCollections(15).catch(() => [] as import('./shopifyApiService.js').Collection[]),
            shopify.searchProducts('', 20).catch(() => [] as ProductResult[]),
          ]);

          let response = '';
          if (collections.length > 0) {
            const collList = collections.map(c => `- **${c.title}** (${c.productsCount} products)`).join('\n');
            response = `Here are our collections:\n\n${collList}`;
          } else if (products.length > 0) {
            // Derive categories from product tags or types
            const tags = new Set<string>();
            for (const p of products) {
              for (const tag of p.tags) tags.add(tag);
            }
            if (tags.size > 0) {
              response = `We carry products in these categories: ${[...tags].slice(0, 10).join(', ')}.`;
            } else {
              response = `We primarily sell: ${products.slice(0, 5).map(p => `**${p.title}**`).join(', ')}, and more.`;
            }
          }

          if (response) {
            const cats = this.tenant.settings?.productCategories;
            if (cats?.length) {
              response += `\n\nOur main categories: ${cats.join(', ')}.`;
            }
            response += '\n\nWould you like to know more about any of these?';
            const responseTimeMs = Date.now() - startTime;

            this.persistMessages({
              sessionId, userMessage, assistantMessage: response,
              sourceChunkIds: [], tokensUsed: 0, responseTimeMs, modelUsed: 'category-shortcut',
            }).catch((err) => console.error('[RagOrchestrator] Persist error:', err));

            return { response, sources: [], grounded: true, tokensUsed: 0, responseTimeMs };
          }
        } catch (err) {
          console.warn('[RagOrchestrator] Category shortcut failed, falling through to LLM:', err);
        }
      }
    }

    // ── 1c. Check for live Shopify connection ───────────────
    const shopifyService = await this.getShopifyService();
    const hasLiveShopify = !!shopifyService;

    // ── 1d. GROUNDING GATE — prevent hallucination ──────────
    // If user asks about products but we have ZERO relevant data,
    // return a safe response without calling the LLM at all.
    // Skip the gate for broad queries ("best sellers", "popular") — let the LLM
    // answer with all available products instead of filtering for exact matches.
    const isBroadProductQuery = /\b(best|top|popular|trending|recommend|suggest|new arrival|all|everything)\b/i.test(userMessage);
    // Also skip grounding gate if the conversation has product context (follow-ups like "yes", "tell me more")
    const historyHasProducts = conversationHistory.slice(-4).some(m =>
      classifyIntent(m.content) === 'product_search' || classifyIntent(m.content) === 'broad_browse'
    );
    if (chunks.length === 0 && isProductQuery(userMessage) && !isBroadProductQuery && !historyHasProducts) {
      // Try Shopify relevance check first
      let shopifyHasRelevant = false;
      let availableProductNames: string[] = [];

      if (shopifyService) {
        try {
          const searchSubject = this.extractSearchSubject(userMessage);
          const products = await shopifyService.searchProducts(searchSubject, 5);
          const { relevant } = filterRelevantProducts(products, userMessage);
          shopifyHasRelevant = relevant.length > 0;
          if (!shopifyHasRelevant) {
            availableProductNames = products.slice(0, 5).map(p => p.title);
          }
        } catch (err: any) {
          console.warn('[RagOrchestrator] Grounding gate Shopify check failed:', err?.message);
        }
      }

      if (!shopifyHasRelevant) {
        // No relevant data anywhere — return safe grounded response
        const fallbackResponse = buildGroundedFallback(
          userMessage,
          this.tenant.settings,
          availableProductNames,
        );
        const responseTimeMs = Date.now() - startTime;

        this.persistMessages({
          sessionId,
          userMessage,
          assistantMessage: fallbackResponse,
          sourceChunkIds: [],
          tokensUsed: 0,
          responseTimeMs,
          modelUsed: 'grounding-gate',
        }).catch((err) => console.error('[RagOrchestrator] Persist error:', err));

        return {
          response: fallbackResponse,
          sources: [],
          grounded: false,
          tokensUsed: 0,
          responseTimeMs,
        };
      }
    }

    // ── 1e. POLICY GROUNDING GATE — prevent policy hallucination ──
    // If user asks a policy/info question but we have NO FAQ match and NO context,
    // return a safe response instead of letting the LLM invent policies.
    const chatIntent = classifyIntent(userMessage);
    if (chunks.length === 0 && chatIntent === 'policy_info') {
      const fallbackMsg = this.tenant.settings?.fallbackResponse
        || "I don't have that information right now. Please contact our support team for details on our policies.";
      const responseTimeMs = Date.now() - startTime;

      this.persistMessages({
        sessionId,
        userMessage,
        assistantMessage: fallbackMsg,
        sourceChunkIds: [],
        tokensUsed: 0,
        responseTimeMs,
        modelUsed: 'policy-gate',
      }).catch((err) => console.error('[RagOrchestrator] Persist error:', err));

      return {
        response: fallbackMsg,
        sources: [],
        grounded: false,
        tokensUsed: 0,
        responseTimeMs,
      };
    }

    // ── 2. Build grounded system prompt ───────────────────
    const systemPrompt = buildSystemPrompt({
      tenantSettings: this.tenant.settings,
      contextChunks: chunks,
      hasSources: chunks.length > 0,
      hasLiveShopify,
    });

    // ── 3. Build message history ───────────────────────────
    const recentHistory = conversationHistory.slice(-MAX_HISTORY_TURNS);

    // ── 4. LLM call — Gemini primary, Ollama fallback ─────
    let fullResponse: string;
    let outputTokens = 0;
    let modelUsed = MODEL_LABEL;

    if (genAI) {
      try {
        // Build model config — include tools if Shopify is connected
        const modelConfig: any = {
          model: GEMINI_MODEL,
          systemInstruction: systemPrompt,
          generationConfig: { maxOutputTokens: MAX_TOKENS },
        };
        if (hasLiveShopify) {
          modelConfig.tools = buildShopifyTools();
          modelConfig.toolConfig = SHOPIFY_TOOL_CONFIG;
        }

        const model = genAI.getGenerativeModel(modelConfig);
        const geminiContents: Content[] = recentHistory.map((m) => ({
          role: m.role === 'assistant' ? 'model' as const : 'user' as const,
          parts: [{ text: m.content }],
        }));
        geminiContents.push({ role: 'user' as const, parts: [{ text: userMessage }] });

        const result = await model.generateContent({ contents: geminiContents });

        // ── Check for function calls ──────────────────────
        const fnCalls = result.response.functionCalls();

        if (fnCalls && fnCalls.length > 0 && shopifyService) {
          console.log(`[RagOrchestrator] Function calls: ${fnCalls.map(f => f.name).join(', ')}`);

          // Execute tool calls against Shopify API
          const fnResponses = await executeToolCalls(fnCalls, shopifyService);

          // Build updated content with function call + response
          const updatedContents: Content[] = [
            ...geminiContents,
            {
              role: 'model' as const,
              parts: fnCalls.map(fc => ({ functionCall: { name: fc.name, args: fc.args } })),
            },
            {
              role: 'function' as const,
              parts: fnResponses.map(fr => ({
                functionResponse: { name: fr.name, response: fr.response },
              })),
            },
          ];

          // Second LLM call — generate final response with tool results
          const finalModel = genAI.getGenerativeModel({
            model: GEMINI_MODEL,
            systemInstruction: systemPrompt,
            generationConfig: { maxOutputTokens: MAX_TOKENS },
          });
          const finalResult = await finalModel.generateContent({ contents: updatedContents });
          fullResponse = finalResult.response.text();
          outputTokens = (result.response.usageMetadata?.candidatesTokenCount ?? 0)
            + (finalResult.response.usageMetadata?.candidatesTokenCount ?? 0);
        } else {
          // No function calls — direct text response
          fullResponse = result.response.text();
          outputTokens = result.response.usageMetadata?.candidatesTokenCount ?? 0;
        }
        modelUsed = GEMINI_MODEL;
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Gemini error';
        console.warn('[RagOrchestrator] Gemini failed, falling back to Ollama:', msg);
        fullResponse = ''; // trigger Ollama fallback below
      }
    } else {
      fullResponse = ''; // no Gemini key — use Ollama
    }

    // Ollama fallback — pre-fetch Shopify data and inject as context
    if (!fullResponse) {
      try {
        // If Shopify is connected, pre-fetch live data for Ollama
        let shopifyContext = '';
        if (shopifyService) {
          console.log('[RagOrchestrator] Ollama mode: pre-fetching Shopify data...');
          shopifyContext = await this.prefetchShopifyContext(userMessage, shopifyService, conversationHistory);
        }

        // Safety net: if no knowledge data at all and user wants products,
        // return a safe message instead of letting the LLM hallucinate
        const hasShopifyData = shopifyContext.includes('PRODUCTS MATCHING')
          || shopifyContext.includes('PRODUCTS IN STORE')
          || shopifyContext.includes('COLLECTIONS:')
          || shopifyContext.includes('ORDER')
          || shopifyContext.includes('STORE INFO');
        const intent = classifyIntent(userMessage);

        if (chunks.length === 0 && !hasShopifyData && (intent === 'product_search' || intent === 'general')) {
          // No data at all — refuse to answer rather than hallucinate.
          // This catches tricky questions like "best selling ice cream" that bypass
          // the grounding gate but would cause the LLM to invent products.
          console.log('[RagOrchestrator] No data — safe fallback (intent:', intent, ')');
          if (intent === 'product_search') {
            fullResponse = buildGroundedFallback(userMessage, this.tenant.settings, []);
          } else {
            fullResponse = this.tenant.settings?.fallbackResponse
              || "I'm here to help with our store! Could you ask me about our products, collections, or policies?";
          }
        } else if (chunks.length === 0 && !hasShopifyData && intent === 'broad_browse') {
          console.log('[RagOrchestrator] No data — browse fallback');
          const settings = this.tenant.settings;
          fullResponse = settings?.fallbackResponse
            || `Welcome! I'd love to help you browse, but I'm still getting set up with our catalog. Feel free to ask about anything specific!`;
          if (settings?.productCategories?.length) {
            fullResponse += ` We specialize in: ${settings.productCategories.join(', ')}.`;
          }
        }

        if (!fullResponse) {
          const ollamaSystemPrompt = shopifyContext
            ? this.buildOllamaRelevancePrompt(shopifyContext, userMessage)
            : systemPrompt;

          const ollamaMessages = [
            { role: 'system' as const, content: ollamaSystemPrompt },
            ...recentHistory.map((m) => ({
              role: m.role as 'user' | 'assistant',
              content: m.content,
            })),
            { role: 'user' as const, content: userMessage },
          ];
          const result = await ollama.chat({
            model: OLLAMA_MODEL,
            messages: ollamaMessages,
            options: { num_predict: MAX_TOKENS },
          });
          fullResponse = result.message.content;
          outputTokens = result.eval_count ?? 0;
        }
        modelUsed = OLLAMA_MODEL;
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'AI model error';
        console.error('[RagOrchestrator] Ollama error:', msg);
        fullResponse = 'Sorry, I encountered an error processing your request. Please try again.';
      }
    }

    const responseTimeMs = Date.now() - startTime;

    // ── 5. Escalation email — fire-and-forget ────────────
    const escalationEmail = this.tenant.settings?.escalationEmail;
    if (escalationEmail && chunks.length === 0 && !hasLiveShopify) {
      sendEscalationEmail({
        toEmail: escalationEmail,
        shopDomain: this.tenant.shopDomain,
        sessionId,
        userMessage,
        botResponse: fullResponse,
        timestamp: new Date(),
      }).catch(() => {/* already logged inside sendEscalationEmail */});
    }

    // ── 6. Persist async — non-blocking ──────────────────
    this.persistMessages({
      sessionId,
      userMessage,
      assistantMessage: fullResponse,
      sourceChunkIds: chunks.map((c) => c.id),
      tokensUsed: outputTokens,
      responseTimeMs,
      modelUsed,
    }).catch((err) => console.error('[RagOrchestrator] Persist error:', err));

    return {
      response: fullResponse,
      sources: chunks.map((c) => ({
        name: c.sourceName,
        type: c.sourceType,
        score: c.similarityScore ?? c.fusionScore ?? 0,
      })),
      grounded: chunks.length > 0 || hasLiveShopify,
      tokensUsed: outputTokens,
      responseTimeMs,
    };
  }

  /**
   * SSE streaming version — Gemini primary, Ollama fallback.
   * Function calling uses a non-streaming first call, then streams the final response.
   */
  async *chatStream(input: ChatInput): AsyncGenerator<string> {
    const { sessionId, userMessage, conversationHistory = [] } = input;
    const streamStartTime = Date.now();

    let chunks: Awaited<ReturnType<VectorSearchService['hybridSearch']>> = [];
    try {
      chunks = await this.vectorSearch.hybridSearch(userMessage, {
        limit: 6,
        threshold: 0.3,
      });
    } catch (err) {
      console.error('[RagOrchestrator] Search error:', err);
    }

    // ── FAQ shortcut (streaming) ────────────────────────
    const faqMatch = matchFaq(userMessage, this.tenant.settings?.faqs);
    if (faqMatch) {
      yield `data: ${JSON.stringify({ type: 'sources', sources: [], grounded: true, products: [] })}\n\n`;
      yield `data: ${JSON.stringify({ type: 'delta', text: faqMatch })}\n\n`;
      yield `data: ${JSON.stringify({ type: 'done', tokensUsed: 0 })}\n\n`;

      this.persistMessages({
        sessionId,
        userMessage,
        assistantMessage: faqMatch,
        sourceChunkIds: [],
        tokensUsed: 0,
        responseTimeMs: Date.now() - streamStartTime,
        modelUsed: 'faq-match',
      }).catch((err) => console.error('[RagOrchestrator] Persist error:', err));
      return;
    }

    // Check for live Shopify connection
    const shopifyService = await this.getShopifyService();
    const hasLiveShopify = !!shopifyService;

    // ── GROUNDING GATE (streaming) ────────────────────────
    const isBroadProductQueryStream = /\b(best|top|popular|trending|recommend|suggest|new arrival|all|everything)\b/i.test(userMessage);
    const streamHistoryHasProducts = conversationHistory.slice(-4).some(m =>
      classifyIntent(m.content) === 'product_search' || classifyIntent(m.content) === 'broad_browse'
    );
    if (chunks.length === 0 && isProductQuery(userMessage) && !isBroadProductQueryStream && !streamHistoryHasProducts) {
      let shopifyHasRelevant = false;
      let availableProductNames: string[] = [];

      if (shopifyService) {
        try {
          const searchSubject = this.extractSearchSubject(userMessage);
          const products = await shopifyService.searchProducts(searchSubject, 5);
          const { relevant } = filterRelevantProducts(products, userMessage);
          shopifyHasRelevant = relevant.length > 0;
          if (!shopifyHasRelevant) {
            availableProductNames = products.slice(0, 5).map(p => p.title);
          }
        } catch (err: any) {
          console.warn('[RagOrchestrator] Streaming grounding gate Shopify check failed:', err?.message);
        }
      }

      if (!shopifyHasRelevant) {
        const fallbackResponse = buildGroundedFallback(
          userMessage,
          this.tenant.settings,
          availableProductNames,
        );

        yield `data: ${JSON.stringify({ type: 'sources', sources: [], grounded: false, products: [] })}\n\n`;
        yield `data: ${JSON.stringify({ type: 'delta', text: fallbackResponse })}\n\n`;
        yield `data: ${JSON.stringify({ type: 'done', tokensUsed: 0 })}\n\n`;

        this.persistMessages({
          sessionId,
          userMessage,
          assistantMessage: fallbackResponse,
          sourceChunkIds: [],
          tokensUsed: 0,
          responseTimeMs: Date.now() - streamStartTime,
          modelUsed: 'grounding-gate',
        }).catch((err) => console.error('[RagOrchestrator] Persist error:', err));

        return;
      }
    }

    // ── POLICY GROUNDING GATE (streaming) ────────────────────
    const streamChatIntent = classifyIntent(userMessage);
    if (chunks.length === 0 && streamChatIntent === 'policy_info') {
      const fallbackMsg = this.tenant.settings?.fallbackResponse
        || "I don't have that information right now. Please contact our support team for details on our policies.";

      yield `data: ${JSON.stringify({ type: 'sources', sources: [], grounded: false, products: [] })}\n\n`;
      yield `data: ${JSON.stringify({ type: 'delta', text: fallbackMsg })}\n\n`;
      yield `data: ${JSON.stringify({ type: 'done', tokensUsed: 0 })}\n\n`;

      this.persistMessages({
        sessionId,
        userMessage,
        assistantMessage: fallbackMsg,
        sourceChunkIds: [],
        tokensUsed: 0,
        responseTimeMs: Date.now() - streamStartTime,
        modelUsed: 'policy-gate',
      }).catch((err) => console.error('[RagOrchestrator] Persist error:', err));

      return;
    }

    const systemPrompt = buildSystemPrompt({
      tenantSettings: this.tenant.settings,
      contextChunks: chunks,
      hasSources: chunks.length > 0,
      hasLiveShopify,
    });

    const recentHistory = conversationHistory.slice(-MAX_HISTORY_TURNS);

    // Extract product cards from structured search results
    const products = this.extractProductCards(chunks);

    yield `data: ${JSON.stringify({
      type: 'sources',
      sources: chunks.map((c) => ({
        name: c.sourceName,
        type: c.sourceType,
        score: c.similarityScore ?? c.fusionScore ?? 0,
      })),
      grounded: chunks.length > 0 || hasLiveShopify,
      products,
    })}\n\n`;

    let fullResponse = '';
    const startTime = Date.now();
    let tokensUsed = 0;
    let modelUsed = MODEL_LABEL;

    // ── Gemini streaming (with function calling support) ───
    if (genAI) {
      try {
        const modelConfig: any = {
          model: GEMINI_MODEL,
          systemInstruction: systemPrompt,
          generationConfig: { maxOutputTokens: MAX_TOKENS },
        };
        if (hasLiveShopify) {
          modelConfig.tools = buildShopifyTools();
          modelConfig.toolConfig = SHOPIFY_TOOL_CONFIG;
        }

        const model = genAI.getGenerativeModel(modelConfig);
        const geminiContents: Content[] = recentHistory.map((m) => ({
          role: m.role === 'assistant' ? 'model' as const : 'user' as const,
          parts: [{ text: m.content }],
        }));
        geminiContents.push({ role: 'user' as const, parts: [{ text: userMessage }] });

        // First call — non-streaming to check for function calls
        const result = await model.generateContent({ contents: geminiContents });
        const fnCalls = result.response.functionCalls();

        if (fnCalls && fnCalls.length > 0 && shopifyService) {
          console.log(`[RagOrchestrator] Stream function calls: ${fnCalls.map(f => f.name).join(', ')}`);

          // Notify frontend that we're fetching live data
          yield `data: ${JSON.stringify({
            type: 'tool_call',
            tools: fnCalls.map(f => f.name),
          })}\n\n`;

          // Execute tool calls
          const fnResponses = await executeToolCalls(fnCalls, shopifyService);

          // Build updated contents
          const updatedContents: Content[] = [
            ...geminiContents,
            {
              role: 'model' as const,
              parts: fnCalls.map(fc => ({ functionCall: { name: fc.name, args: fc.args } })),
            },
            {
              role: 'function' as const,
              parts: fnResponses.map(fr => ({
                functionResponse: { name: fr.name, response: fr.response },
              })),
            },
          ];

          // Stream the final response with tool results
          const finalModel = genAI.getGenerativeModel({
            model: GEMINI_MODEL,
            systemInstruction: systemPrompt,
            generationConfig: { maxOutputTokens: MAX_TOKENS },
          });
          const streamResult = await finalModel.generateContentStream({ contents: updatedContents });
          for await (const chunk of streamResult.stream) {
            const text = chunk.text();
            if (text) {
              fullResponse += text;
              yield `data: ${JSON.stringify({ type: 'delta', text })}\n\n`;
            }
          }
          const finalMeta = await streamResult.response;
          tokensUsed = (result.response.usageMetadata?.candidatesTokenCount ?? 0)
            + (finalMeta.usageMetadata?.candidatesTokenCount ?? 0);
        } else {
          // No function calls — stream directly
          // Re-do as streaming since first call was non-streaming
          const text = result.response.text();
          if (text) {
            fullResponse = text;
            yield `data: ${JSON.stringify({ type: 'delta', text })}\n\n`;
          }
          tokensUsed = result.response.usageMetadata?.candidatesTokenCount ?? 0;
        }
        modelUsed = GEMINI_MODEL;
      } catch (err: unknown) {
        console.warn('[RagOrchestrator] Gemini stream failed, falling back to Ollama:', err);
        fullResponse = ''; // trigger Ollama fallback
      }
    }

    // ── Ollama streaming fallback — pre-fetch Shopify data ──
    if (!fullResponse) {
      try {
        let shopifyContext = '';
        if (shopifyService) {
          console.log('[RagOrchestrator] Ollama stream: pre-fetching Shopify data...');
          yield `data: ${JSON.stringify({ type: 'tool_call', tools: ['fetching_store_data'] })}\n\n`;
          shopifyContext = await this.prefetchShopifyContext(userMessage, shopifyService, conversationHistory);
        }

        // Safety net: if no knowledge data at all and user wants products,
        // return a safe message instead of letting the LLM hallucinate
        const hasShopifyData = shopifyContext.includes('PRODUCTS MATCHING')
          || shopifyContext.includes('PRODUCTS IN STORE')
          || shopifyContext.includes('COLLECTIONS:')
          || shopifyContext.includes('ORDER')
          || shopifyContext.includes('STORE INFO');
        const streamIntent = classifyIntent(userMessage);

        if (chunks.length === 0 && !hasShopifyData && (streamIntent === 'product_search' || streamIntent === 'general')) {
          console.log('[RagOrchestrator] Stream: no data — safe fallback (intent:', streamIntent, ')');
          if (streamIntent === 'product_search') {
            fullResponse = buildGroundedFallback(userMessage, this.tenant.settings, []);
          } else {
            fullResponse = this.tenant.settings?.fallbackResponse
              || "I'm here to help with our store! Could you ask me about our products, collections, or policies?";
          }
          yield `data: ${JSON.stringify({ type: 'delta', text: fullResponse })}\n\n`;
        } else if (chunks.length === 0 && !hasShopifyData && streamIntent === 'broad_browse') {
          console.log('[RagOrchestrator] Stream: no data — browse fallback');
          const settings = this.tenant.settings;
          fullResponse = settings?.fallbackResponse
            || `Welcome! I'd love to help you browse, but I'm still getting set up with our catalog. Feel free to ask about anything specific!`;
          if (settings?.productCategories?.length) {
            fullResponse += ` We specialize in: ${settings.productCategories.join(', ')}.`;
          }
          yield `data: ${JSON.stringify({ type: 'delta', text: fullResponse })}\n\n`;
        }

        if (!fullResponse) {
          const ollamaSystemPrompt = shopifyContext
            ? this.buildOllamaRelevancePrompt(shopifyContext, userMessage)
            : systemPrompt;

          const ollamaMessages = [
            { role: 'system' as const, content: ollamaSystemPrompt },
            ...recentHistory.map((m) => ({
              role: m.role as 'user' | 'assistant',
              content: m.content,
            })),
            { role: 'user' as const, content: userMessage },
          ];
          const stream = await ollama.chat({
            model: OLLAMA_MODEL,
            messages: ollamaMessages,
            stream: true,
            options: { num_predict: MAX_TOKENS },
          });
          for await (const part of stream) {
            const text = part.message.content;
            fullResponse += text;
            yield `data: ${JSON.stringify({ type: 'delta', text })}\n\n`;
            if (part.done) tokensUsed = part.eval_count ?? 0;
          }
        }
        modelUsed = OLLAMA_MODEL;
      } catch (err: unknown) {
        console.error('[RagOrchestrator] Ollama stream error:', err);
        if (!fullResponse) {
          yield `data: ${JSON.stringify({ type: 'delta', text: 'Sorry, the response was interrupted. Please try again.' })}\n\n`;
        }
      }
    }

    yield `data: ${JSON.stringify({ type: 'done', tokensUsed })}\n\n`;

    if (fullResponse) {
      this.persistMessages({
        sessionId,
        userMessage,
        assistantMessage: fullResponse,
        sourceChunkIds: chunks.map((c) => c.id),
        tokensUsed,
        responseTimeMs: Date.now() - startTime,
        modelUsed,
      }).catch((err) => console.error('[RagOrchestrator] Persist error:', err));
    }
  }

  /**
   * Extract product card data from structured search results for rich display.
   */
  private extractProductCards(chunks: Awaited<ReturnType<VectorSearchService['hybridSearch']>>): ProductCard[] {
    const products: ProductCard[] = [];
    const seen = new Set<string>();

    for (const chunk of chunks) {
      const metadata = chunk.chunkMetadata as Record<string, unknown> | undefined;
      if (!metadata) continue;

      const entityType = metadata.entityType as string | undefined;
      const attributes = metadata.attributes as Record<string, unknown> | undefined;
      if (entityType !== 'product' || !attributes) continue;

      const handle = (attributes.handle as string) ?? '';
      if (seen.has(handle)) continue;
      seen.add(handle);

      const priceRange = attributes.price_range as { min: number; max: number } | undefined;
      const priceStr = priceRange
        ? priceRange.min === priceRange.max
          ? `$${priceRange.min.toFixed(2)}`
          : `$${priceRange.min.toFixed(2)} - $${priceRange.max.toFixed(2)}`
        : '';

      const totalInventory = (attributes.total_inventory as number) ?? 0;

      products.push({
        name: (attributes.title as string) ?? 'Product',
        price: priceStr,
        image: (attributes.image as string) ?? null,
        url: (attributes.url as string) ?? null,
        handle,
        inStock: totalInventory > 0,
      });
    }

    return products;
  }

  /**
   * Build a concise, focused Ollama system prompt.
   * Small models (1b-4b) need SHORT, CLEAR instructions — not long rule lists.
   */
  private buildOllamaRelevancePrompt(shopifyContext: string, _userMessage?: string): string {
    const settings = this.tenant.settings;
    const persona = settings?.persona || 'Store Assistant';
    const businessDesc = settings?.businessDescription || '';
    const lang = settings?.language && settings.language !== 'en'
      ? `Respond in ${settings.language}.`
      : '';

    const faqBlock = settings?.faqs?.length
      ? `\nSTORE FAQ (use these answers when relevant):\n${settings.faqs.map(f => `Q: ${f.question}\nA: ${f.answer}`).join('\n')}\n`
      : '';

    const customInstructions = settings?.customInstructions
      ? `\nStore instructions: ${settings.customInstructions}\n`
      : '';

    const restrictedBlock = settings?.restrictedTopics?.length
      ? `\nOff-topic (redirect politely): ${settings.restrictedTopics.join(', ')}\n`
      : '';

    return `You are ${persona}, a customer support agent for an online store.${businessDesc ? ` ${businessDesc}` : ''} ${lang}
${faqBlock}${customInstructions}${restrictedBlock}
${shopifyContext}

RULES:
- Answer based ONLY on the data above. Never invent products, prices, policies, or categories.
- If asked about categories/collections and none are listed above, describe what types of products are listed instead. Do NOT invent category names.
- If data says "NO MATCHING PRODUCTS", tell the customer honestly and suggest what we DO have.
- Use exact product names from the data. Never rename products.
- Be warm and natural. Keep answers concise.
- If you don't have enough info to answer, say so and offer to help with something else.`;
  }

  private async persistMessages(params: {
    sessionId: string;
    userMessage: string;
    assistantMessage: string;
    sourceChunkIds: string[];
    tokensUsed: number;
    responseTimeMs: number;
    modelUsed?: string;
  }) {
    const { sessionId, userMessage, assistantMessage, sourceChunkIds, tokensUsed, responseTimeMs, modelUsed = MODEL_LABEL } = params;

    await db.query(
      `INSERT INTO chat_history
         (tenant_id, session_id, role, content, source_chunk_ids, tokens_used, model_used, response_time_ms)
       VALUES
         ($1, $2, 'user',      $3, '{}',        0,           NULL,   NULL),
         ($1, $2, 'assistant', $4, $5::uuid[],  $6,           $7,    $8)`,
      [
        this.tenant.id,
        sessionId,
        userMessage,
        assistantMessage,
        sourceChunkIds,
        tokensUsed,
        modelUsed,
        responseTimeMs,
      ]
    );

    await db.query(
      `UPDATE tenants
       SET monthly_query_count = monthly_query_count + 1
       WHERE id = $1`,
      [this.tenant.id]
    );
  }
}
