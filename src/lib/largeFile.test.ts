import { describe, expect, it } from 'vitest';
import {
  analyzeNoteSize,
  chunkMarkdownForPreview,
  countLinesFast,
  countWordsFast,
  DEFAULT_LARGE_FILE_THRESHOLDS,
  estimateUtf8Bytes,
  splitMarkdownByHeadings,
} from './largeFile';

describe('largeFile metrics', () => {
  it('counts lines accurately without split allocations', () => {
    expect(countLinesFast('')).toBe(0);
    expect(countLinesFast('one line')).toBe(1);
    expect(countLinesFast('a\nb\nc')).toBe(3);
    expect(countLinesFast('a\nb\n')).toBe(3);
  });

  it('counts words accurately across whitespace variants', () => {
    expect(countWordsFast('')).toBe(0);
    expect(countWordsFast('   \n\t  ')).toBe(0);
    expect(countWordsFast('hello   world\nfrom\tlumina')).toBe(4);
  });

  it('estimates UTF-8 bytes for ASCII and multibyte characters', () => {
    expect(estimateUtf8Bytes('')).toBe(0);
    expect(estimateUtf8Bytes('abc')).toBe(3);
    expect(estimateUtf8Bytes('é')).toBe(2);
    expect(estimateUtf8Bytes('🚀')).toBe(4);
  });
});

describe('analyzeNoteSize (VS Code-style thresholds)', () => {
  it('classifies small notes as normal with full features enabled', () => {
    const res = analyzeNoteSize('# Hello\n\nShort note.');
    expect(res.tier).toBe('normal');
    expect(res.optimizationsActive).toBe(false);
    expect(res.disableSpellCheck).toBe(false);
    expect(res.pauseLivePreview).toBe(false);
    expect(res.chunkPreview).toBe(false);
    expect(res.previewDebounceMs).toBe(0);
  });

  it('enables optimizations when byte threshold is exceeded', () => {
    const big = 'a'.repeat(DEFAULT_LARGE_FILE_THRESHOLDS.optimizeBytes + 10);
    const res = analyzeNoteSize(big);
    expect(res.tier).toBe('optimized');
    expect(res.optimizationsActive).toBe(true);
    expect(res.disableSpellCheck).toBe(true);
    expect(res.pauseLivePreview).toBe(false);
    expect(res.chunkPreview).toBe(true);
    expect(res.previewDebounceMs).toBeGreaterThan(0);
  });

  it('enables optimizations when line threshold is exceeded even for small bytes', () => {
    const manyLines = '\n'.repeat(DEFAULT_LARGE_FILE_THRESHOLDS.optimizeLines);
    const res = analyzeNoteSize(manyLines);
    expect(res.tier).toBe('optimized');
    expect(res.optimizationsActive).toBe(true);
  });

  it('pauses live preview when very-large byte threshold is exceeded', () => {
    const huge = 'x'.repeat(DEFAULT_LARGE_FILE_THRESHOLDS.pausePreviewBytes + 1);
    const res = analyzeNoteSize(huge);
    expect(res.tier).toBe('very-large');
    expect(res.pauseLivePreview).toBe(true);
    expect(res.disableSpellCheck).toBe(true);
    expect(res.chunkPreview).toBe(true);
  });

  it('respects largeFileOptimizations: false override (like VS Code setting)', () => {
    const huge = 'x'.repeat(DEFAULT_LARGE_FILE_THRESHOLDS.pausePreviewBytes + 1);
    const res = analyzeNoteSize(huge, { largeFileOptimizations: false });
    expect(res.tier).toBe('very-large');
    expect(res.optimizationsActive).toBe(false);
    expect(res.disableSpellCheck).toBe(false);
    expect(res.pauseLivePreview).toBe(false);
    expect(res.chunkPreview).toBe(false);
    expect(res.previewDebounceMs).toBe(0);
  });
});

describe('chunkMarkdownForPreview', () => {
  it('returns single chunk when under limit', () => {
    expect(chunkMarkdownForPreview('# Small\n\nBody', 1000)).toEqual(['# Small\n\nBody']);
  });

  it('splits on blank lines without breaking inside fenced code blocks', () => {
    const fence = '```ts\nconst a = 1;\n\nconst b = 2;\n```\n';
    const doc = `${'para1 '.repeat(20)}\n\n${fence}\n${'para2 '.repeat(20)}\n`;
    const chunks = chunkMarkdownForPreview(doc, 100);
    expect(chunks.length).toBeGreaterThan(1);
    // Rejoined text is lossless
    expect(chunks.join('')).toBe(doc);
    // Every chunk has balanced ``` fences
    for (const chunk of chunks) {
      const fences = chunk.match(/^```/gm) ?? [];
      expect(fences.length % 2).toBe(0);
    }
  });
});

describe('splitMarkdownByHeadings', () => {
  it('splits into multiple pages on # and ## headings while ignoring # inside code fences', () => {
    const md = [
      '# Intro',
      'Welcome text.',
      '```bash',
      '# Not a heading',
      'echo hi',
      '```',
      '## Architecture',
      'Details here.',
      '## Operations',
      'Runbook here.',
    ].join('\n');

    const pages = splitMarkdownByHeadings(md);
    expect(pages).toHaveLength(3);
    expect(pages[0].title).toBe('Intro');
    expect(pages[0].content).toContain('# Not a heading');
    expect(pages[1].title).toBe('Architecture');
    expect(pages[1].content).toBe('Details here.');
    expect(pages[2].title).toBe('Operations');
    expect(pages[2].content).toBe('Runbook here.');
  });

  it('subdivides oversized sections so every page stays within maxPageChars', () => {
    const bigBody = Array.from({ length: 10 }, (_, i) => `Paragraph ${i} ${'z'.repeat(80)}`).join('\n\n');
    const md = `# Huge Chapter\n\n${bigBody}`;
    const pages = splitMarkdownByHeadings(md, { maxPageChars: 250 });
    expect(pages.length).toBeGreaterThan(1);
    for (const p of pages) {
      expect(p.content.length).toBeLessThanOrEqual(250);
      expect(p.title).toMatch(/^Huge Chapter \(Part \d+\)$/);
    }
  });
});
