import React, { useEffect, useMemo, useRef, useState } from 'react';
import { cn } from '../lib/utils';
import {
  analyzeNoteSize,
  countWordsFast,
  getLargeFilePrefs,
  LARGE_FILE_PREFS_EVENT,
  setLargeFilePrefs,
} from '../lib/largeFile';
import { formatBytes } from '../lib/markdownIO';

interface EditorProps {
  value: string;
  onChange: (value: string) => void;
  className?: string;
  /** 0–1 pacing signal for breathing arcs */
  onBreathChange?: (breath: number) => void;
}

type AssistPos = { x: number; y: number; text: string };

const assistActions: { id: string; label: string; apply: (s: string) => string }[] = [
  {
    id: 'soften',
    label: 'Softer',
    apply: (s) => s.replace(/\b(must|should|need to)\b/gi, 'might').replace(/!+/g, '.'),
  },
  {
    id: 'clear',
    label: 'Clearer',
    apply: (s) => s.replace(/\s+/g, ' ').trim(),
  },
  {
    id: 'focus',
    label: 'Shorter',
    apply: (s) => {
      const parts = s.split(/([.!?]+\s*)/);
      return (parts[0] || s).trim();
    },
  },
];

const Editor: React.FC<EditorProps> = ({ value, onChange, className, onBreathChange }) => {
  const taRef = useRef<HTMLTextAreaElement>(null);
  const stamps = useRef<number[]>([]);
  const [assist, setAssist] = useState<AssistPos | null>(null);
  const [largeFileOpts, setLargeFileOpts] = useState<boolean>(
    () => getLargeFilePrefs().largeFileOptimizations
  );

  useEffect(() => {
    const sync = () => setLargeFileOpts(getLargeFilePrefs().largeFileOptimizations);
    window.addEventListener(LARGE_FILE_PREFS_EVENT, sync);
    return () => window.removeEventListener(LARGE_FILE_PREFS_EVENT, sync);
  }, []);

  const analysis = useMemo(
    () => analyzeNoteSize(value, { largeFileOptimizations: largeFileOpts }),
    [value, largeFileOpts]
  );

  const [words, setWords] = useState(() => countWordsFast(value));
  useEffect(() => {
    if (!analysis.optimizationsActive) {
      setWords(countWordsFast(value));
      return;
    }
    const timer = window.setTimeout(() => setWords(countWordsFast(value)), 400);
    return () => window.clearTimeout(timer);
  }, [value, analysis.optimizationsActive]);

  useEffect(() => {
    if (!onBreathChange) return;
    const id = window.setInterval(() => {
      const now = Date.now();
      stamps.current = stamps.current.filter((t) => now - t < 4000);
      const rate = stamps.current.length / 4; // keystrokes / sec
      const breath = Math.min(1, Math.max(0.15, rate / 6));
      onBreathChange(breath);
    }, 200);
    return () => window.clearInterval(id);
  }, [onBreathChange]);

  const replaceSelection = (next: string) => {
    const el = taRef.current;
    if (!el) return;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    if (start === end) return;
    const merged = value.slice(0, start) + next + value.slice(end);
    onChange(merged);
    setAssist(null);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start, start + next.length);
    });
  };

  const toggleLargeFileOpts = () => {
    const next = !largeFileOpts;
    setLargeFileOpts(next);
    setLargeFilePrefs({ largeFileOptimizations: next });
  };

  return (
    <div className={cn('relative flex h-full flex-col bg-transparent', className)}>
      {analysis.tier !== 'normal' && (
        <div
          className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--app-border)]/60 bg-[var(--sage)]/25 px-4 py-1.5 text-xs text-[var(--app-muted)]"
          role="status"
        >
          <span>
            {analysis.optimizationsActive
              ? `Large note optimizations active (${formatBytes(analysis.bytes)}, ${analysis.lines.toLocaleString()} lines)`
              : `Large note (${formatBytes(analysis.bytes)}, ${analysis.lines.toLocaleString()} lines) — optimizations disabled`}
          </span>
          <button
            type="button"
            onClick={toggleLargeFileOpts}
            className="underline decoration-[var(--app-border)] underline-offset-2 hover:text-[var(--app-fg)]"
          >
            {analysis.optimizationsActive ? 'Enable full features' : 'Re-enable optimizations'}
          </button>
        </div>
      )}

      <textarea
        ref={taRef}
        className={cn(
          'min-h-0 flex-1 resize-none border-0 bg-transparent px-6 py-6 sm:px-10 sm:py-8',
          'leading-[1.8] text-[var(--reader-color,var(--app-fg))]',
          '[font-family:var(--reader-font)] [font-size:var(--reader-size)]',
          'placeholder:text-[var(--app-muted)]/40 focus:outline-none',
          'tracking-[0.01em]'
        )}
        value={value}
        onChange={(e) => {
          stamps.current.push(Date.now());
          onChange(e.target.value);
        }}
        onSelect={() => {
          if (analysis.optimizationsActive) {
            setAssist(null);
            return;
          }
          const el = taRef.current;
          if (!el) return;
          const start = el.selectionStart;
          const end = el.selectionEnd;
          if (end - start < 2 || end - start > 80) {
            setAssist(null);
            return;
          }
          const text = value.slice(start, end);
          if (!text.trim()) {
            setAssist(null);
            return;
          }
          const rect = el.getBoundingClientRect();
          setAssist({
            x: Math.min(rect.width - 200, Math.max(16, rect.width * 0.35)),
            y: 72,
            text,
          });
        }}
        onBlur={() => {
          window.setTimeout(() => setAssist(null), 180);
        }}
        placeholder="Begin typing / speak thought…"
        spellCheck={!analysis.disableSpellCheck}
        aria-label="Page content"
      />

      {assist ? (
        <div
          className="radial-assist"
          style={{ left: assist.x, top: assist.y }}
          onMouseDown={(e) => e.preventDefault()}
        >
          {assistActions.map((a) => (
            <button
              key={a.id}
              type="button"
              onClick={() => replaceSelection(a.apply(assist.text))}
            >
              {a.label}
            </button>
          ))}
        </div>
      ) : null}

      <div className="flex items-center justify-between border-t border-[var(--app-border)]/50 px-5 py-2 text-[10px] font-medium uppercase tracking-[0.18em] text-[var(--app-muted)]">
        <span>Quiet spine</span>
        <div className="flex gap-4 normal-case tracking-normal">
          <span>{analysis.lines.toLocaleString()} lines</span>
          <span>{value.length.toLocaleString()} chars</span>
          <span>{words.toLocaleString()} words</span>
        </div>
      </div>
    </div>
  );
};

export default Editor;
