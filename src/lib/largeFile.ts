/**
 * VS Code-inspired large Markdown file handling:
 * - Tiered size/line thresholds to keep editing & previewing responsive
 * - Fast O(n) zero-allocation word & line counting
 * - Fence-aware preview chunking & heading-based import splitting
 * - Persisted user override (`largeFileOptimizations`, like VS Code's `editor.largeFileOptimizations`)
 */

export type NoteSizeTier = 'normal' | 'optimized' | 'very-large';

export interface LargeFileThresholds {
  /** Enable editor/preview optimizations above this byte size (default 200 KB). */
  optimizeBytes: number;
  /** Enable editor/preview optimizations above this line count (default 5,000 lines). */
  optimizeLines: number;
  /** Pause live preview above this byte size (default 2 MB). */
  pausePreviewBytes: number;
  /** Pause live preview above this line count (default 50,000 lines). */
  pausePreviewLines: number;
  /** Prompt to confirm or split when importing a .md file above this size (default 5 MB). */
  confirmImportBytes: number;
  /** Maximum single-page character limit aligned with backend/validation (default 20 MB). */
  maxPageChars: number;
}

export const DEFAULT_LARGE_FILE_THRESHOLDS: LargeFileThresholds = {
  optimizeBytes: 200 * 1024,
  optimizeLines: 5_000,
  pausePreviewBytes: 2 * 1024 * 1024,
  pausePreviewLines: 50_000,
  confirmImportBytes: 5 * 1024 * 1024,
  maxPageChars: 20_000_000,
};

export interface LargeFilePrefs {
  /** Mirrors VS Code's `editor.largeFileOptimizations` (default true). */
  largeFileOptimizations: boolean;
}

export const DEFAULT_LARGE_FILE_PREFS: LargeFilePrefs = {
  largeFileOptimizations: true,
};

const PREFS_KEY = 'lumina_large_file_prefs';
export const LARGE_FILE_PREFS_EVENT = 'lumina-large-file-prefs';

export function getLargeFilePrefs(): LargeFilePrefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return { ...DEFAULT_LARGE_FILE_PREFS };
    const parsed = JSON.parse(raw) as Partial<LargeFilePrefs>;
    return {
      largeFileOptimizations:
        typeof parsed.largeFileOptimizations === 'boolean'
          ? parsed.largeFileOptimizations
          : DEFAULT_LARGE_FILE_PREFS.largeFileOptimizations,
    };
  } catch {
    return { ...DEFAULT_LARGE_FILE_PREFS };
  }
}

export function setLargeFilePrefs(prefs: LargeFilePrefs): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    /* ignore storage errors */
  }
  try {
    window.dispatchEvent(new Event(LARGE_FILE_PREFS_EVENT));
  } catch {
    /* ignore in non-browser environments */
  }
}

export interface NoteSizeAnalysis {
  chars: number;
  bytes: number;
  lines: number;
  tier: NoteSizeTier;
  optimizationsActive: boolean;
  disableSpellCheck: boolean;
  pauseLivePreview: boolean;
  previewDebounceMs: number;
  chunkPreview: boolean;
}

/** Fast O(n) line count without allocating a split array. */
export function countLinesFast(text: string): number {
  if (!text) return 0;
  let lines = 1;
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) lines += 1;
  }
  return lines;
}

/** Fast O(n) zero-allocation word count. */
export function countWordsFast(text: string): number {
  let words = 0;
  let inWord = false;
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i);
    const isSpace =
      c === 32 || c === 9 || c === 10 || c === 13 || c === 12 || c === 11 || c === 160;
    if (isSpace) {
      inWord = false;
    } else if (!inWord) {
      inWord = true;
      words += 1;
    }
  }
  return words;
}

