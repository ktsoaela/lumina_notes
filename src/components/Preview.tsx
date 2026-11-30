import React, { useEffect, useMemo, useState } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import Mermaid from './Mermaid';
import PlotlyChart from './PlotlyChart';
import ResponsiveTable from './ResponsiveTable';
import { cn } from '../lib/utils';
import {
  analyzeNoteSize,
  chunkMarkdownForPreview,
  getLargeFilePrefs,
  LARGE_FILE_PREFS_EVENT,
  setLargeFilePrefs,
} from '../lib/largeFile';
import { formatBytes } from '../lib/markdownIO';

interface PreviewProps {
  content: string;
  className?: string;
}

type HastNode = {
  type?: string;
  tagName?: string;
  properties?: { className?: unknown };
  children?: HastNode[];
};

/** Language of a fenced block: <pre><code class="language-x"> → "x". */
function fenceLang(node: HastNode | undefined): string {
  const code = node?.children?.find((c) => c.type === 'element' && c.tagName === 'code');
  const cls = code?.properties?.className;
  const list = Array.isArray(cls) ? cls.map(String) : typeof cls === 'string' ? [cls] : [];
  const hit = list.find((c) => c.startsWith('language-'));
  return hit ? hit.slice('language-'.length) : '';
}

const DIAGRAM_LANGS = new Set(['mermaid', 'plotly']);
const INITIAL_CHUNKS = 3;

const markdownComponents = {
  pre({ node, children }: { node?: unknown; children?: React.ReactNode }) {
    if (DIAGRAM_LANGS.has(fenceLang(node as HastNode))) {
      return <div className="md-diagram">{children}</div>;
    }
    return <pre>{children}</pre>;
  },
  code({
    className: cls,
    children,
    ...props
  }: React.HTMLAttributes<HTMLElement> & { children?: React.ReactNode }) {
    const lang = /language-(\w+)/.exec(cls || '')?.[1] ?? '';
    const text = String(children).replace(/\n$/, '');
    if (lang === 'mermaid') return <Mermaid chart={text} />;
    if (lang === 'plotly') return <PlotlyChart data={text} />;
    return (
      <code className={cls} {...props}>
        {children}
      </code>
    );
  },
  table: ({ children }: { children?: React.ReactNode }) => (
    <ResponsiveTable>{children}</ResponsiveTable>
  ),
  a: ({ children, href }: { children?: React.ReactNode; href?: string }) => (
    <a href={href} target="_blank" rel="noreferrer noopener">
      {children}
    </a>
  ),
};

/**
 * Markdown reader styled after VS Code's preview — see `.md-reader` in index.css.
 * Applies VS Code-style large file optimizations: debounced updates, progressive chunking,
 * and paused live preview for very large notes.
 */
const Preview: React.FC<PreviewProps> = ({ content, className }) => {
  const [largeFileOpts, setLargeFileOpts] = useState<boolean>(
    () => getLargeFilePrefs().largeFileOptimizations
  );
  const [forceRenderOnce, setForceRenderOnce] = useState(false);
  const [visibleChunks, setVisibleChunks] = useState(INITIAL_CHUNKS);

  useEffect(() => {
    const sync = () => setLargeFileOpts(getLargeFilePrefs().largeFileOptimizations);
    window.addEventListener(LARGE_FILE_PREFS_EVENT, sync);
    return () => window.removeEventListener(LARGE_FILE_PREFS_EVENT, sync);
  }, []);

  const analysis = useMemo(
    () => analyzeNoteSize(content, { largeFileOptimizations: largeFileOpts }),
    [content, largeFileOpts]
  );

  // Debounce content updates for large notes so typing stays responsive.
  const [renderedContent, setRenderedContent] = useState(content);
  useEffect(() => {
    if (analysis.previewDebounceMs <= 0) {
      setRenderedContent(content);
      return;
    }
    const timer = window.setTimeout(() => setRenderedContent(content), analysis.previewDebounceMs);
    return () => window.clearTimeout(timer);
  }, [content, analysis.previewDebounceMs]);

  useEffect(() => {
    setVisibleChunks(INITIAL_CHUNKS);
    setForceRenderOnce(false);
  }, [analysis.tier]);

  const chunks = useMemo(() => {
    if (!analysis.chunkPreview) return [renderedContent];
    return chunkMarkdownForPreview(renderedContent);
  }, [renderedContent, analysis.chunkPreview]);

  if (analysis.pauseLivePreview && !forceRenderOnce) {
    return (
      <div className={cn('md-reader flex h-full items-center justify-center p-8', className)}>
        <div className="max-w-md rounded-xl border border-[var(--app-border)] bg-[var(--app-surface)] p-6 text-center shadow-sm">
          <h3 className="text-base font-semibold text-[var(--app-fg)]">
            Live preview paused for large note
          </h3>
          <p className="mt-2 text-sm text-[var(--app-muted)]">
            This note is {formatBytes(analysis.bytes)} ({analysis.lines.toLocaleString()} lines).
            Live Markdown rendering is paused automatically to keep the editor responsive.
          </p>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => setForceRenderOnce(true)}
              className="studio-btn"
            >
              Render preview
            </button>
            <button
              type="button"
              onClick={() => {
                setLargeFileOpts(false);
                setLargeFilePrefs({ largeFileOptimizations: false });
              }}
              className="studio-btn"
            >
              Always render large notes
            </button>
          </div>
        </div>
      </div>
    );
  }

  const shownChunks = analysis.chunkPreview ? chunks.slice(0, visibleChunks) : chunks;
  const remaining = chunks.length - shownChunks.length;

  return (
    <div className={cn('md-reader h-full overflow-y-auto', className)}>
      <div className="md-reader-body">
        {shownChunks.map((chunk, idx) => (
          <Markdown key={idx} remarkPlugins={[remarkGfm]} components={markdownComponents}>
            {chunk}
          </Markdown>
        ))}

        {remaining > 0 && (
          <div className="my-6 flex flex-wrap items-center justify-center gap-3 rounded-lg border border-[var(--app-border)] bg-[var(--app-surface)] px-4 py-3 text-xs text-[var(--app-muted)]">
            <span>
              Showing {shownChunks.length} of {chunks.length} sections ({formatBytes(analysis.bytes)})
            </span>
            <button
              type="button"
              onClick={() => setVisibleChunks((n) => Math.min(chunks.length, n + 4))}
              className="studio-btn"
            >
              Load more
            </button>
            <button
              type="button"
              onClick={() => setVisibleChunks(chunks.length)}
              className="studio-btn"
            >
              Show all
            </button>
          </div>
        )}
      </div>
    </div>
  );
};

export default Preview;
