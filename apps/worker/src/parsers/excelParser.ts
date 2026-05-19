import * as XLSX from 'xlsx';
import type { EnrichedChunk } from '@chatbot/shared';

/**
 * Parse Excel (.xlsx) or CSV files.
 * Returns enriched chunks with:
 * 1. Natural language text for semantic search
 * 2. Structured data extraction hint (entity type + attributes)
 *
 * Works for ANY Excel format:
 * - Product catalogs: columns = {name, color, size, price, sku}
 * - Employee records: columns = {name, department, email, phone}
 * - FAQ: columns = {question, answer, category}
 * - Any tabular data
 */
export async function parseExcel(buffer: Buffer): Promise<EnrichedChunk[]> {
  const workbook = XLSX.read(buffer, { type: 'buffer' });
  const chunks: EnrichedChunk[] = [];

  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, {
      defval: '',
      raw: false,
    });

    if (rows.length === 0) continue;

    // Infer entity type from sheet name
    const entityType = inferEntityType(sheetName, Object.keys(rows[0] || {}));

    // Process rows in small groups for better context
    const GROUP_SIZE = 3;

    for (let i = 0; i < rows.length; i += GROUP_SIZE) {
      const group = rows.slice(i, i + GROUP_SIZE);

      const texts = group.map((row) =>
        Object.entries(row)
          .filter(([, v]) => v !== '' && v !== null)
          .map(([k, v]) => `${k}: ${v}`)
          .join(', ')
      );

      const combinedText = texts.join('\n');
      if (!combinedText.trim()) continue;

      // Extract first row for structured hint (better entity ID isolation)
      const firstRow = group[0] as Record<string, unknown>;
      const entityId = extractEntityId(firstRow, entityType);
      const attributes = extractBasicAttributes(firstRow);

      chunks.push({
        text: combinedText,
        metadata: {
          sheetName,
          rowStart: i + 1,
          rowEnd: Math.min(i + GROUP_SIZE, rows.length),
        },
        structuredData: {
          entityType,
          entityId,
          attributes,
        },
      });
    }
  }

  return chunks;
}

/**
 * Infer entity type from sheet name and column headers
 * Examples:
 * - Sheet "Products" + columns {sku, color, size} → "product"
 * - Sheet "FAQ" + columns {question, answer} → "faq"
 * - Sheet "Employees" + columns {name, email, department} → "employee"
 */
function inferEntityType(sheetName: string, columnNames: string[]): string {
  const lower = sheetName.toLowerCase();

  // Direct match on sheet name
  if (lower.includes('product')) return 'product';
  if (lower.includes('faq') || lower.includes('question')) return 'faq';
  if (lower.includes('employee') || lower.includes('staff')) return 'employee';
  if (lower.includes('article') || lower.includes('blog')) return 'article';
  if (lower.includes('category') || lower.includes('collection')) return 'collection';
  if (lower.includes('customer') || lower.includes('contact')) return 'customer';
  if (lower.includes('order')) return 'order';
  if (lower.includes('inventory') || lower.includes('stock')) return 'inventory_item';

  // Heuristic: check column names
  const cols = columnNames.map((c) => c.toLowerCase());
  if (cols.some((c) => c.includes('sku')) && cols.some((c) => c.includes('color'))) {
    return 'product';
  }
  if (cols.some((c) => c.includes('question')) && cols.some((c) => c.includes('answer'))) {
    return 'faq';
  }
  if (cols.some((c) => c.includes('email')) && cols.some((c) => c.includes('department'))) {
    return 'employee';
  }

  return 'item'; // fallback
}

/**
 * Extract unique identifier (entity_id) from row
 * Priority: sku > id > productId > email > name
 */
function extractEntityId(row: Record<string, unknown>, entityType: string): string {
  // Common ID field patterns
  const idPatterns = ['id', 'sku', `${entityType}_id`, 'email', 'handle', 'slug'];

  for (const pattern of idPatterns) {
    for (const [key, value] of Object.entries(row)) {
      if (key.toLowerCase().includes(pattern) && value && String(value).trim()) {
        return String(value).trim();
      }
    }
  }

  // Fallback: use first field that looks like an ID
  for (const [key, value] of Object.entries(row)) {
    if ((key.toLowerCase().includes('name') || key.toLowerCase().includes('title')) && value) {
      return String(value).trim().slice(0, 100);
    }
  }

  // Last resort
  return `row_${Date.now()}`;
}

/**
 * Extract basic attributes from row (LLM will refine later)
 * Returns cleaned attribute map
 */
function extractBasicAttributes(row: Record<string, unknown>): Record<string, unknown> {
  const attrs: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(row)) {
    if (!value || value === '' || value === null) continue;

    const keyLower = key.toLowerCase();
    const strValue = String(value).trim();

    // Try to parse numbers and booleans
    let parsed: unknown = strValue;

    if (strValue === 'true' || strValue === 'yes') parsed = true;
    else if (strValue === 'false' || strValue === 'no') parsed = false;
    else if (!isNaN(Number(strValue)) && keyLower.includes('price') ||
             keyLower.includes('quantity') ||
             keyLower.includes('count')) {
      parsed = Number(strValue);
    }

    attrs[keyLower.replace(/\s+/g, '_')] = parsed;
  }

  return attrs;
}

