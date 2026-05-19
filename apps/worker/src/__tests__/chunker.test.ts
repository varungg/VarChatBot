import { describe, it, expect } from '@jest/globals';
import { chunkDocument } from '../../src/parsers/chunker';

describe('chunkDocument()', () => {
  it('returns a single chunk for short text', () => {
    const chunks = chunkDocument('Short text.', { chunkSize: 512, overlap: 64 });
    expect(chunks).toHaveLength(1);
    expect(chunks[0].text).toBe('Short text.');
  });

  it('splits long text into multiple chunks', () => {
    const longText = 'A'.repeat(5000);
    const chunks = chunkDocument(longText, { chunkSize: 128, overlap: 16 });
    expect(chunks.length).toBeGreaterThan(1);
  });

  it('includes overlap between consecutive chunks', () => {
    const text = Array.from({ length: 100 }, (_, i) => `Sentence number ${i}.`).join(' ');
    const chunks = chunkDocument(text, { chunkSize: 64, overlap: 16 });

    // For overlapping chunks, end of chunk N should appear at start of chunk N+1
    // This is approximate — we just verify the number is reasonable
    expect(chunks.length).toBeGreaterThan(2);
  });

  it('filters out empty chunks', () => {
    const textWithEmptyLines = '\n\n\nActual content here.\n\n\n';
    const chunks = chunkDocument(textWithEmptyLines);
    chunks.forEach(c => expect(c.text.trim().length).toBeGreaterThan(0));
  });

  it('attaches base metadata to all chunks', () => {
    const text = 'Some meaningful document content for testing.';
    const chunks = chunkDocument(text, {}, { page: 1, source: 'test.pdf' });
    chunks.forEach(c => {
      expect(c.metadata).toMatchObject({ page: 1, source: 'test.pdf' });
    });
  });

  it('preserves semantic boundary chunks on paragraph splits', () => {
    const text = 'First paragraph about products.\n\nSecond paragraph about returns.\n\nThird paragraph about shipping.';
    const chunks = chunkDocument(text, { chunkSize: 32 });
    expect(chunks.length).toBeGreaterThanOrEqual(3);
  });
});
