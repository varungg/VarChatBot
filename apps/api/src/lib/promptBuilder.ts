import type { SearchResult, TenantSettings } from '@chatbot/shared';

const DEFAULT_SETTINGS: TenantSettings = {
  tone: 'friendly',
  language: 'en',
  persona: 'AI Assistant',
  primaryColor: '#2563eb',
  greeting: 'Hi! How can I help you today?',
};

/**
 * Builds the system prompt for LLM requests.
 * Kept concise — small models perform better with fewer, clearer rules.
 */
export function buildSystemPrompt(options: {
  tenantSettings: Partial<TenantSettings>;
  contextChunks: SearchResult[];
  hasSources: boolean;
  hasLiveShopify?: boolean;
}): string {
  const settings = { ...DEFAULT_SETTINGS, ...options.tenantSettings };

  const toneMap: Record<string, string> = {
    friendly: 'warm and helpful',
    professional: 'polite and professional',
    concise: 'clear and efficient',
  };
  const tone = toneMap[settings.tone] ?? toneMap.friendly;

  const contextBlock = options.hasSources
    ? buildContextBlock(options.contextChunks)
    : '<context>No store data available for this query.</context>';

  // ── Training data from admin settings ──────────
  const sections: string[] = [];

  if (settings.businessDescription) {
    sections.push(`ABOUT THIS STORE: ${settings.businessDescription}`);
  }

  if (settings.productCategories?.length) {
    sections.push(`OUR CATEGORIES: ${settings.productCategories.join(', ')}`);
  }

  if (settings.faqs?.length) {
    sections.push(
      `STORE FAQ:\n${settings.faqs.map(f => `Q: ${f.question}\nA: ${f.answer}`).join('\n')}`
    );
  }

  if (settings.customInstructions) {
    sections.push(`STORE INSTRUCTIONS: ${settings.customInstructions}`);
  }

  if (settings.restrictedTopics?.length) {
    sections.push(`OFF-TOPIC (redirect politely): ${settings.restrictedTopics.join(', ')}`);
  }

  if (settings.behaviorRules?.length) {
    sections.push(
      `RULES:\n${settings.behaviorRules.map(r => `- ${r.trigger} → ${r.action}`).join('\n')}`
    );
  }

  const fallbackMsg = settings.fallbackResponse
    || "I don't have that info right now. Let me connect you with our support team who can help!";

  const trainingSection = sections.length > 0 ? '\n' + sections.join('\n\n') + '\n' : '';

  const langNote = settings.language !== 'en' ? `\nRespond in ${settings.language}.` : '';

  const shopifyNote = options.hasLiveShopify ? `
You have live Shopify tools to look up current products, inventory, collections, and orders. Use them when the customer asks about products or orders. After getting results, only show products that match the customer's question.` : '';

  return `You are ${settings.persona}, a customer support agent for an online store. Be ${tone}.${langNote}
${trainingSection}
HOW TO RESPOND:
- Answer ONLY using the data below (context block, FAQ, or tool results). Never invent products, prices, or policies.
- If asked about a product we have: share name, price, and availability.
- If asked about a product we DON'T have: say so honestly.${settings.offerAlternatives !== false ? ' Suggest what we do carry.' : ''}
- If asked about policies (shipping, returns, etc.): use FAQ or context data. If no info available, say: "${fallbackMsg}"
- Use exact product names from the data. Never rename or modify them.
- Be conversational and natural. End with a helpful follow-up.${shopifyNote}

${contextBlock}`;
}

/**
 * Formats retrieved chunks into a structured XML context block.
 * Groups by source for clarity and flags when data comes from multiple sources.
 */
export function buildContextBlock(chunks: SearchResult[]): string {
  if (chunks.length === 0) return '<context></context>';

  // Detect how many distinct sources contributed
  const sourceNames = new Set(chunks.map(c => c.sourceName));
  const multiSource = sourceNames.size > 1;

  // Add a note if data comes from multiple sources
  const sourceNote = multiSource
    ? `  <note>Data below comes from ${sourceNames.size} different sources: ${[...sourceNames].join(', ')}. Use information relevant to the customer's question. If sources contain conflicting data (e.g., different product catalogs), prioritize the source most relevant to the query.</note>\n`
    : '';

  const items = chunks
    .map((chunk, i) => {
      const metadata = chunk.chunkMetadata as Record<string, unknown> | undefined;
      const entityType = metadata?.entityType as string | undefined;
      const attributes = metadata?.attributes as Record<string, unknown> | undefined;

      // If this is a structured entity result, format attributes prominently
      let content = chunk.chunkText.trim();
      if (entityType && attributes) {
        content = `[${entityType.toUpperCase()}]\n${content}`;

        if (attributes.image) {
          content += `\nImage: ${attributes.image}`;
        }
        if (attributes.url) {
          content += `\nProduct URL: ${attributes.url}`;
        }
      }

      return `  <item index="${i + 1}" source="${chunk.sourceName}" type="${chunk.sourceType}" score="${(chunk.similarityScore ?? chunk.fusionScore ?? 0).toFixed(3)}">
    ${content}
  </item>`;
    })
    .join('\n');

  return `<context>
${sourceNote}${items}
</context>`;
}
