
import { GoogleGenerativeAI } from '@google/generative-ai';
import type { DetectedSchema, WebsiteAnalysis } from '@chatbot/shared';

const GOOGLE_AI_KEY = process.env.GOOGLE_AI_API_KEY ?? '';
const GEMINI_CHAT_MODEL = process.env.GEMINI_CHAT_MODEL ?? 'gemini-2.5-flash';

function getGenAI(): GoogleGenerativeAI {
  if (!GOOGLE_AI_KEY) {
    throw new Error('[schemaDetector] GOOGLE_AI_API_KEY is not set — schema detection requires Gemini');
  }
  return new GoogleGenerativeAI(GOOGLE_AI_KEY);
}

/**
 * Analyzes sample data to automatically detect:
 * 1. Entity types present (product, article, faq, etc)
 * 2. Key attributes for each type
 * 3. Extraction instructions for LLM
 *
 * Works with ANY data source: Excel, APIs, databases, websites
 */
export async function detectSchema(samples: string[]): Promise<DetectedSchema> {
  const samplesText = samples.slice(0, 5).join('\n---\n');

  const prompt = `
You are a data schema expert. Analyze these data samples and provide a JSON response (no markdown).

DATA SAMPLES:
${samplesText}

TASK:
1. Identify entity types present (e.g., "product", "article", "faq", "person", "event")
2. For the PRIMARY entity type, list all key attributes with types
3. Suggest optimal extraction approach

RESPOND WITH VALID JSON (no code blocks):
{
  "entityTypes": ["product", "variant"],
  "primaryEntityType": "product",
  "attributeFields": {
    "name": {
      "type": "string",
      "description": "Product name",
      "examples": ["Blue T-Shirt", "Wireless Headphones"]
    },
    "color": {
      "type": "string",
      "description": "Color/variant attribute",
      "examples": ["blue", "red", "black"]
    },
    "price": {
      "type": "number",
      "description": "Price in USD",
      "examples": ["29.99", "49.99"]
    },
    "size": {
      "type": "array",
      "description": "Available sizes",
      "examples": ["S", "M", "L", "XL"]
    }
  },
  "uniqueIdentifier": "sku_or_id",
  "extractionApproach": "Parse fields from product table rows"
}
`;

  const model = getGenAI().getGenerativeModel({ model: GEMINI_CHAT_MODEL });
  const result = await model.generateContent(prompt);
  const responseText = result.response.text();

  let parsed: any;
  try {
    // Try to parse JSON directly
    parsed = JSON.parse(responseText);
  } catch {
    // Try to extract JSON from markdown code blocks
    const jsonMatch = responseText.match(/```json\s*([\s\S]*?)\s*```/) ||
                      responseText.match(/```\s*([\s\S]*?)\s*```/) ||
                      responseText.match(/(\{[\s\S]*\})/);

    if (!jsonMatch) {
      throw new Error(`Failed to parse schema response: ${responseText}`);
    }
    parsed = JSON.parse(jsonMatch[1]);
  }

  return {
    entityTypes: parsed.entityTypes || [parsed.primaryEntityType || 'unknown'],
    schemaTemplate: Object.entries(parsed.attributeFields || {}).reduce((acc: any, [key, val]: any) => {
      acc[key] = {
        type: val.type || 'string',
        description: val.description || '',
        examples: val.examples || [],
      };
      return acc;
    }, {}),
    attributeFields: Object.keys(parsed.attributeFields || {}),
    extractionInstructions: `Entity ID: ${parsed.uniqueIdentifier || 'id'}. ${parsed.extractionApproach || 'Extract attributes from structured data.'}`,
  };
}

/**
 * Extracts attributes from unstructured text using LLM
 * Guided by detected schema
 *
 * Example:
 * Text: "Blue T-Shirt, Size: M-L-XL, Price: $29.99, SKU: TSH-BLU-001"
 * Returns: { name: "Blue T-Shirt", color: "blue", size: ["M", "L", "XL"], price: 29.99, sku: "TSH-BLU-001" }
 */
export async function extractAttributes(
  text: string,
  schema: DetectedSchema,
  entityType: string
): Promise<{ entityId: string; attributes: Record<string, unknown> }> {
  const schemaStr = JSON.stringify(schema.schemaTemplate, null, 2);

  const prompt = `
You are a precise data extraction expert. Extract structured data from text using the provided schema.

SCHEMA FOR "${entityType}":
${schemaStr}

EXTRACTION INSTRUCTIONS:
${schema.extractionInstructions}

TEXT TO EXTRACT FROM:
${text}

RESPOND WITH VALID JSON ONLY (no markdown, no explanation):
{
  "entityId": "unique_identifier_value",
  "attributes": {
    "field1": "value1",
    "field2": "value2"
  }
}

IMPORTANT:
- entityId MUST be a unique identifier (sku, id, handle, slug, etc)
- Return null for missing fields (don't guess)
- For arrays: return as JSON arrays ["item1", "item2"]
- For numbers: return as numbers (not strings)
- Extract ONLY fields defined in schema`;

  const model = getGenAI().getGenerativeModel({ model: GEMINI_CHAT_MODEL });
  const result = await model.generateContent(prompt);
  const responseText = result.response.text();

  let parsed: any;
  try {
    parsed = JSON.parse(responseText);
  } catch {
    const jsonMatch = responseText.match(/```json\s*([\s\S]*?)\s*```/) ||
                      responseText.match(/```\s*([\s\S]*?)\s*```/) ||
                      responseText.match(/(\{[\s\S]*\})/);

    if (!jsonMatch) {
      throw new Error(`Failed to parse extraction: ${responseText}`);
    }
    parsed = JSON.parse(jsonMatch[1]);
  }

  if (!parsed.entityId) {
    throw new Error(`Extraction failed: no entityId found in response`);
  }

  // Clean attributes: remove null/undefined values
  const cleanAttrs = Object.fromEntries(
    Object.entries(parsed.attributes || {})
      .filter(([, v]) => v !== null && v !== undefined && v !== '')
  );

  return {
    entityId: String(parsed.entityId),
    attributes: cleanAttrs,
  };
}

/**
 * Analyzes website structure by scraping samples and detecting schema
 * Used to auto-configure chatbot for new websites
 */
export async function analyzeWebsiteStructure(
  urlSamples: string[],
  scrapedContent: Array<{ url: string; text: string }>
): Promise<WebsiteAnalysis> {
  const samples = scrapedContent.map((s) => s.text);
  const schema = await detectSchema(samples);

  // Simulate confidence: real implementation would run more validation
  const confidence = schema.attributeFields.length > 3 ? 0.9 : 0.6;

  // Extract sample entities for preview
  const sampleEntities: Array<{ type: string; attributes: Record<string, unknown> }> = [];
  for (let i = 0; i < Math.min(2, samples.length); i++) {
    try {
      const extracted = await extractAttributes(samples[i], schema, schema.entityTypes[0] || 'item');
      sampleEntities.push({
        type: schema.entityTypes[0] || 'item',
        attributes: extracted.attributes,
      });
    } catch {
      // Skip failed extractions
    }
  }

  return {
    url: urlSamples[0] || 'unknown',
    detectedSchema: schema,
    confidence,
    sampleEntities,
  };
}
