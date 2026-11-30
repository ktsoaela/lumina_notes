import { splitMarkdownByHeadings } from './largeFile';
import { LIMITS } from './validation';

export interface IncomingMarkdownFile {
  /** Path relative to the imported folder root (e.g. "Guides/setup.md") or just filename. */
  relativePath: string;
  /** File basename (e.g. "setup.md"). */
  name: string;
  /** UTF-8 file text. */
  content: string;
}

export interface PlannedMarkdownPage {
  title: string;
  content: string;
}

export interface PlannedMarkdownChapter {
  title: string;
  pages: PlannedMarkdownPage[];
}

export interface PlannedMarkdownBook {
  bookTitle: string;
  chapters: PlannedMarkdownChapter[];
  totalFiles: number;
  totalPages: number;
}

const MD_EXT_RE = /\.(md|markdown)$/i;

export function isMarkdownFileName(name: string): boolean {
  return MD_EXT_RE.test(name.trim());
}

/** Reject hidden dot-files/dot-folders (e.g. .git, .obsidian) and node_modules. */
export function shouldSkipPath(relativePath: string): boolean {
  const segments = relativePath
    .replace(/\\/g, '/')
    .split('/')
    .map((s) => s.trim())
    .filter(Boolean);
  return segments.some((seg) => seg.startsWith('.') || seg === 'node_modules');
}

export function derivePageTitle(fileName: string, content: string): string {
  const stem = fileName.replace(MD_EXT_RE, '').trim();
  if (stem) return stem.slice(0, LIMITS.entityTitleMax);
  const heading = /^#\s+(.+)$/m.exec(content.replace(/^\uFEFF/, ''));
  if (heading && heading[1].trim()) {
    return heading[1].trim().slice(0, LIMITS.entityTitleMax);
  }
  return 'Untitled';
}

export function resolveMarkdownTarget(
  file: IncomingMarkdownFile,
  rootFolderName?: string | null
): { bookTitle: string; chapterTitle: string; pageTitle: string } {
  const normalized = file.relativePath.replace(/\\/g, '/').replace(/^\/+/, '');
  const parts = normalized.split('/').filter(Boolean);
  const dirParts = parts.length > 1 ? parts.slice(0, -1) : [];

  const root = rootFolderName?.trim();
  const bookTitle = (root || 'Imported').slice(0, LIMITS.entityTitleMax);
  const chapterTitle = root
    ? (dirParts.length > 0 ? dirParts.join(' / ') : 'General').slice(0, LIMITS.entityTitleMax)
    : 'Markdown';
  const pageTitle = derivePageTitle(file.name || parts[parts.length - 1] || '', file.content);

  return { bookTitle, chapterTitle, pageTitle };
}

/**
 * Group incoming Markdown files into a single Book -> Chapters -> Pages plan.
 * Files exceeding `LIMITS.pageContentMax` are automatically split by headings.
 */
export function planMarkdownImport(
  files: IncomingMarkdownFile[],
  rootFolderName?: string | null
): PlannedMarkdownBook | null {
  const valid = files
    .filter((f) => isMarkdownFileName(f.name || f.relativePath))
    .filter((f) => !shouldSkipPath(f.relativePath || f.name))
    .sort((a, b) => (a.relativePath || a.name).localeCompare(b.relativePath || b.name));

  if (valid.length === 0) return null;

  const bookTitle = (rootFolderName?.trim() || 'Imported').slice(0, LIMITS.entityTitleMax);
  const chapterMap = new Map<string, PlannedMarkdownPage[]>();
  let totalPages = 0;

  for (const file of valid) {
    const { chapterTitle, pageTitle } = resolveMarkdownTarget(file, rootFolderName);
    const cleaned = file.content.replace(/^\uFEFF/, '');
    const pages: PlannedMarkdownPage[] =
      cleaned.length > LIMITS.pageContentMax
        ? splitMarkdownByHeadings(cleaned, {
            maxPageChars: LIMITS.pageContentMax,
            fallbackTitle: pageTitle,
          })
        : [{ title: pageTitle, content: cleaned }];

    let bucket = chapterMap.get(chapterTitle);
    if (!bucket) {
      bucket = [];
      chapterMap.set(chapterTitle, bucket);
    }
    bucket.push(...pages);
    totalPages += pages.length;
  }

  // Keep "General" first when present, then alphabetical chapters.
  const chapters: PlannedMarkdownChapter[] = Array.from(chapterMap.entries())
    .sort(([a], [b]) => {
      if (a === 'General' && b !== 'General') return -1;
      if (b === 'General' && a !== 'General') return 1;
      return a.localeCompare(b);
    })
    .map(([title, pages]) => ({ title, pages }));

  return {
    bookTitle,
    chapters,
    totalFiles: valid.length,
    totalPages,
  };
}

/**
 * Read a browser `<input type="file" webkitdirectory />` FileList into
 * `{ rootFolderName, files }`, stripping the shared top-level folder segment.
 */
export async function readBrowserFolderFiles(
  fileList: FileList | File[]
): Promise<{ rootFolderName: string; files: IncomingMarkdownFile[] }> {
  const list = Array.from(fileList);
  let rootFolderName = 'Imported';
  const mdFiles: { file: File; rel: string }[] = [];

  for (const file of list) {
    const rawRel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
    const normalized = rawRel.replace(/\\/g, '/').replace(/^\/+/, '');
    const parts = normalized.split('/').filter(Boolean);
    if (parts.length > 1 && rootFolderName === 'Imported') {
      rootFolderName = parts[0];
    }
    const innerRel = parts.length > 1 ? parts.slice(1).join('/') : file.name;
    if (!isMarkdownFileName(file.name)) continue;
    if (shouldSkipPath(innerRel)) continue;
    mdFiles.push({ file, rel: innerRel });
  }

  const files = await Promise.all(
    mdFiles.map(async ({ file, rel }) => ({
      relativePath: rel,
      name: file.name,
      content: await file.text(),
    }))
  );

  return { rootFolderName, files };
}
