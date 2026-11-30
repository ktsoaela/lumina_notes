import React from 'react';
import {
  BookOpen,
  ChevronRight,
  ChevronDown,
  Plus,
  FileText,
  Bookmark,
  Trash2,
  Pencil,
  Archive,
  FolderInput,
  GripVertical,
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { Notebook, Section, Page } from '../types';
import { cn } from '../lib/utils';
import { virtualWindow } from '../lib/virtualWindow';
import {
  displayBookTitle,
  displayPageTitle,
  displaySectionTitle,
} from '../lib/displayTitle';
import type { DragItem } from '../lib/moveItems';

/** Drag-and-drop + “Move to…” wiring shared by every row in the tree. */
type MoveCtx = {
  drag: DragItem | null;
  setDrag: (d: DragItem | null) => void;
  onMovePage?: (pageId: string, toSectionId: string) => void;
  onMoveSection?: (sectionId: string, toNotebookId: string) => void;
  onRequestMove?: (item: DragItem, label: string) => void;
};
const MoveContext = React.createContext<MoveCtx>({ drag: null, setDrag: () => {} });

const DRAG_MIME = 'application/x-lumina-item';

/** Drop-target state for a row: highlights while a compatible item hovers. */
function useDropTarget(accepts: (d: DragItem) => boolean, onDrop: (d: DragItem) => void) {
  const { drag, setDrag } = React.useContext(MoveContext);
  const [over, setOver] = React.useState(false);
  const ok = !!drag && accepts(drag);
  const handlers = {
    onDragOver: (e: React.DragEvent) => {
      if (!ok) return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = 'move';
      if (!over) setOver(true);
    },
    onDragLeave: (e: React.DragEvent) => {
      if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
      setOver(false);
    },
    onDrop: (e: React.DragEvent) => {
      setOver(false);
      if (!ok || !drag) return;
      e.preventDefault();
      e.stopPropagation();
      onDrop(drag);
      setDrag(null);
    },
  };
  return { over: over && ok, handlers };
}

function useDragSource(item: DragItem) {
  const { setDrag } = React.useContext(MoveContext);
  return {
    draggable: true,
    onDragStart: (e: React.DragEvent) => {
      e.stopPropagation();
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData(DRAG_MIME, JSON.stringify(item));
      e.dataTransfer.setData('text/plain', item.id);
      setDrag(item);
    },
    onDragEnd: () => setDrag(null),
  };
}

const dropRing =
  'ring-2 ring-[var(--spine)] ring-offset-1 ring-offset-[var(--app-surface)] bg-[color-mix(in_srgb,var(--spine)_10%,transparent)]';

const NOTEBOOK_ROW_H = 44;

type EditTarget =
  | { kind: 'notebook'; id: string }
  | { kind: 'section'; notebookId: string; id: string }
  | { kind: 'page'; sectionId: string; id: string };

interface SidebarProps {
  notebooks: Notebook[];
  activeNotebookId: string | null;
  activeSectionId: string | null;
  activePageId: string | null;
  secondaryPageId: string | null;
  dualPageOpen: boolean;
  onSelectNotebook: (id: string) => void;
  onSelectSection: (id: string) => void;
  onSelectPage: (id: string, asSecondary?: boolean) => void;
  onAddNotebook: () => void;
  onAddSection: (notebookId: string) => void;
  onAddPage: (sectionId: string) => void;
  onArchiveNotebook: (id: string) => void;
  onDeleteSection: (notebookId: string, sectionId: string) => void;
  onDeletePage: (sectionId: string, pageId: string) => void;
  onRenameNotebook: (id: string, name: string) => void;
  onRenameSection: (notebookId: string, sectionId: string, name: string) => void;
  onRenamePage: (sectionId: string, pageId: string, title: string) => void;
  /** Drop a page onto a chapter (drag-and-drop). */
  onMovePage?: (pageId: string, toSectionId: string) => void;
  /** Drop a chapter onto a book (drag-and-drop). */
  onMoveSection?: (sectionId: string, toNotebookId: string) => void;
  /** Open the “Move to…” picker (works across bookshelves, and on touch). */
  onRequestMove?: (item: DragItem, label: string) => void;
}

const Sidebar: React.FC<SidebarProps> = ({
  notebooks,
  activeNotebookId,
  activeSectionId,
  activePageId,
  secondaryPageId,
  dualPageOpen,
  onSelectNotebook,
  onSelectSection,
  onSelectPage,
  onAddNotebook,
  onAddSection,
  onAddPage,
  onArchiveNotebook,
  onDeleteSection,
  onDeletePage,
  onRenameNotebook,
  onRenameSection,
  onRenamePage,
  onMovePage,
  onMoveSection,
  onRequestMove,
}) => {
  const [drag, setDrag] = React.useState<DragItem | null>(null);
  const moveCtx = React.useMemo<MoveCtx>(
    () => ({ drag, setDrag, onMovePage, onMoveSection, onRequestMove }),
    [drag, onMovePage, onMoveSection, onRequestMove]
  );
  const [editTarget, setEditTarget] = React.useState<EditTarget | null>(null);
  const [editDraft, setEditDraft] = React.useState('');
  const [expandedNotebookIds, setExpandedNotebookIds] = React.useState<Set<string>>(
    () => new Set()
  );
  const [expandedSectionIds, setExpandedSectionIds] = React.useState<Set<string>>(
    () => new Set()
  );

  React.useEffect(() => {
    if (activeNotebookId) {
      setExpandedNotebookIds((prev) => new Set(prev).add(activeNotebookId));
    }
  }, [activeNotebookId]);

  React.useEffect(() => {
    if (activeSectionId) {
      setExpandedSectionIds((prev) => new Set(prev).add(activeSectionId));
    }
  }, [activeSectionId]);

  const commitRename = React.useCallback(() => {
    if (!editTarget) return;
    const v = editDraft;
    if (editTarget.kind === 'notebook') {
      onRenameNotebook(editTarget.id, v || 'Untitled book');
    } else if (editTarget.kind === 'section') {
      onRenameSection(editTarget.notebookId, editTarget.id, v || 'Untitled chapter');
    } else {
      onRenamePage(editTarget.sectionId, editTarget.id, v || 'Untitled page');
    }
    setEditTarget(null);
  }, [editTarget, editDraft, onRenameNotebook, onRenameSection, onRenamePage]);

  const cancelRename = React.useCallback(() => {
    setEditTarget(null);
  }, []);

  const listRef = React.useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = React.useState(0);
  const [viewportH, setViewportH] = React.useState(480);

  React.useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const measure = () => setViewportH(el.clientHeight || 480);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const useVirt = notebooks.length > 40;
  const win = useVirt
    ? virtualWindow(notebooks.length, NOTEBOOK_ROW_H, scrollTop, viewportH)
    : { start: 0, end: notebooks.length, offsetY: 0, totalH: 0 };
  const visibleNotebooks = notebooks.slice(win.start, win.end);

  const itemProps = {
    activeSectionId,
    activePageId,
    secondaryPageId,
    dualPageOpen,
    expandedSectionIds,
    setExpandedSectionIds,
    onSelectSection,
    onSelectPage,
    onAddSection,
    onAddPage,
    onArchiveNotebook,
    onDeleteSection,
    onDeletePage,
    editTarget,
    editDraft,
    setEditDraft,
    setEditTarget,
    commitRename,
    cancelRename,
  };

  return (
    <MoveContext.Provider value={moveCtx}>
    <aside className="@container/sidebar flex h-full min-w-0 w-full flex-col select-none border-r border-[var(--app-border)] bg-[var(--app-surface)] text-[var(--app-fg)]">
      <div className="shrink-0 border-b border-[var(--app-border)] px-2 pb-3 pt-4 @[14rem]/sidebar:px-4 @[14rem]/sidebar:pb-4 @[14rem]/sidebar:pt-5">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="hidden text-[10px] font-medium uppercase tracking-[0.26em] text-[var(--app-muted)] @[16rem]/sidebar:block">
              Quiet spine
            </p>
            <h2 className="font-display text-base font-medium tracking-tight text-[var(--app-fg)] @[14rem]/sidebar:mt-1 @[14rem]/sidebar:text-xl">
              <span className="@[16rem]/sidebar:hidden">Books</span>
              <span className="hidden @[16rem]/sidebar:inline">Book · chapter · page</span>
            </h2>
            <p className="mt-1 hidden text-xs leading-relaxed text-[var(--app-muted)] @[20rem]/sidebar:block">
              Open a book, chapter, or page. Library stores units · here you write.
            </p>
          </div>
          <button
            type="button"
            onClick={onAddNotebook}
            className="studio-btn-primary !px-2 !py-1.5 !text-xs @[14rem]/sidebar:!px-3"
            title="New book"
            aria-label="New book"
          >
            <Plus className="h-3.5 w-3.5" />
            <span className="hidden @[12rem]/sidebar:inline">Book</span>
          </button>
        </div>
      </div>

      {dualPageOpen && (
        <div className="mx-2 mt-2 hidden rounded-[var(--radius-ui)] border border-[var(--app-border)] bg-[var(--gutter)]/50 px-3 py-2 text-[11px] leading-snug text-[var(--app-fg)] @[16rem]/sidebar:mx-3 @[16rem]/sidebar:mt-3 @[16rem]/sidebar:block">
          <span className="font-medium text-[var(--spine)]">Compare pages:</span> click
          left ·{' '}
          <kbd className="rounded border border-[var(--app-border)] bg-[var(--paper)] px-1 font-mono text-[10px]">
            Shift
          </kbd>
          +click right
        </div>
      )}

      <div
        ref={listRef}
        className="min-h-0 flex-1 overflow-y-auto px-1.5 py-2 @[14rem]/sidebar:px-2 @[14rem]/sidebar:py-3"
        role="navigation"
        aria-label="Books and chapters"
        onScroll={(e) => {
          if (useVirt) setScrollTop(e.currentTarget.scrollTop);
        }}
      >
        {notebooks.length === 0 ? (
          <div className="mx-2 rounded-xl border border-dashed border-[var(--app-border)] bg-[var(--gutter)]/40 px-4 py-8 text-center">
            <BookOpen className="mx-auto mb-3 h-8 w-8 text-[var(--spine)] opacity-70" />
            <p className="font-display text-base text-[var(--app-fg)]">Start a book</p>
            <p className="mt-1 text-xs text-[var(--app-muted)]">
              Create a notebook, then chapters and pages inside it.
            </p>
            <button
              type="button"
              onClick={onAddNotebook}
              className="mt-4 text-xs font-semibold text-[var(--spine)] underline-offset-2 hover:underline"
            >
              New book
            </button>
          </div>
        ) : useVirt ? (
          <div style={{ height: win.totalH, position: 'relative' }}>
            <div style={{ transform: `translateY(${win.offsetY}px)` }}>
              {visibleNotebooks.map((notebook) => (
                <NotebookItem
                  key={notebook.id}
                  notebook={notebook}
                  isActive={activeNotebookId === notebook.id}
                  isExpanded={expandedNotebookIds.has(notebook.id)}
                  onToggleNotebookExpand={() => {
                    setExpandedNotebookIds((prev) => {
                      const next = new Set(prev);
                      if (next.has(notebook.id)) next.delete(notebook.id);
                      else next.add(notebook.id);
                      return next;
                    });
                  }}
                  onNotebookRowClick={() => {
                    onSelectNotebook(notebook.id);
                    setExpandedNotebookIds((prev) => new Set(prev).add(notebook.id));
                  }}
                  {...itemProps}
                />
              ))}
            </div>
          </div>
        ) : (
          notebooks.map((notebook) => (
            <NotebookItem
              key={notebook.id}
              notebook={notebook}
              isActive={activeNotebookId === notebook.id}
              isExpanded={expandedNotebookIds.has(notebook.id)}
              onToggleNotebookExpand={() => {
                setExpandedNotebookIds((prev) => {
                  const next = new Set(prev);
                  if (next.has(notebook.id)) next.delete(notebook.id);
                  else next.add(notebook.id);
                  return next;
                });
              }}
              onNotebookRowClick={() => {
                onSelectNotebook(notebook.id);
                setExpandedNotebookIds((prev) => new Set(prev).add(notebook.id));
              }}
              {...itemProps}
            />
          ))
        )}
      </div>
      {drag ? (
        <p className="shrink-0 border-t border-[var(--app-border)] px-3 py-2 text-[11px] text-[var(--app-muted)]">
          {drag.kind === 'page' ? 'Drop on a chapter to move the page' : 'Drop on a book to move the chapter'}
        </p>
      ) : null}
    </aside>
    </MoveContext.Provider>
  );
};

interface NotebookItemProps {
  notebook: Notebook;
  isActive: boolean;
  isExpanded: boolean;
  onToggleNotebookExpand: () => void;
  onNotebookRowClick: () => void;
  activeSectionId: string | null;
  activePageId: string | null;
  secondaryPageId: string | null;
  dualPageOpen: boolean;
  expandedSectionIds: Set<string>;
  setExpandedSectionIds: React.Dispatch<React.SetStateAction<Set<string>>>;
  onSelectSection: (id: string) => void;
  onSelectPage: (id: string, asSecondary?: boolean) => void;
  onAddSection: (notebookId: string) => void;
  onAddPage: (sectionId: string) => void;
  onArchiveNotebook: (id: string) => void;
  onDeleteSection: (notebookId: string, sectionId: string) => void;
  onDeletePage: (sectionId: string, pageId: string) => void;
  editTarget: EditTarget | null;
  editDraft: string;
  setEditDraft: (v: string) => void;
  setEditTarget: React.Dispatch<React.SetStateAction<EditTarget | null>>;
  commitRename: () => void;
  cancelRename: () => void;
}

const actionBtn =
  'rounded-md p-1 text-[var(--app-muted)] opacity-0 transition group-hover:opacity-100 focus-visible:opacity-100 hover:bg-[var(--gutter)] hover:text-[var(--app-fg)] @[14rem]/sidebar:p-1.5 @[16rem]/sidebar:opacity-100';

const NotebookItem: React.FC<NotebookItemProps> = ({
  notebook,
  isActive,
  isExpanded,
  onToggleNotebookExpand,
  onNotebookRowClick,
  activeSectionId,
  activePageId,
  secondaryPageId,
  dualPageOpen,
  expandedSectionIds,
  setExpandedSectionIds,
  onSelectSection,
  onSelectPage,
  onAddSection,
  onAddPage,
  onArchiveNotebook,
  onDeleteSection,
  onDeletePage,
  editTarget,
  editDraft,
  setEditDraft,
  setEditTarget,
  commitRename,
  cancelRename,
}) => {
  const editingNotebook =
    editTarget?.kind === 'notebook' && editTarget.id === notebook.id;
  const chapterCount = notebook.sections.length;
  const pageCount = notebook.sections.reduce((n, s) => n + s.pages.length, 0);
  const bookLabel = displayBookTitle(notebook.title);
  const { onMoveSection } = React.useContext(MoveContext);
  const drop = useDropTarget(
    (d) => d.kind === 'section' && d.notebookId !== notebook.id && !!onMoveSection,
    (d) => onMoveSection?.(d.id, notebook.id)
  );

  return (
    <div className="mb-3">
      <div
        className={cn(
          'group relative flex cursor-pointer items-center gap-1 rounded-xl border px-1.5 py-2 transition',
          isActive
            ? 'border-[var(--spine)]/40 bg-[var(--paper)] shadow-sm'
            : 'border-transparent hover:border-[var(--app-border)] hover:bg-[var(--gutter)]/50',
          drop.over && dropRing
        )}
        onClick={onNotebookRowClick}
        {...drop.handlers}
      >
        {isActive && (
          <span
            className="absolute inset-y-2 left-0 w-1 rounded-full bg-[var(--spine)]"
            aria-hidden
          />
        )}
        <button
          type="button"
          aria-expanded={isExpanded}
          className="shrink-0 rounded-md p-1 text-[var(--app-muted)] hover:text-[var(--app-fg)]"
          onClick={(e) => {
            e.stopPropagation();
            onToggleNotebookExpand();
          }}
          title={isExpanded ? 'Close book' : 'Open book'}
        >
          {isExpanded ? (
            <ChevronDown className="h-4 w-4" />
          ) : (
            <ChevronRight className="h-4 w-4" />
          )}
        </button>
        <BookOpen
          className={cn(
            'h-4 w-4 shrink-0',
            isActive ? 'text-[var(--spine)]' : 'text-[var(--app-muted)]'
          )}
        />
        <div className="min-w-0 flex-1 pl-1">
          {editingNotebook ? (
            <input
              autoFocus
              className="w-full rounded-md border border-brand-300 bg-[var(--paper)] px-2 py-0.5 font-display text-sm font-semibold"
              value={editDraft}
              onChange={(e) => setEditDraft(e.target.value)}
              onBlur={commitRename}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  commitRename();
                }
                if (e.key === 'Escape') {
                  e.preventDefault();
                  cancelRename();
                }
              }}
              onClick={(e) => e.stopPropagation()}
            />
          ) : (
            <>
              <div
                className={cn(
                  'truncate font-display text-sm font-semibold tracking-tight',
                  bookLabel.untitled && 'italic text-[var(--app-muted)]'
                )}
                title={bookLabel.text}
              >
                {bookLabel.text}
              </div>
              <div className="hidden text-[10px] uppercase tracking-wider text-[var(--app-muted)] @[13rem]/sidebar:block">
                Book · {chapterCount} ch · {pageCount} pg
              </div>
            </>
          )}
        </div>
        <div className="flex shrink-0 items-center">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setEditTarget({ kind: 'notebook', id: notebook.id });
              setEditDraft(notebook.title);
            }}
            className={actionBtn}
            title="Rename book"
            aria-label="Rename book"
          >
            <Pencil className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onAddSection(notebook.id);
            }}
            className={cn(actionBtn, 'hidden @[12rem]/sidebar:inline-flex')}
            title="Add chapter"
            aria-label="Add chapter"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onArchiveNotebook(notebook.id);
            }}
            className={cn(
              actionBtn,
              'hidden hover:text-amber-800 @[14rem]/sidebar:inline-flex dark:hover:text-amber-300'
            )}
            title="Archive book"
            aria-label="Archive book"
          >
            <Archive className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <AnimatePresence initial={false}>
        {isExpanded && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="overflow-hidden"
          >
            <div className="relative ml-2 mt-1 space-y-1 border-l border-[var(--app-border)] pl-2 @[14rem]/sidebar:ml-4 @[14rem]/sidebar:pl-3">
              {notebook.sections.length === 0 ? (
                <button
                  type="button"
                  onClick={() => onAddSection(notebook.id)}
                  className="w-full rounded-lg px-2 py-2 text-left text-xs text-[var(--app-muted)] hover:bg-[var(--gutter)] hover:text-[var(--spine)]"
                >
                  + First chapter
                </button>
              ) : (
                notebook.sections.map((section, idx) => (
                  <SectionItem
                    key={section.id}
                    notebookId={notebook.id}
                    section={section}
                    chapterIndex={idx + 1}
                    isActive={activeSectionId === section.id}
                    isExpanded={expandedSectionIds.has(section.id)}
                    onToggleSectionExpand={() => {
                      setExpandedSectionIds((prev) => {
                        const next = new Set(prev);
                        if (next.has(section.id)) next.delete(section.id);
                        else next.add(section.id);
                        return next;
                      });
                    }}
                    onSectionRowClick={() => {
                      onSelectSection(section.id);
                      setExpandedSectionIds((prev) => new Set(prev).add(section.id));
                    }}
                    activePageId={activePageId}
                    secondaryPageId={secondaryPageId}
                    dualPageOpen={dualPageOpen}
                    onSelectPage={onSelectPage}
                    onAddPage={onAddPage}
                    onDeleteSection={onDeleteSection}
                    onDeletePage={onDeletePage}
                    editTarget={editTarget}
                    editDraft={editDraft}
                    setEditDraft={setEditDraft}
                    setEditTarget={setEditTarget}
                    commitRename={commitRename}
                    cancelRename={cancelRename}
                  />
                ))
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

interface SectionItemProps {
  notebookId: string;
  section: Section;
  chapterIndex: number;
  isActive: boolean;
  isExpanded: boolean;
  onToggleSectionExpand: () => void;
  onSectionRowClick: () => void;
  activePageId: string | null;
  secondaryPageId: string | null;
  dualPageOpen: boolean;
  onSelectPage: (id: string, asSecondary?: boolean) => void;
  onAddPage: (sectionId: string) => void;
  onDeleteSection: (notebookId: string, sectionId: string) => void;
  onDeletePage: (sectionId: string, pageId: string) => void;
  editTarget: EditTarget | null;
  editDraft: string;
  setEditDraft: (v: string) => void;
  setEditTarget: React.Dispatch<React.SetStateAction<EditTarget | null>>;
  commitRename: () => void;
  cancelRename: () => void;
}

const SectionItem: React.FC<SectionItemProps> = ({
  notebookId,
  section,
  chapterIndex,
  isActive,
  isExpanded,
  onToggleSectionExpand,
  onSectionRowClick,
  activePageId,
  secondaryPageId,
  dualPageOpen,
  onSelectPage,
  onAddPage,
  onDeleteSection,
  onDeletePage,
  editTarget,
  editDraft,
  setEditDraft,
  setEditTarget,
  commitRename,
  cancelRename,
}) => {
  const editingSection =
    editTarget?.kind === 'section' &&
    editTarget.id === section.id &&
    editTarget.notebookId === notebookId;
  const chapterLabel = displaySectionTitle(section.title, chapterIndex);
  const { onMovePage, onRequestMove, drag } = React.useContext(MoveContext);
  const dragSrc = useDragSource({ kind: 'section', id: section.id, notebookId });
  const drop = useDropTarget(
    (d) => d.kind === 'page' && d.sectionId !== section.id && !!onMovePage,
    (d) => onMovePage?.(d.id, section.id)
  );
  const beingDragged = drag?.kind === 'section' && drag.id === section.id;

  return (
    <div className="mb-1">
      <div
        className={cn(
          'group flex cursor-pointer items-center gap-1 rounded-lg px-1.5 py-1.5 transition',
          isActive
            ? 'bg-[var(--gutter)] text-[var(--spine)]'
            : 'hover:bg-[var(--gutter)]/70',
          drop.over && dropRing,
          beingDragged && 'opacity-40'
        )}
        onClick={onSectionRowClick}
        {...(editingSection ? {} : dragSrc)}
        {...drop.handlers}
      >
        <button
          type="button"
          aria-expanded={isExpanded}
          className="shrink-0 rounded p-0.5 text-[var(--app-muted)]"
          onClick={(e) => {
            e.stopPropagation();
            onToggleSectionExpand();
          }}
          title={isExpanded ? 'Collapse chapter' : 'Expand chapter'}
        >
          {isExpanded ? (
            <ChevronDown className="h-3.5 w-3.5" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5" />
          )}
        </button>
        <Bookmark className="hidden h-3.5 w-3.5 shrink-0 opacity-70 @[12rem]/sidebar:block" />
        <div className="min-w-0 flex-1">
          {editingSection ? (
            <input
              autoFocus
              className="w-full rounded border border-brand-300 bg-[var(--paper)] px-1.5 py-0.5 text-sm"
              value={editDraft}
              onChange={(e) => setEditDraft(e.target.value)}
              onBlur={commitRename}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  commitRename();
                }
                if (e.key === 'Escape') {
                  e.preventDefault();
                  cancelRename();
                }
              }}
              onClick={(e) => e.stopPropagation()}
            />
          ) : (
            <>
              <div
                className={cn(
                  'truncate text-sm font-medium',
                  chapterLabel.untitled && 'italic text-[var(--app-muted)]'
                )}
                title={chapterLabel.text}
              >
                {chapterLabel.text}
              </div>
              <div className="hidden text-[10px] uppercase tracking-wider text-[var(--app-muted)] @[13rem]/sidebar:block">
                Chapter {chapterIndex}
              </div>
            </>
          )}
        </div>
        <div className="flex shrink-0">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setEditTarget({ kind: 'section', notebookId, id: section.id });
              setEditDraft(section.title);
            }}
            className={actionBtn}
            title="Rename chapter"
            aria-label="Rename chapter"
          >
            <Pencil className="h-3 w-3" />
          </button>
          {onRequestMove ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onRequestMove({ kind: 'section', id: section.id, notebookId }, chapterLabel.text);
              }}
              className={actionBtn}
              title="Move chapter to another book"
              aria-label="Move chapter"
            >
              <FolderInput className="h-3 w-3" />
            </button>
          ) : null}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onAddPage(section.id);
            }}
            className={cn(actionBtn, 'hidden @[12rem]/sidebar:inline-flex')}
            title="Add page"
            aria-label="Add page"
          >
            <Plus className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onDeleteSection(notebookId, section.id);
            }}
            className={cn(
              actionBtn,
              'hidden hover:text-red-700 @[14rem]/sidebar:inline-flex dark:hover:text-red-300'
            )}
            title="Delete chapter"
            aria-label="Delete chapter"
          >
            <Trash2 className="h-3 w-3" />
          </button>
        </div>
      </div>

      <AnimatePresence initial={false}>
        {isExpanded && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.18 }}
            className="overflow-hidden"
          >
            <div className="ml-2 mt-0.5 space-y-0.5 border-l border-dashed border-[var(--app-border)] pl-1.5 @[14rem]/sidebar:ml-5 @[14rem]/sidebar:pl-2">
              {section.pages.length === 0 ? (
                <button
                  type="button"
                  onClick={() => onAddPage(section.id)}
                  className="w-full rounded-md px-2 py-1.5 text-left text-[11px] text-[var(--app-muted)] hover:text-[var(--spine)]"
                >
                  + First page
                </button>
              ) : (
                section.pages.map((page, pIdx) => (
                  <PageRow
                    key={page.id}
                    sectionId={section.id}
                    page={page}
                    pageIndex={pIdx + 1}
                    isActive={activePageId === page.id}
                    isSecondary={dualPageOpen && secondaryPageId === page.id}
                    onSelectPage={onSelectPage}
                    onDeletePage={onDeletePage}
                    editTarget={editTarget}
                    editDraft={editDraft}
                    setEditDraft={setEditDraft}
                    setEditTarget={setEditTarget}
                    commitRename={commitRename}
                    cancelRename={cancelRename}
                  />
                ))
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

interface PageRowProps {
  sectionId: string;
  page: Page;
  pageIndex: number;
  isActive: boolean;
  isSecondary: boolean;
  onSelectPage: (id: string, asSecondary?: boolean) => void;
  onDeletePage: (sectionId: string, pageId: string) => void;
  editTarget: EditTarget | null;
  editDraft: string;
  setEditDraft: (v: string) => void;
  setEditTarget: React.Dispatch<React.SetStateAction<EditTarget | null>>;
  commitRename: () => void;
  cancelRename: () => void;
}

const PageRow: React.FC<PageRowProps> = ({
  sectionId,
  page,
  pageIndex,
  isActive,
  isSecondary,
  onSelectPage,
  onDeletePage,
  editTarget,
  editDraft,
  setEditDraft,
  setEditTarget,
  commitRename,
  cancelRename,
}) => {
  const editingPage =
    editTarget?.kind === 'page' &&
    editTarget.id === page.id &&
    editTarget.sectionId === sectionId;
  const pageLabel = displayPageTitle(page);
  const { onRequestMove, drag } = React.useContext(MoveContext);
  const dragSrc = useDragSource({ kind: 'page', id: page.id, sectionId });
  const beingDragged = drag?.kind === 'page' && drag.id === page.id;

  return (
    <div
      className={cn(
        'group flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-1 transition',
        isActive && 'bg-[var(--spine)] text-[var(--spine-fg)] shadow-sm',
        isSecondary && !isActive && 'bg-brand-100 text-[var(--spine)] dark:bg-brand-900/40',
        !isActive && !isSecondary && 'hover:bg-[var(--gutter)]',
        beingDragged && 'opacity-40'
      )}
      onClick={(e) => onSelectPage(page.id, e.shiftKey)}
      title={pageLabel.text}
      {...(editingPage ? {} : dragSrc)}
    >
      <GripVertical
        className="-ml-1 hidden h-3 w-3 shrink-0 cursor-grab opacity-0 transition group-hover:opacity-50 @[16rem]/sidebar:block"
        aria-hidden
      />
      <FileText
        className={cn(
          'h-3 w-3 shrink-0',
          isActive ? 'opacity-90' : 'text-[var(--app-muted)]'
        )}
      />
      {editingPage ? (
        <input
          autoFocus
          className="min-w-0 flex-1 rounded border border-brand-200 bg-white px-1 py-0.5 text-xs text-gray-900"
          value={editDraft}
          onChange={(e) => setEditDraft(e.target.value)}
          onBlur={commitRename}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              commitRename();
            }
            if (e.key === 'Escape') {
              e.preventDefault();
              cancelRename();
            }
          }}
          onClick={(e) => e.stopPropagation()}
        />
      ) : (
        <span
          className={cn(
            'min-w-0 flex-1 truncate text-xs',
            pageLabel.untitled && !isActive && 'italic text-[var(--app-muted)]',
            pageLabel.untitled && isActive && 'italic opacity-90'
          )}
        >
          <span
            className={cn(
              'mr-1 hidden tabular-nums opacity-60 @[12rem]/sidebar:inline',
              isActive && 'opacity-80'
            )}
          >
            {pageIndex}.
          </span>
          {pageLabel.text}
        </span>
      )}
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setEditTarget({ kind: 'page', sectionId, id: page.id });
          setEditDraft(page.title);
        }}
        className={cn(
          'rounded p-1 opacity-0 transition group-hover:opacity-100 focus-visible:opacity-100 @[14rem]/sidebar:opacity-100',
          isActive
            ? 'hover:bg-[color-mix(in_srgb,var(--spine-fg)_15%,transparent)]'
            : 'hover:bg-[var(--paper)]'
        )}
        title="Rename page"
        aria-label="Rename page"
      >
        <Pencil className="h-3 w-3" />
      </button>
      {onRequestMove ? (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onRequestMove({ kind: 'page', id: page.id, sectionId }, pageLabel.text);
          }}
          className={cn(
            'rounded p-1 opacity-0 transition group-hover:opacity-100 focus-visible:opacity-100 @[14rem]/sidebar:opacity-100',
            isActive
            ? 'hover:bg-[color-mix(in_srgb,var(--spine-fg)_15%,transparent)]'
            : 'hover:bg-[var(--paper)]'
          )}
          title="Move page to another chapter"
          aria-label="Move page"
        >
          <FolderInput className="h-3 w-3" />
        </button>
      ) : null}
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onDeletePage(sectionId, page.id);
        }}
        className={cn(
          'hidden rounded p-1 opacity-0 transition group-hover:opacity-100 focus-visible:opacity-100 @[14rem]/sidebar:inline-flex @[14rem]/sidebar:opacity-100',
          isActive
            ? 'hover:bg-[color-mix(in_srgb,var(--spine-fg)_15%,transparent)]'
            : 'hover:bg-red-50 hover:text-red-700 dark:hover:bg-red-950/40'
        )}
        title="Delete page"
        aria-label="Delete page"
      >
        <Trash2 className="h-3 w-3" />
      </button>
    </div>
  );
};

export default Sidebar;