/** Estimate UTF-8 byte length without allocating an encoded buffer for huge strings. */
export function estimateUtf8Bytes(text: string): number {
  if (!text) return 0;
  // Fast path: TextEncoder is native C++ in V8/Node for reasonable sizes
  if (text.length <= 512_000 && typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text).byteLength;
  }
  let bytes = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff) {
      // Surrogate pair → 4 UTF-8 bytes
      bytes += 4;
      i += 1;
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

export function analyzeNoteSize(
  content: string,
  options?: {
    largeFileOptimizations?: boolean;
    thresholds?: Partial<LargeFileThresholds>;
  }
): NoteSizeAnalysis {
  const thresholds: LargeFileThresholds = {
    ...DEFAULT_LARGE_FILE_THRESHOLDS,
    ...(options?.thresholds ?? {}),
  };
  const optimizationsEnabled = options?.largeFileOptimizations ?? true;
  const chars = content.length;
  const bytes = estimateUtf8Bytes(content);
  const lines = countLinesFast(content);

  let tier: NoteSizeTier = 'normal';
  if (bytes >= thresholds.pausePreviewBytes || lines >= thresholds.pausePreviewLines) {
    tier = 'very-large';
  } else if (bytes >= thresholds.optimizeBytes || lines >= thresholds.optimizeLines) {
    tier = 'optimized';
  }

  const optimizationsActive = optimizationsEnabled && tier !== 'normal';

  return {
    chars,
    bytes,
    lines,
    tier,
    optimizationsActive,
    disableSpellCheck: optimizationsActive,
    pauseLivePreview: optimizationsEnabled && tier === 'very-large',
    previewDebounceMs: !optimizationsActive ? 0 : tier === 'very-large' ? 800 : 350,
    chunkPreview: optimizationsActive,
  };
}

/**
 * Split Markdown into renderable chunks at safe block boundaries (blank lines outside
 * fenced code blocks), so Preview can render progressively without freezing.
 */
export function chunkMarkdownForPreview(content: string, maxChunkChars = 40_000): string[] {
  if (!content) return [''];
  if (content.length <= maxChunkChars) return [content];

  const chunks: string[] = [];
  let chunkStart = 0;
  let lastSafeBreak = -1;
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;

  let lineStart = 0;
  const len = content.length;

  while (lineStart < len) {
    let lineEnd = content.indexOf('\n', lineStart);
    if (lineEnd === -1) lineEnd = len;
    const line = content.slice(lineStart, lineEnd).replace(/\r$/, '');
    const trimmed = line.trim();

    const fenceMatch = /^(`{3,}|~{3,})/.exec(trimmed);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      if (!inFence) {
        inFence = true;
        fenceChar = marker[0];
        fenceLen = marker.length;
      } else if (marker[0] === fenceChar && marker.length >= fenceLen && trimmed === marker) {
        inFence = false;
      }
    }

    const nextPos = lineEnd < len ? lineEnd + 1 : len;

    if (!inFence && trimmed === '') {
      lastSafeBreak = nextPos;
    }

    if (nextPos - chunkStart >= maxChunkChars) {
      if (lastSafeBreak > chunkStart) {
        chunks.push(content.slice(chunkStart, lastSafeBreak));
        chunkStart = lastSafeBreak;
        lastSafeBreak = -1;
      } else if (!inFence) {
        chunks.push(content.slice(chunkStart, nextPos));
        chunkStart = nextPos;
        lastSafeBreak = -1;
      }
    }

    lineStart = nextPos;
  }

  if (chunkStart < len) {
    chunks.push(content.slice(chunkStart));
  }

  return chunks;
}

export interface SplitMarkdownPage {
  title: string;
  content: string;
}

/**
 * Split a large Markdown document into multiple pages at top-level `#` or `##` headings
 * (ignoring `#` inside fenced code blocks). If any single section exceeds `maxPageChars`,
 * it is further subdivided on safe block boundaries.
 */
export function splitMarkdownByHeadings(
  raw: string,
  options?: { maxPageChars?: number; fallbackTitle?: string }
): SplitMarkdownPage[] {
  const maxPageChars = options?.maxPageChars ?? DEFAULT_LARGE_FILE_THRESHOLDS.maxPageChars;
  const fallbackTitle = options?.fallbackTitle?.trim() || 'Imported';
  const text = raw.replace(/^\uFEFF/, '').trim();
  if (!text) return [{ title: fallbackTitle, content: '' }];

  const sections: SplitMarkdownPage[] = [];
  const lines = text.split(/\r?\n/);

  let currentTitle = '';
  let currentLines: string[] = [];
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;

  const flush = () => {
    const body = currentLines.join('\n').trim();
    if (!currentTitle && !body) return;
    sections.push({
      title: (currentTitle || fallbackTitle).slice(0, 120),
      content: body,
    });
  };

  for (const line of lines) {
    const trimmed = line.trim();
    const fenceMatch = /^(`{3,}|~{3,})/.exec(trimmed);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      if (!inFence) {
        inFence = true;
        fenceChar = marker[0];
        fenceLen = marker.length;
      } else if (marker[0] === fenceChar && marker.length >= fenceLen && trimmed === marker) {
        inFence = false;
      }
      currentLines.push(line);
      continue;
    }

    if (!inFence) {
      const heading = /^#{1,2}\s+(.+)$/.exec(line);
      if (heading) {
        flush();
        currentTitle = heading[1].trim();
        currentLines = [];
        continue;
      }
    }

    currentLines.push(line);
  }
  flush();

  if (sections.length === 0) {
    sections.push({ title: fallbackTitle.slice(0, 120), content: text });
  }

  // Enforce maxPageChars on every section by chunking oversized sections cleanly.
  const result: SplitMarkdownPage[] = [];
  for (const sec of sections) {
    if (sec.content.length <= maxPageChars) {
      result.push(sec);
    } else {
      const parts = chunkMarkdownForPreview(sec.content, maxPageChars);
      parts.forEach((part, idx) => {
        const suffix = ` (Part ${idx + 1})`;
        const baseTitle = sec.title.slice(0, 120 - suffix.length);
        result.push({
          title: `${baseTitle}${suffix}`,
          content: part.trim(),
        });
      });
    }
  }

  return result;
}
