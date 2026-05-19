import type { RawChunk } from '@chatbot/shared';

interface ChunkOptions {
  chunkSize?: number;    // tokens (approximate: 1 token ≈ 4 chars)
  overlap?: number;      // token overlap between chunks
  strategy?: 'recursive' | 'sentence' | 'fixed';
}

const AVG_CHARS_PER_TOKEN = 4;

function toChars(tokens: number) {
  return tokens * AVG_CHARS_PER_TOKEN;
}

/**
 * Recursive character splitter — tries to split on semantic boundaries:
 * paragraph → sentence → word → character
 */
export function chunkDocument(
  text: string,
  options: ChunkOptions = {},
  baseMetadata: Record<string, unknown> = {}
): RawChunk[] {
  const {
    chunkSize = 512,
    overlap = 64,
    strategy = 'recursive',
  } = options;

  const maxChars = toChars(chunkSize);
  const overlapChars = toChars(overlap);

  if (strategy === 'sentence') {
    return chunkBySentence(text, maxChars, overlapChars, baseMetadata);
  }

  return chunkRecursive(text, maxChars, overlapChars, baseMetadata);
}

function chunkRecursive(
  text: string,
  maxChars: number,
  overlapChars: number,
  metadata: Record<string, unknown>
): RawChunk[] {
  const separators = ['\n\n', '\n', '. ', ' ', ''];
  const chunks: RawChunk[] = [];

  // Clean up extra whitespace
  const cleaned = text.replace(/\r\n/g, '\n').replace(/[ \t]+/g, ' ').trim();

  if (cleaned.length <= maxChars) {
    if (cleaned.length > 10) {
      chunks.push({ text: cleaned, metadata });
    }
    return chunks;
  }

  // Find the best separator
  for (const sep of separators) {
    const parts = sep ? cleaned.split(sep) : [cleaned];
    if (parts.length <= 1 && sep !== '') continue;

    let currentChunk = '';
    let chunkIndex = 0;

    for (const part of parts) {
      const candidate = currentChunk
        ? `${currentChunk}${sep}${part}`
        : part;

      if (candidate.length <= maxChars) {
        currentChunk = candidate;
      } else {
        if (currentChunk.trim().length > 10) {
          chunks.push({
            text: currentChunk.trim(),
            metadata: { ...metadata, chunkIndex: chunkIndex++ },
          });
        }
        // Start new chunk with overlap
        const overlapText = currentChunk.slice(-overlapChars);
        currentChunk = overlapText ? `${overlapText}${sep}${part}` : part;
      }
    }

    if (currentChunk.trim().length > 10) {
      chunks.push({
        text: currentChunk.trim(),
        metadata: { ...metadata, chunkIndex: chunkIndex++ },
      });
    }

    if (chunks.length > 0) return chunks;
  }

  // Fallback: brute-force split with overlap
  for (let i = 0; i < cleaned.length; i += maxChars - overlapChars) {
    const slice = cleaned.slice(i, i + maxChars);
    if (slice.trim().length > 10) {
      chunks.push({ text: slice.trim(), metadata: { ...metadata, chunkIndex: i } });
    }
  }

  return chunks;
}

function chunkBySentence(
  text: string,
  maxChars: number,
  overlapChars: number,
  metadata: Record<string, unknown>
): RawChunk[] {
  const sentences = text.match(/[^.!?]+[.!?]+/g) ?? [text];
  const chunks: RawChunk[] = [];
  let buffer = '';
  let chunkIndex = 0;

  for (const sentence of sentences) {
    if ((buffer + sentence).length > maxChars) {
      if (buffer.trim()) {
        chunks.push({ text: buffer.trim(), metadata: { ...metadata, chunkIndex: chunkIndex++ } });
      }
      buffer = buffer.slice(-overlapChars) + sentence;
    } else {
      buffer += sentence;
    }
  }

  if (buffer.trim()) {
    chunks.push({ text: buffer.trim(), metadata: { ...metadata, chunkIndex: chunkIndex++ } });
  }

  return chunks;
}
