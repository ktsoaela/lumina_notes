import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Columns3, LayoutGrid } from 'lucide-react';

type TableViewMode = 'auto' | 'table' | 'cards';

const CARD_BREAKPOINT_PX = 520;
const MIN_COLS_FOR_AUTO_CARDS = 3;

/** Recursively extract plain text from a ReactNode for `data-label` attributes. */
export function extractNodeText(node: React.ReactNode): string {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(extractNodeText).join('');
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return extractNodeText(node.props.children);
  }
  return '';
}

/** Pull column header labels from a `<table>`'s React children (`<thead> -> <tr> -> <th>`). */
export function extractTableHeaders(children: React.ReactNode): string[] {
  const headers: string[] = [];
  React.Children.forEach(children, (section) => {
    if (!React.isValidElement<{ children?: React.ReactNode }>(section)) return;
    if (section.type !== 'thead') return;
    React.Children.forEach(section.props.children, (row) => {
      if (!React.isValidElement<{ children?: React.ReactNode }>(row)) return;
      if (row.type !== 'tr') return;
      React.Children.forEach(row.props.children, (cell) => {
        if (!React.isValidElement<{ children?: React.ReactNode }>(cell)) return;
        if (cell.type === 'th' || cell.type === 'td') {
          headers.push(extractNodeText(cell.props.children).trim());
        }
      });
    });
  });
  return headers;
}

/** Attach `data-label` from header titles onto every `<td>` inside `<tbody>`. */
function annotateBodyCells(children: React.ReactNode, headers: string[]): React.ReactNode {
  if (headers.length === 0) return children;
  return React.Children.map(children, (section) => {
    if (!React.isValidElement<{ children?: React.ReactNode }>(section)) return section;
    if (section.type !== 'tbody') return section;
    const rows = React.Children.map(section.props.children, (row) => {
      if (!React.isValidElement<{ children?: React.ReactNode }>(row)) return row;
      if (row.type !== 'tr') return row;
      let colIdx = 0;
      const cells = React.Children.map(row.props.children, (cell) => {
        if (!React.isValidElement<Record<string, unknown>>(cell)) return cell;
        if (cell.type === 'td' || cell.type === 'th') {
          const label = headers[colIdx] ?? '';
          colIdx += 1;
          return React.cloneElement(cell, {
            'data-label': label,
          });
        }
        return cell;
      });
      return React.cloneElement(row, undefined, cells);
    });
    return React.cloneElement(section, undefined, rows);
  });
}

interface ResponsiveTableProps {
  children?: React.ReactNode;
}

/**
 * Responsive Markdown table:
 * - Wide panes: smooth horizontal scroll with edge shadows, sticky header, keyboard-scrollable region.
 * - Narrow panes (< 520px, >= 3 columns): automatically stacks each row into a labeled card.
 * - User can toggle Table / Cards view at any width.
 */
const ResponsiveTable: React.FC<ResponsiveTableProps> = ({ children }) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState<TableViewMode>('auto');
  const [isNarrow, setIsNarrow] = useState(false);
  const [scrollState, setScrollState] = useState({
    overflows: false,
    left: false,
    right: false,
  });

  const headers = useMemo(() => extractTableHeaders(children), [children]);
  const annotatedChildren = useMemo(
    () => annotateBodyCells(children, headers),
    [children, headers]
  );

  const canStack = headers.length >= 2;
  const effectiveMode: 'table' | 'cards' =
    mode === 'cards'
      ? 'cards'
      : mode === 'table'
        ? 'table'
        : isNarrow && headers.length >= MIN_COLS_FOR_AUTO_CARDS
          ? 'cards'
          : 'table';

  const updateMetrics = useCallback(() => {
    const container = containerRef.current;
    if (container) {
      setIsNarrow(container.clientWidth > 0 && container.clientWidth < CARD_BREAKPOINT_PX);
    }
    const scroller = scrollRef.current;
    if (scroller) {
      const maxScroll = scroller.scrollWidth - scroller.clientWidth;
      const overflows = maxScroll > 2;
      setScrollState({
        overflows,
        left: overflows && scroller.scrollLeft > 2,
        right: overflows && scroller.scrollLeft < maxScroll - 2,
      });
    }
  }, []);

  useEffect(() => {
    updateMetrics();
    const container = containerRef.current;
    const scroller = scrollRef.current;
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(updateMetrics);
    if (container) observer.observe(container);
    if (scroller) observer.observe(scroller);
    return () => observer.disconnect();
  }, [updateMetrics, effectiveMode]);

  return (
    <div
      ref={containerRef}
      className="md-table-wrap"
      data-layout={effectiveMode}
      data-scroll-left={scrollState.left ? 'true' : 'false'}
      data-scroll-right={scrollState.right ? 'true' : 'false'}
    >
      {canStack && (
        <div className="md-table-bar" aria-label="Table layout">
          <span className="md-table-hint">
            {effectiveMode === 'table' && scrollState.overflows
              ? 'Scroll horizontally ↔'
              : `${headers.length} columns`}
          </span>
          <div className="md-table-toggle" role="group" aria-label="Switch table view">
            <button
              type="button"
              onClick={() => setMode('table')}
              data-active={effectiveMode === 'table' ? 'true' : 'false'}
              title="Standard scrollable table"
              aria-pressed={effectiveMode === 'table'}
            >
              <Columns3 className="h-3 w-3" aria-hidden />
              <span>Table</span>
            </button>
            <button
              type="button"
              onClick={() => setMode('cards')}
              data-active={effectiveMode === 'cards' ? 'true' : 'false'}
              title="Stacked mobile card view"
              aria-pressed={effectiveMode === 'cards'}
            >
              <LayoutGrid className="h-3 w-3" aria-hidden />
              <span>Cards</span>
            </button>
          </div>
        </div>
      )}
      <div
        ref={scrollRef}
        className="md-table-scroll"
        role="region"
        aria-label={headers.length > 0 ? `Table: ${headers.slice(0, 3).join(', ')}` : 'Data table'}
        tabIndex={effectiveMode === 'table' && scrollState.overflows ? 0 : undefined}
        onScroll={updateMetrics}
      >
        <table>{annotatedChildren}</table>
      </div>
    </div>
  );
};

export default ResponsiveTable;
