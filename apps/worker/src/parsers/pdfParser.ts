import pdfParse from 'pdf-parse';
import type { RawChunk } from '@chatbot/shared';
import { chunkDocument } from './chunker.js';

/**
 * Extracts text from a PDF buffer, then chunks it.
 * Preserves page metadata for source attribution.
 */
export async function parsePdf(buffer: Buffer): Promise<RawChunk[]> {
  const data = await pdfParse(buffer);
  const allChunks: RawChunk[] = [];

  // pdf-parse gives us text split by page via a custom render
  const pageTexts = data.text.split('\f'); // Form-feed character separates pages

  for (let pageNum = 0; pageNum < pageTexts.length; pageNum++) {
    const pageText = pageTexts[pageNum].trim();
    if (!pageText) continue;

    const chunks = chunkDocument(pageText, {
      chunkSize: 512,
      overlap: 64,
      strategy: 'recursive',
    }, {
      page: pageNum + 1,
      totalPages: data.numpages,
    });

    allChunks.push(...chunks);
  }

  return allChunks;
}
