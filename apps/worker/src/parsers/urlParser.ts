import * as cheerio from 'cheerio';
import { Agent } from 'undici';
import type { RawChunk } from '@chatbot/shared';
import { chunkDocument } from './chunker.js';

// Allow self-signed / corporate-proxy certs (common in dev environments)
const tlsAgent = new Agent({ connect: { rejectUnauthorized: false } });

interface CrawlOptions {
  maxPages?: number;
  maxDepth?: number;
  timeout?: number;
}

const DEFAULT_MAX_PAGES = 50;
const DEFAULT_MAX_DEPTH = 3;
const DEFAULT_TIMEOUT = 10_000;

const IGNORE_EXTENSIONS = /\.(png|jpg|jpeg|gif|svg|ico|webp|mp4|mp3|wav|pdf|zip|tar|gz|css|js|woff|woff2|ttf|eot)$/i;
const IGNORE_PATHS = /\/(cart|checkout|account|login|register|admin|wp-admin|feed|rss|xmlrpc)/i;

/**
 * Crawl a website and extract text content from all pages.
 * Follows internal links up to maxDepth, respects same-origin policy.
 */
export async function scrapeWebsite(
  startUrl: string,
  options: CrawlOptions = {}
): Promise<RawChunk[]> {
  const {
    maxPages = DEFAULT_MAX_PAGES,
    maxDepth = DEFAULT_MAX_DEPTH,
    timeout = DEFAULT_TIMEOUT,
  } = options;

  const origin = new URL(startUrl).origin;
  const visited = new Set<string>();
  const queue: { url: string; depth: number }[] = [{ url: startUrl, depth: 0 }];
  const allChunks: RawChunk[] = [];

  console.log(`[scraper] Starting crawl of ${origin} (max ${maxPages} pages, depth ${maxDepth})`);

  while (queue.length > 0 && visited.size < maxPages) {
    const { url, depth } = queue.shift()!;

    const normalized = normalizeUrl(url);
    if (visited.has(normalized)) continue;
    if (IGNORE_EXTENSIONS.test(normalized)) continue;
    if (IGNORE_PATHS.test(new URL(normalized).pathname)) continue;
    visited.add(normalized);

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeout);

      const res = await fetch(normalized, {
        signal: controller.signal,
        headers: {
          'User-Agent': 'ChatBot-Scraper/1.0 (compatible; +https://github.com/chatbot-saas)',
          'Accept': 'text/html,application/xhtml+xml',
        },
        // @ts-expect-error -- Node.js-specific undici dispatcher
        dispatcher: tlsAgent,
      });
      clearTimeout(timer);

      if (!res.ok) continue;

      const contentType = res.headers.get('content-type') ?? '';
      if (!contentType.includes('text/html')) continue;

      const html = await res.text();
      const $ = cheerio.load(html);

      // Extract page metadata
      const title = $('title').text().trim() ||
                    $('meta[property="og:title"]').attr('content') ||
                    '';
      const description = $('meta[name="description"]').attr('content') ||
                          $('meta[property="og:description"]').attr('content') ||
                          '';
      const pageType = classifyPage(normalized, $);

      // Remove non-content elements
      $('script, style, noscript, iframe, svg, nav, footer, header, [role="navigation"], [role="banner"], .cookie-banner, #cookie-consent, .popup, .modal').remove();

      // Extract structured content
      const mainContent = extractMainContent($);
      const cleanText = cleanHtml(mainContent);

      if (cleanText.length < 50) continue;

      // Build rich text with page context
      const pageText = [
        title ? `Page: ${title}` : '',
        description ? `Description: ${description}` : '',
        pageType !== 'general' ? `Category: ${pageType}` : '',
        '',
        cleanText,
      ].filter(Boolean).join('\n');

      // Chunk this page
      const pageChunks = chunkDocument(pageText, { chunkSize: 512, overlap: 64 }, {
        url: normalized,
        title,
        pageType,
        crawlDepth: depth,
      });

      allChunks.push(...pageChunks);
      console.log(`[scraper] ${visited.size}/${maxPages} — ${pageType.padEnd(12)} ${normalized} (${pageChunks.length} chunks)`);

      // Discover internal links (if not at max depth)
      if (depth < maxDepth) {
        $('a[href]').each((_, el) => {
          const href = $(el).attr('href');
          if (!href) return;

          try {
            const resolved = new URL(href, normalized);
            if (resolved.origin === origin && !visited.has(normalizeUrl(resolved.href))) {
              queue.push({ url: resolved.href, depth: depth + 1 });
            }
          } catch {
            // Invalid URL — skip
          }
        });
      }

      // Polite delay between requests
      await new Promise(r => setTimeout(r, 500));

    } catch (err) {
      // Timeout, network error, etc. — skip this page
      const msg = err instanceof Error ? err.message : String(err);
      if (!msg.includes('abort')) {
        console.log(`[scraper] Skip ${normalized}: ${msg}`);
      }
    }
  }

  console.log(`[scraper] Crawl complete: ${visited.size} pages, ${allChunks.length} chunks`);
  return allChunks;
}

/**
 * Classify a page by its URL path and content for better RAG retrieval.
 */
function classifyPage(url: string, $: cheerio.CheerioAPI): string {
  const path = new URL(url).pathname.toLowerCase();

  if (path === '/' || path === '') return 'homepage';
  if (/\/(product|item|shop)s?\//i.test(path)) return 'product';
  if (/\/collections?\//i.test(path)) return 'collection';
  if (/\/(about|our-story|team)/i.test(path)) return 'about';
  if (/\/(contact|support|help)/i.test(path)) return 'contact';
  if (/\/(faq|frequently|questions)/i.test(path)) return 'faq';
  if (/\/(shipping|delivery)/i.test(path)) return 'shipping';
  if (/\/(return|refund|exchange)/i.test(path)) return 'returns';
  if (/\/(privacy|gdpr)/i.test(path)) return 'privacy';
  if (/\/(terms|tos|conditions|legal)/i.test(path)) return 'terms';
  if (/\/(blog|news|article|post)/i.test(path)) return 'blog';
  if (/\/(size|sizing|fit|guide|care)/i.test(path)) return 'guide';

  // Check page content for clues
  const h1 = $('h1').first().text().toLowerCase();
  if (h1.includes('faq') || h1.includes('question')) return 'faq';
  if (h1.includes('shipping')) return 'shipping';
  if (h1.includes('return') || h1.includes('refund')) return 'returns';
  if (h1.includes('contact')) return 'contact';
  if (h1.includes('about')) return 'about';

  return 'general';
}

/**
 * Extract the main content area, preferring semantic elements.
 */
function extractMainContent($: cheerio.CheerioAPI): string {
  // Try semantic selectors first
  const selectors = [
    'main',
    '[role="main"]',
    'article',
    '.product-description',
    '.page-content',
    '.entry-content',
    '.content',
    '#content',
    '#main',
    '.main-content',
  ];

  for (const sel of selectors) {
    const el = $(sel);
    if (el.length && el.text().trim().length > 100) {
      return el.text();
    }
  }

  // Fallback to body
  return $('body').text();
}

/**
 * Clean extracted HTML text into readable content.
 */
function cleanHtml(text: string): string {
  return text
    .replace(/\s+/g, ' ')       // Collapse whitespace
    .replace(/\n{3,}/g, '\n\n') // Max 2 newlines
    .replace(/[^\S\n]+/g, ' ')  // Normalize spaces
    .trim();
}

/**
 * Normalize a URL by removing fragments, trailing slashes, and query params.
 */
function normalizeUrl(url: string): string {
  try {
    const u = new URL(url);
    u.hash = '';
    // Keep query params for product/collection pages, strip for others
    if (!/\/(product|item|collect)/i.test(u.pathname)) {
      u.search = '';
    }
    // Remove trailing slash (except root)
    if (u.pathname.length > 1 && u.pathname.endsWith('/')) {
      u.pathname = u.pathname.slice(0, -1);
    }
    return u.href;
  } catch {
    return url;
  }
}
