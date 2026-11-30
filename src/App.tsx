import React, { useState, useEffect, useCallback, useRef } from 'react';
import { 
  Group as PanelGroup, 
  Panel, 
  Separator as PanelResizeHandle 
} from 'react-resizable-panels';
import {
  Notebook,
  Section,
  Page,
  AppState,
  AuthState,
  User,
  Bookshelf,
} from './types';
import { SearchPanel, useSearchHotkey } from './components/SearchPanel';
import type { EditorViewMode } from './components/NotePanel';
import Auth from './components/Auth';
import {
  Columns, 
  Eye, 
  Edit3, 
  Search,
  HelpCircle,
  ChevronDown,
  ChevronRight,
  Menu,
  FileText,
  LogOut,
  User as UserIcon,
  Loader2,
  SquareSplitHorizontal,
  BookOpen,
  Library,
} from 'lucide-react';
import { Logo } from './components/Logo';
import { cn } from './lib/utils';
import { api } from './lib/api';
import {
  clearSession,
  getInitialAuthState,

  readActiveBookshelfId,
  readToken,
  writeActiveBookshelfId,
  writeSession,
} from './lib/authCache';
import { openPrintWindow } from './lib/printDocument';
import { buildExportFilename, buildExportTitle } from './lib/filename';
import {
  applyTheme,
  getStoredTheme,
  setStoredTheme,
  type ThemeMode,
} from './lib/theme';
import {
  applyA11y,
  getStoredA11y,
  setStoredA11y,
  type A11yPrefs,
} from './lib/a11y';
import {
  downloadText,
  pageToMarkdown,
  parseImportedMarkdown,
} from './lib/markdownIO';
import {
  planMarkdownImport,
  type IncomingMarkdownFile,
} from './lib/markdownFolderImport';
import { isElectronApp } from './lib/platform';
import {
  detectDownloadTarget,
  fetchLatestRelease,
  getDownloadedUpdate,
  getUpdatePrefs,
  isNewer,
  markChecked,
  pickAsset,
  setDownloadedUpdate,
  shouldAutoCheck,
} from './lib/version';
import { coerceEntityTitle, validatePageContent } from './lib/validation';
import { useAppDialogs } from './context/AppDialogsContext';
import { useToast } from './context/ToastContext';
import { useIsCompactLayout } from './hooks/useMediaQuery';
import InstallPrompt from './components/InstallPrompt';
import {
  locatePage,
  movePageLocal,
  moveSectionLocal,
  type DragItem,
} from './lib/moveItems';

const LandingPage = React.lazy(() => import('./components/LandingPage'));
const ProfilePage = React.lazy(() => import('./components/ProfilePage'));
const BookshelfPage = React.lazy(() => import('./components/BookshelfPage'));
const Sidebar = React.lazy(() => import('./components/Sidebar'));
const NotePanel = React.lazy(() => import('./components/NotePanel'));
const MoveDialog = React.lazy(() =>
  import('./components/MoveDialog').then((m) => ({ default: m.MoveDialog }))
);

function findPageInState(state: AppState, pageId: string): Page | undefined {
  for (const nb of state.notebooks) {
    for (const sec of nb.sections) {
      const p = sec.pages.find((x) => x.id === pageId);
      if (p) return p;
    }
  }
  return undefined;
}

function secondaryStillValid(
  prev: AppState,
  mergedNotebooks: Notebook[]
): string | null {
  if (!prev.secondaryPageId) return null;
  const active = mergedNotebooks.filter((n) => !n.archived);
  const ids = new Set(
    active.flatMap((nb) =>
      nb.sections.flatMap((s) => s.pages.map((p) => p.id))
    )
  );
  return ids.has(prev.secondaryPageId) ? prev.secondaryPageId : null;
}

export default function App() {
  const { confirm } = useAppDialogs();
  const toast = useToast();
  const desktopShell = isElectronApp();
  const [auth, setAuth] = useState<AuthState>(getInitialAuthState);

  const [state, setState] = useState<AppState>({
    notebooks: [],
    activeNotebookId: null,
    activeSectionId: null,
    activePageId: null,
    secondaryPageId: null,
  });

  const isCompact = useIsCompactLayout();
  const [dualPageOpen, setDualPageOpen] = useState(false);
  const [viewMode, setViewMode] = useState<EditorViewMode>('preview');
  const [isSidebarVisible, setIsSidebarVisible] = useState(() =>
    typeof window === 'undefined'
      ? true
      : !window.matchMedia('(max-width: 1023px)').matches
  );

  /** Phone/tablet: read mode by default; no dual-pane chrome. */
  useEffect(() => {
    if (!isCompact) return;
    setDualPageOpen(false);
    setViewMode((m) => (m === 'split' ? 'preview' : m));
  }, [isCompact]);
  const [isAppLoading, setIsAppLoading] = useState(false);
  // Desktop app skips the marketing landing page and opens Sign In.
  const [showAuth, setShowAuth] = useState(desktopShell);
  const [demoPrefill, setDemoPrefill] = useState(false);
  const [demoLoginLoading, setDemoLoginLoading] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const profileMenuRef = useRef<HTMLDivElement>(null);
  const openSearch = useCallback(() => setSearchOpen(true), []);
  useSearchHotkey(openSearch, !!auth.user);

  const [theme, setTheme] = useState<ThemeMode>(() => getStoredTheme());
  useEffect(() => {
    applyTheme(theme);
    setStoredTheme(theme);
  }, [theme]);

  // Launch update check: notice for new versions, optional background download (desktop).
  const signedIn = !!auth.user;
  useEffect(() => {
    if (!signedIn) return;
    const prefs = getUpdatePrefs();
    if (!prefs.notify && !prefs.autoDownload) return;
    if (!shouldAutoCheck()) return;
    const ctrl = new AbortController();
    (async () => {
      try {
        const rel = await fetchLatestRelease(ctrl.signal);
        markChecked();
        if (!isNewer(rel.version)) return;
        const desktop = isElectronApp() && !!window.luminaDesktop?.downloadUpdate;
        const asset = pickAsset(rel.assets, detectDownloadTarget());
        if (desktop && prefs.autoDownload && asset) {
          if (getDownloadedUpdate()?.version === rel.version) {
            toast.info(`Lumina v${rel.version} is downloaded — install it from Profile → About & updates.`);
            return;
          }
          const res = await window.luminaDesktop!.downloadUpdate!({
            url: asset.url,
            name: asset.name,
            size: asset.size,
          });
          if (res.ok && res.path) {
            setDownloadedUpdate({ version: rel.version, path: res.path });
            toast.success(`Lumina v${rel.version} downloaded — open Profile → About & updates to install.`);
          }
          return;
        }
        if (prefs.notify) {
          toast.info(`Lumina v${rel.version} is available — see Profile → About & updates.`);
        }
      } catch {
        /* offline or rate-limited — try again next launch */
      }
    })();
    return () => ctrl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signedIn]);

  const [a11y, setA11y] = useState<A11yPrefs>(() => getStoredA11y());
  useEffect(() => {
    applyA11y(a11y);
    setStoredA11y(a11y);
  }, [a11y]);

  const [bookshelves, setBookshelves] = useState<Bookshelf[]>([]);
  const [activeBookshelfId, setActiveBookshelfId] = useState<string | null>(() =>
    readActiveBookshelfId()
  );
  const skipNextFetchRef = useRef(false);

  useEffect(() => {
    writeActiveBookshelfId(activeBookshelfId);
  }, [activeBookshelfId]);

  useEffect(() => {
    if (!profileMenuOpen) return;
    const onDoc = (e: MouseEvent) => {
      if (
        profileMenuRef.current &&
        !profileMenuRef.current.contains(e.target as Node)
      ) {
        setProfileMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [profileMenuOpen]);

  useEffect(() => {
    if (!profileMenuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setProfileMenuOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [profileMenuOpen]);

  type MainView = 'notes' | 'profile' | 'bookshelf';
  const [mainView, setMainView] = useState<MainView>('notes');
  const [librarySession, setLibrarySession] = useState(0);

  useEffect(() => {
    setProfileMenuOpen(false);
  }, [mainView]);

  // Re-validate JWT on load; signed-in users with a cached profile skip the landing/sign-in flow
  useEffect(() => {
    const token = readToken();
    if (!token) return;

    let cancelled = false;
    (async () => {
      try {
        const user = await api.auth.me();
        if (cancelled) return;
        writeSession(user, token);
        setAuth({ user, token, isLoading: false });
      } catch {
        if (cancelled) return;
        clearSession();
        setAuth({ user: null, token: null, isLoading: false });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!auth.user) return;
    let cancelled = false;
    (async () => {
      try {
        const list = await api.bookshelves.list();
        if (cancelled) return;
        setBookshelves(list);
        setActiveBookshelfId((prev) => {
          const stored = readActiveBookshelfId();
          if (stored && list.some((b) => b.id === stored)) return stored;
          if (prev && list.some((b) => b.id === prev)) return prev;
          return list[0]?.id ?? null;
        });
      } catch (e) {
        console.error(e);
        toast.error('Could not load bookshelves');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [auth.user]);

  const fetchData = useCallback(async () => {
    if (!auth.user) return;
    if (!activeBookshelfId) {
      setState((prev) => ({
        ...prev,
        notebooks: [],
        activeNotebookId: null,
        activeSectionId: null,
        activePageId: null,
        secondaryPageId: null,
      }));
      return;
    }
    setIsAppLoading(true);
    try {
      const [active, archived] = await Promise.all([
        api.notebooks.list(false, activeBookshelfId),
        api.notebooks.list(true, activeBookshelfId),
      ]);
      const notebooks = [...active, ...archived];
      setState((prev) => {
        const cur = prev.activeNotebookId
          ? notebooks.find((n) => n.id === prev.activeNotebookId)
          : null;
        if (cur && !cur.archived) {
          return {
            ...prev,
            notebooks,
            secondaryPageId: secondaryStillValid(prev, notebooks),
          };
        }
        const first = notebooks.find((n) => !n.archived);
        return {
          ...prev,
          notebooks,
          activeNotebookId: first?.id ?? null,
          activeSectionId: first?.sections[0]?.id ?? null,
          activePageId: first?.sections[0]?.pages[0]?.id ?? null,
          secondaryPageId: null,
        };
      });
    } catch (err) {
      console.error('Failed to fetch data', err);
      toast.error('Could not load notebooks');
    } finally {
      setIsAppLoading(false);
    }
  }, [auth.user, activeBookshelfId, toast]);

  useEffect(() => {
    if (!auth.user) return;
    if (skipNextFetchRef.current) {
      skipNextFetchRef.current = false;
      return;
    }
    fetchData();
  }, [auth.user, fetchData]);

  const refreshBookshelves = useCallback(async () => {
    const list = await api.bookshelves.list();
    setBookshelves(list);
    setActiveBookshelfId((prev) => {
      if (prev && list.some((b) => b.id === prev)) return prev;
      return list[0]?.id ?? null;
    });
  }, []);

  const handleAuthSuccess = (user: User, token: string) => {
    writeSession(user, token);
    setAuth({ user, token, isLoading: false });
    setShowAuth(false);
    setDemoPrefill(false);
  };

  const handleViewDemo = async () => {
    setDemoLoginLoading(true);
    try {
      const { user, token } = await api.auth.login({
        identifier: 'demo_user',
        password: 'demo_user',
      });
      handleAuthSuccess(user, token);
    } catch {
      setDemoPrefill(true);
      setShowAuth(true);
    } finally {
      setDemoLoginLoading(false);
    }
  };

  const handleLogout = () => {
    clearSession();
    setAuth({ user: null, token: null, isLoading: false });
    setBookshelves([]);
    setActiveBookshelfId(null);
    setState({
      notebooks: [],
      activeNotebookId: null,
      activeSectionId: null,
      activePageId: null,
      secondaryPageId: null,
    });
  };

  const activePage = findPageInState(state, state.activePageId ?? '');
  const secondaryPage = state.secondaryPageId
    ? findPageInState(state, state.secondaryPageId)
    : undefined;

  const activeNotebook = state.notebooks.find((n) => n.id === state.activeNotebookId);
  const activeSection = activeNotebook?.sections.find(
    (s) => s.id === state.activeSectionId
  );
  const notePath = {
    bookTitle: activeNotebook?.title,
    chapterTitle: activeSection?.title,
  };
  const secondarySection = activeNotebook?.sections.find((s) =>
    s.pages.some((p) => p.id === state.secondaryPageId)
  );
  const secondaryPath = {
    bookTitle: activeNotebook?.title,
    chapterTitle: secondarySection?.title,
  };

  const [pdfExportingPrimary, setPdfExportingPrimary] = useState(false);
  const [pdfExportingSecondary, setPdfExportingSecondary] = useState(false);

  const handlePrintPrimary = useCallback(() => {
    if (!activePage) return;
    const parts = {
      book: activeNotebook?.title,
      chapter: activeSection?.title,
      page: activePage.title,
    };
    openPrintWindow(buildExportTitle(parts), activePage.content, buildExportFilename(parts));
  }, [activePage, activeNotebook?.title, activeSection?.title]);

  const handlePrintSecondary = useCallback(() => {
    if (!secondaryPage) return;
    const parts = {
      book: activeNotebook?.title,
      chapter: secondarySection?.title,
      page: secondaryPage.title,
    };
    openPrintWindow(buildExportTitle(parts), secondaryPage.content, buildExportFilename(parts));
  }, [secondaryPage, activeNotebook?.title, secondarySection?.title]);

  const handleExportPdfPrimary = useCallback(async () => {
    if (!activePage) return;
    setPdfExportingPrimary(true);
    try {
      const parts = {
        book: activeNotebook?.title,
        chapter: activeSection?.title,
        page: activePage.title,
      };
      const { exportMarkdownToPdf } = await import('./lib/exportPdf');
      await exportMarkdownToPdf(
        buildExportTitle(parts),
        activePage.content,
        buildExportFilename(parts)
      );
    } catch (err) {
      console.error('PDF export failed', err);
      toast.error('PDF export failed');
    } finally {
      setPdfExportingPrimary(false);
    }
  }, [activePage, activeNotebook?.title, activeSection?.title, toast]);

  const handleExportPdfSecondary = useCallback(async () => {
    if (!secondaryPage) return;
    setPdfExportingSecondary(true);
    try {
      const parts = {
        book: activeNotebook?.title,
        chapter: secondarySection?.title,
        page: secondaryPage.title,
      };
      const { exportMarkdownToPdf } = await import('./lib/exportPdf');
      await exportMarkdownToPdf(
        buildExportTitle(parts),
        secondaryPage.content,
        buildExportFilename(parts)
      );
    } catch (err) {
      console.error('PDF export failed', err);
      toast.error('PDF export failed');
    } finally {
      setPdfExportingSecondary(false);
    }
  }, [secondaryPage, activeNotebook?.title, secondarySection?.title, toast]);

  const localPageEditAtRef = useRef(0);

  const updatePageContentById = useCallback(async (pageId: string, content: string) => {
    const contentCheck = validatePageContent(content);
    if (contentCheck.ok === false) {
      console.error(contentCheck.error);
      toast.error(contentCheck.error);
      return;
    }
    let titleForApi = '';
    let sectionId = '';
    let notebookId = '';
    let found = false;
    setState(prev => {
      for (const nb of prev.notebooks) {
        for (const sec of nb.sections) {
          const page = sec.pages.find((p) => p.id === pageId);
          if (page) {
            titleForApi = coerceEntityTitle(page.title || '', 'page');
            sectionId = sec.id;
            notebookId = nb.id;
            found = true;
          }
        }
      }
      const page = findPageInState(prev, pageId);
      if (!page) return prev;
      return {
        ...prev,
        notebooks: prev.notebooks.map(nb => ({
          ...nb,
          sections: nb.sections.map(sec => ({
            ...sec,
            pages: sec.pages.map(p =>
              p.id === pageId
                ? { ...p, content: contentCheck.value, updatedAt: Date.now() }
                : p
            ),
          })),
        })),
      };
    });
    if (!found) {
      toast.error('Page is not loaded — pick it again from the sidebar');
      return;
    }
    localPageEditAtRef.current = Date.now();
    window.luminaDesktop?.publishPageSync?.({
      pageId,
      content: contentCheck.value,
      title: titleForApi,
      sectionId,
      notebookId,
      at: localPageEditAtRef.current,
    });
    try {
      await api.pages.update(pageId, titleForApi, contentCheck.value);
    } catch (err) {
      console.error('Failed to save page content', err);
      toast.error(err instanceof Error ? err.message : 'Failed to save page');
    }
  }, [toast]);

  const updatePageTitleById = useCallback(async (pageId: string, title: string) => {
    const trimmed = coerceEntityTitle(title, 'page');
    let contentForApi = '';
    setState(prev => {
      const page = findPageInState(prev, pageId);
      if (!page) return prev;
      contentForApi = page.content || '';
      return {
        ...prev,
        notebooks: prev.notebooks.map(nb => ({
          ...nb,
          sections: nb.sections.map(sec => ({
            ...sec,
            pages: sec.pages.map(p =>
              p.id === pageId ? { ...p, title: trimmed, updatedAt: Date.now() } : p
            ),
          })),
        })),
      };
    });
    try {
      await api.pages.update(pageId, trimmed, contentForApi);
    } catch (err) {
      console.error('Failed to save page title', err);
      toast.error('Failed to save page title');
    }
  }, [toast]);

  const handleAddNotebook = async () => {
    if (!activeBookshelfId) return;
    const id = `nb-${Date.now()}`;
    const name = 'New book';
    try {
      await api.notebooks.create(id, name, activeBookshelfId);
      const newNotebook: Notebook = {
        id,
        title: name,
        sections: [],
        bookshelfId: activeBookshelfId,
      };
      setState(prev => ({
        ...prev,
        notebooks: [...prev.notebooks, newNotebook],
        activeNotebookId: id,
        activeSectionId: null,
        activePageId: null
      }));
    } catch (err) {
      console.error('Failed to add notebook', err);
      toast.error('Failed to add notebook');
    }
  };

  const handleAddSection = async (notebookId: string) => {
    const id = `sec-${Date.now()}`;
    const name = 'New chapter';
    try {
      await api.sections.create(id, notebookId, name);
      const newSection: Section = { id, title: name, pages: [] };
      setState(prev => ({
        ...prev,
        notebooks: prev.notebooks.map(nb => 
          nb.id === notebookId 
            ? { ...nb, sections: [...nb.sections, newSection] } 
            : nb
        ),
        activeSectionId: id,
        activePageId: null
      }));
    } catch (err) {
      console.error('Failed to add section', err);
      toast.error('Failed to add section');
    }
  };

  const handleAddPage = async (sectionId: string) => {
    const id = `page-${Date.now()}`;
    const title = 'Untitled page';
    const content = '';
    try {
      await api.pages.create(id, sectionId, title, content);
      const newPage: Page = { id, title, content, updatedAt: Date.now() };
      setState(prev => ({
        ...prev,
        notebooks: prev.notebooks.map(nb => ({
          ...nb,
          sections: nb.sections.map(sec => 
            sec.id === sectionId 
              ? { ...sec, pages: [...sec.pages, newPage] } 
              : sec
          )
        })),
        activePageId: id
      }));
    } catch (err) {
      console.error('Failed to add page', err);
      toast.error('Failed to add page');
    }
  };

  const handleRenameNotebook = async (id: string, name: string) => {
    const trimmed = coerceEntityTitle(name, 'notebook');
    try {
      await api.notebooks.update(id, trimmed);
      setState(prev => ({
        ...prev,
        notebooks: prev.notebooks.map(nb =>
          nb.id === id ? { ...nb, title: trimmed } : nb
        ),
      }));
    } catch (err) {
      console.error('Failed to rename notebook', err);
      toast.error('Failed to rename notebook');
    }
  };

  const handleRenameSection = async (notebookId: string, sectionId: string, name: string) => {
    const trimmed = coerceEntityTitle(name, 'section');
    try {
      await api.sections.update(sectionId, trimmed);
      setState(prev => ({
        ...prev,
        notebooks: prev.notebooks.map(nb =>
          nb.id === notebookId
            ? {
                ...nb,
                sections: nb.sections.map(sec =>
                  sec.id === sectionId ? { ...sec, title: trimmed } : sec
                ),
              }
            : nb
        ),
      }));
    } catch (err) {
      console.error('Failed to rename section', err);
      toast.error('Failed to rename section');
    }
  };

  const handleRenamePage = async (sectionId: string, pageId: string, title: string) => {
    const trimmed = coerceEntityTitle(title, 'page');
    const page = state.notebooks
      .flatMap(nb => nb.sections)
      .flatMap(sec => sec.pages)
      .find(p => p.id === pageId);
    if (!page) return;
    try {
      await api.pages.update(pageId, trimmed, page.content);
      setState(prev => ({
        ...prev,
        notebooks: prev.notebooks.map(nb => ({
          ...nb,
          sections: nb.sections.map(sec =>
            sec.id === sectionId
              ? {
                  ...sec,
                  pages: sec.pages.map(p =>
                    p.id === pageId ? { ...p, title: trimmed } : p
                  ),
                }
              : sec
          ),
        })),
      }));
    } catch (err) {
      console.error('Failed to rename page', err);
      toast.error('Failed to rename page');
    }
  };

  const handleArchiveNotebook = async (id: string) => {
    const nb = state.notebooks.find((n) => n.id === id);
    const ok = await confirm({
      title: 'Archive notebook?',
      message: `“${nb?.title?.trim() || 'Notebook'}” will move to Archived. Restore it from Library → Archived.`,
      confirmLabel: 'Archive',
      variant: 'default',
    });
    if (!ok) return;
    try {
      await api.notebooks.setArchive(id, true);
      await fetchData();
    } catch (err) {
      console.error('Failed to archive notebook', err);
      toast.error('Failed to archive notebook');
    }
  };

  const handleOpenNotebookFromShelf = useCallback(async (
    notebookId: string,
    bookshelfId: string,
    sectionId?: string,
    pageId?: string,
    patch?: { content?: string; title?: string }
  ) => {
    setMainView('notes');
    // Sticky saves must land in the editable note surface, not preview-only.
    if (patch?.content !== undefined) {
      setViewMode('edit');
    }
    setIsAppLoading(true);
    try {
      if (bookshelfId !== activeBookshelfId) {
        skipNextFetchRef.current = true;
        setActiveBookshelfId(bookshelfId);
      }
      const [active, archived] = await Promise.all([
        api.notebooks.list(false, bookshelfId),
        api.notebooks.list(true, bookshelfId),
      ]);
      let notebooks = [...active, ...archived];

      // Sticky save may race the list — apply / inject the content we just wrote.
      if (pageId && notebookId) {
        const hasPage = notebooks.some((nb) =>
          nb.sections.some((s) => s.pages.some((p) => p.id === pageId))
        );
        if (!hasPage && sectionId) {
          const stub: Page = {
            id: pageId,
            title: patch?.title || 'Page',
            content: patch?.content ?? '',
            updatedAt: Date.now(),
          };
          notebooks = notebooks.map((nb) => {
            if (nb.id !== notebookId) return nb;
            const hasSec = nb.sections.some((s) => s.id === sectionId);
            if (!hasSec) {
              return {
                ...nb,
                sections: [
                  ...nb.sections,
                  { id: sectionId, title: "stick'n", pages: [stub] },
                ],
              };
            }
            return {
              ...nb,
              sections: nb.sections.map((sec) =>
                sec.id === sectionId
                  ? { ...sec, pages: [...sec.pages, stub] }
                  : sec
              ),
            };
          });
        } else if (
          patch?.content !== undefined ||
          patch?.title !== undefined
        ) {
          notebooks = notebooks.map((nb) => ({
            ...nb,
            sections: nb.sections.map((sec) => ({
              ...sec,
              pages: sec.pages.map((p) =>
                p.id === pageId
                  ? {
                      ...p,
                      content:
                        patch.content !== undefined ? patch.content : p.content,
                      title: patch.title !== undefined ? patch.title : p.title,
                      updatedAt: Date.now(),
                    }
                  : p
              ),
            })),
          }));
        }
      }

      const nb = notebooks.find((n) => n.id === notebookId);
      // Prefer pageId across the whole book (sectionId can be wrong/stale).
      const located = pageId
        ? nb?.sections
            .flatMap((s) => s.pages.map((p) => ({ page: p, sectionId: s.id })))
            .find((x) => x.page.id === pageId)
        : undefined;
      const section =
        (located && nb?.sections.find((s) => s.id === located.sectionId)) ||
        (sectionId && nb?.sections.find((s) => s.id === sectionId)) ||
        nb?.sections[0];
      const page =
        located?.page ||
        (pageId && section?.pages.find((p) => p.id === pageId)) ||
        section?.pages[0];
      setState((prev) => ({
        ...prev,
        notebooks,
        activeNotebookId: notebookId,
        activeSectionId: section?.id ?? null,
        activePageId: page?.id ?? null,
        secondaryPageId: null,
      }));
    } catch (err) {
      console.error(err);
      toast.error('Could not open notebook');
    } finally {
      setIsAppLoading(false);
    }
  }, [activeBookshelfId, toast]);

  const handleOpenShelfForNotes = (shelfId: string) => {
    setActiveBookshelfId(shelfId);
    setMainView('notes');
  };

  const openFromStickyRef = useRef(handleOpenNotebookFromShelf);
  openFromStickyRef.current = handleOpenNotebookFromShelf;

  useEffect(() => {
    const desktop = window.luminaDesktop;
    if (!desktop?.onOpenPage) return;
    return desktop.onOpenPage((nav) => {
      void openFromStickyRef.current(
        nav.notebookId,
        nav.bookshelfId,
        nav.sectionId,
        nav.pageId,
        { content: nav.content, title: nav.title }
      );
    });
  }, []);

  /** OS "Open with Lumina Notes" / double-click .md file handler (cold start + warm resume). */
  const importIncomingMdRef = useRef<(files: IncomingMarkdownFile[]) => Promise<void>>(
    async () => {}
  );
  importIncomingMdRef.current = async (files: IncomingMarkdownFile[]) => {
    if (!auth.user || !activeBookshelfId || files.length === 0) return;
    const plan = planMarkdownImport(files, null);
    if (!plan) return;
    try {
      const existingBooks = await api.notebooks.list(false, activeBookshelfId);
      const stamp = Date.now();
      let book = existingBooks.find(
        (b) => b.title.trim().toLowerCase() === plan.bookTitle.toLowerCase()
      );
      let nbId: string;
      if (book) {
        nbId = book.id;
      } else {
        nbId = `nb-${stamp}`;
        await api.notebooks.create(nbId, plan.bookTitle, activeBookshelfId);
      }

      let firstSecId: string | undefined;
      let firstPageId: string | undefined;
      let firstPageTitle = '';
      let firstPageContent = '';
      let pageCounter = 0;

      for (let c = 0; c < plan.chapters.length; c += 1) {
        const chap = plan.chapters[c];
        const existingSec = book?.sections.find(
          (s) => s.title.trim().toLowerCase() === chap.title.toLowerCase()
        );
        let secId: string;
        if (existingSec) {
          secId = existingSec.id;
        } else {
          secId = `sec-${stamp}-${c}`;
          await api.sections.create(secId, nbId, chap.title);
        }
        if (!firstSecId) firstSecId = secId;

        for (let p = 0; p < chap.pages.length; p += 1) {
          const pg = chap.pages[p];
          const pageId = `page-${stamp}-${pageCounter++}`;
          await api.pages.create(pageId, secId, pg.title, pg.content);
          if (!firstPageId) {
            firstPageId = pageId;
            firstPageTitle = pg.title;
            firstPageContent = pg.content;
          }
        }
      }

      await openFromStickyRef.current(
        nbId,
        activeBookshelfId,
        firstSecId,
        firstPageId,
        firstPageId ? { title: firstPageTitle, content: firstPageContent } : undefined
      );
      toast.success(
        plan.totalFiles === 1
          ? `Opened "${files[0].name}"`
          : `Opened ${plan.totalFiles} Markdown files`
      );
    } catch (err) {
      console.error('Failed to open incoming Markdown file(s)', err);
      toast.error('Could not open Markdown file');
    }
  };

  useEffect(() => {
    if (!auth.user || !activeBookshelfId) return;
    const desktop = window.luminaDesktop;
    if (!desktop) return;
    let active = true;
    void desktop.consumePendingMdFiles?.().then((pending) => {
      if (active && Array.isArray(pending) && pending.length > 0) {
        void importIncomingMdRef.current(pending);
      }
    });
    const unsub = desktop.onOpenMdFiles?.((files) => {
      if (active && Array.isArray(files) && files.length > 0) {
        void importIncomingMdRef.current(files);
      }
    });
    return () => {
      active = false;
      unsub?.();
    };
  }, [auth.user, activeBookshelfId]);

  /** Sticky ↔ main live mirror (IPC each keystroke). */
  useEffect(() => {
    const desktop = window.luminaDesktop;
    if (!desktop?.onPageSync) return;
    return desktop.onPageSync((patch) => {
      if ((patch.at ?? 0) <= localPageEditAtRef.current) return;
      setState((prev) => {
        const existing = findPageInState(prev, patch.pageId);
        if (
          existing &&
          existing.content === patch.content &&
          (patch.title === undefined || existing.title === patch.title)
        ) {
          return prev;
        }
        let found = false;
        const notebooks = prev.notebooks.map((nb) => ({
          ...nb,
          sections: nb.sections.map((sec) => {
            const hasPage = sec.pages.some((p) => p.id === patch.pageId);
            if (hasPage) {
              found = true;
              return {
                ...sec,
                pages: sec.pages.map((p) =>
                  p.id === patch.pageId
                    ? {
                        ...p,
                        content: patch.content,
                        ...(patch.title !== undefined ? { title: patch.title } : {}),
                        updatedAt: Date.now(),
                      }
                    : p
                ),
              };
            }
            // Sticky created a page main hasn't loaded yet — upsert into section.
            if (patch.sectionId && sec.id === patch.sectionId) {
              found = true;
              return {
                ...sec,
                pages: [
                  ...sec.pages,
                  {
                    id: patch.pageId,
                    title: patch.title || 'Note',
                    content: patch.content,
                    updatedAt: Date.now(),
                  },
                ],
              };
            }
            return sec;
          }),
        }));
        if (!found) return prev;
        return { ...prev, notebooks };
      });
    });
  }, []);

  const handleExportMarkdownPage = useCallback(
    (parts: { book?: string | null; chapter?: string | null; page: string }, content: string) => {
      const stem = buildExportFilename(parts);
      downloadText(stem, pageToMarkdown(parts.page, content));
    },
    []
  );

  const handleUserUpdated = (user: User, token: string) => {
    writeSession(user, token);
    setAuth((a) => ({ ...a, user, token }));
  };

  const handleDeleteSection = async (notebookId: string, sectionId: string) => {
    const nb = state.notebooks.find((n) => n.id === notebookId);
    const sec = nb?.sections.find((s) => s.id === sectionId);
    const ok = await confirm({
      title: 'Remove section?',
      message: `“${sec?.title?.trim() || 'Section'}” and all pages inside it will be permanently deleted.`,
      confirmLabel: 'Remove section',
      variant: 'danger',
    });
    if (!ok) return;
    try {
      await api.sections.delete(sectionId);
      setState(prev => {
        const nb = prev.notebooks.find(n => n.id === notebookId);
        const secIdx = nb?.sections.findIndex(s => s.id === sectionId) ?? -1;
        const remainingSecs = nb ? nb.sections.filter(s => s.id !== sectionId) : [];
        const fallbackSec =
          remainingSecs[secIdx] ?? remainingSecs[secIdx - 1] ?? remainingSecs[0] ?? null;
        const wasActive = prev.activeSectionId === sectionId;
        const nextNotebooks = prev.notebooks.map(n =>
          n.id === notebookId ? { ...n, sections: remainingSecs } : n
        );
        return {
          ...prev,
          notebooks: nextNotebooks,
          activeSectionId: wasActive ? (fallbackSec?.id ?? null) : prev.activeSectionId,
          activePageId: wasActive ? (fallbackSec?.pages[0]?.id ?? null) : prev.activePageId,
          secondaryPageId: secondaryStillValid(prev, nextNotebooks),
        };
      });
    } catch (err) {
      console.error('Failed to delete section', err);
      toast.error('Failed to delete section');
    }
  };

  const [moveRequest, setMoveRequest] = useState<{ item: DragItem; label: string } | null>(null);
  const requestMove = useCallback(
    (item: DragItem, label: string) => setMoveRequest({ item, label }),
    []
  );

  /** Move a page into another chapter — sidebar drag-and-drop or the Move dialog. */
  const handleMovePage = useCallback(
    async (pageId: string, toSectionId: string, destLabel?: string) => {
      try {
        await api.pages.move(pageId, toSectionId);
      } catch (err) {
        console.error('Failed to move page', err);
        toast.error('Could not move the page');
        throw err;
      }
      setState((prev) => {
        const notebooks = movePageLocal(prev.notebooks, pageId, toSectionId);
        const loc = locatePage(notebooks, pageId);
        const wasActive = prev.activePageId === pageId;
        if (wasActive && loc) {
          // Follow the page to its new chapter.
          return {
            ...prev,
            notebooks,
            activeNotebookId: loc.notebookId,
            activeSectionId: loc.sectionId,
          };
        }
        return {
          ...prev,
          notebooks,
          activePageId: wasActive ? null : prev.activePageId,
          secondaryPageId: secondaryStillValid(prev, notebooks),
        };
      });
      toast.success(destLabel ? `Page moved to “${destLabel}”` : 'Page moved');
    },
    [toast]
  );

  /** Move a chapter (and its pages) into another book. */
  const handleMoveSection = useCallback(
    async (sectionId: string, toNotebookId: string, destLabel?: string) => {
      try {
        await api.sections.move(sectionId, toNotebookId);
      } catch (err) {
        console.error('Failed to move chapter', err);
        toast.error('Could not move the chapter');
        throw err;
      }
      setState((prev) => {
        const notebooks = moveSectionLocal(prev.notebooks, sectionId, toNotebookId);
        const stillLoaded = notebooks.some((n) => n.sections.some((s) => s.id === sectionId));
        if (prev.activeSectionId === sectionId) {
          return stillLoaded
            ? { ...prev, notebooks, activeNotebookId: toNotebookId }
            : {
                ...prev,
                notebooks,
                activeSectionId: null,
                activePageId: null,
                secondaryPageId: secondaryStillValid(prev, notebooks),
              };
        }
        return { ...prev, notebooks, secondaryPageId: secondaryStillValid(prev, notebooks) };
      });
      toast.success(destLabel ? `Chapter moved to “${destLabel}”` : 'Chapter moved');
    },
    [toast]
  );

  const handleDeletePage = async (sectionId: string, pageId: string) => {
    const page = state.notebooks
      .flatMap((n) => n.sections)
      .find((s) => s.id === sectionId)
      ?.pages.find((p) => p.id === pageId);
    const ok = await confirm({
      title: 'Remove page?',
      message: `“${page?.title?.trim() || 'Page'}” will be permanently deleted.`,
      confirmLabel: 'Remove page',
      variant: 'danger',
    });
    if (!ok) return;
    try {
      await api.pages.delete(pageId);
      setState(prev => {
        const nb = prev.notebooks.find(n => n.sections.some(s => s.id === sectionId));
        const sec = nb?.sections.find(s => s.id === sectionId);
        const pIdx = sec?.pages.findIndex(p => p.id === pageId) ?? -1;
        const remainingPages = sec ? sec.pages.filter(p => p.id !== pageId) : [];
        const fallbackPage =
          remainingPages[pIdx] ?? remainingPages[pIdx - 1] ?? remainingPages[0] ?? null;
        const wasActive = prev.activePageId === pageId;
        const wasSecondary = prev.secondaryPageId === pageId;
        return {
          ...prev,
          notebooks: prev.notebooks.map(n => ({
            ...n,
            sections: n.sections.map(s =>
              s.id === sectionId ? { ...s, pages: remainingPages } : s
            ),
          })),
          activePageId: wasActive ? (fallbackPage?.id ?? null) : prev.activePageId,
          secondaryPageId: wasSecondary ? null : prev.secondaryPageId,
        };
      });
    } catch (err) {
      console.error('Failed to delete page', err);
      toast.error('Failed to delete page');
    }
  };

  if (auth.isLoading) {
    return (
      <div className="flex h-screen items-center justify-center bg-[var(--app-bg)]">
        <Loader2 className="w-8 h-8 text-brand-600 animate-spin" />
      </div>
    );
  }

  if (!auth.user) {
    if (showAuth || desktopShell) {
      return (
        <Auth
          onAuthSuccess={handleAuthSuccess}
          onBack={
            desktopShell
              ? undefined
              : () => {
                  setDemoPrefill(false);
                  setShowAuth(false);
                }
          }
          prefillDemo={demoPrefill}
        />
      );
    }
    return (
      <React.Suspense
        fallback={
          <div className="flex h-screen items-center justify-center bg-[var(--app-bg)]">
            <Loader2 className="w-8 h-8 text-brand-600 animate-spin" />
          </div>
        }
      >
        <LandingPage
          onGetStarted={() => {
            setDemoPrefill(false);
            setShowAuth(true);
          }}
          onViewDemo={handleViewDemo}
          viewDemoLoading={demoLoginLoading}
        />
      </React.Suspense>
    );
  }

  return (
    <div className="flex h-screen flex-col overflow-hidden font-sans studio-shell notes-atelier text-[var(--app-fg)]">
      <header className="app-topbar flex h-14 shrink-0 select-none items-center justify-between gap-2 px-3 sm:px-5">
        <div className="flex min-w-0 items-center gap-2 sm:gap-4">
          {mainView === 'notes' && (
            <button
              type="button"
              onClick={() => setIsSidebarVisible(!isSidebarVisible)}
              className="app-topbar-btn shrink-0 !p-1.5"
              title="Toggle sidebar"
              aria-label="Toggle sidebar"
            >
              <Menu className="h-5 w-5" />
            </button>
          )}
          <div className="flex min-w-0 shrink-0 items-center gap-2">
            <Logo className="h-6 w-auto" />
            <span className="hidden text-sm font-medium tracking-[0.04em] sm:inline">
              Lumina
            </span>
          </div>
          <nav className="mind-nav" aria-label="Main">
            <button
              type="button"
              onClick={() => setMainView('profile')}
              data-active={mainView === 'profile'}
              className="mind-nav-btn"
              aria-label="Profile"
              title="Profile"
            >
              <UserIcon className="h-3.5 w-3.5" />
              <span className="mind-nav-label">Profile</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setLibrarySession((n) => n + 1);
                setMainView('bookshelf');
              }}
              data-active={mainView === 'bookshelf'}
              className="mind-nav-btn"
              aria-label="Library"
              title="Library"
            >
              <Library className="h-3.5 w-3.5" />
              <span className="mind-nav-label">Library</span>
            </button>
            <button
              type="button"
              onClick={() => setMainView('notes')}
              data-active={mainView === 'notes'}
              className="mind-nav-btn"
              aria-label="Notes"
              title="Notes"
            >
              <BookOpen className="h-3.5 w-3.5" />
              <span className="mind-nav-label">Notes</span>
            </button>
          </nav>
        </div>

        <div className="flex shrink-0 items-center gap-0.5 sm:gap-1">
          {mainView === 'notes' && (
            <>
              <button
                type="button"
                onClick={() => setViewMode('edit')}
                data-active={viewMode === 'edit'}
                className="app-topbar-btn !p-2"
                title="Edit"
                aria-label="Edit"
              >
                <Edit3 className="h-4 w-4" />
              </button>
              {!isCompact ? (
                <button
                  type="button"
                  onClick={() => setViewMode('split')}
                  data-active={viewMode === 'split'}
                  className="app-topbar-btn !p-2"
                  title="Split"
                  aria-label="Split"
                >
                  <Columns className="h-4 w-4" />
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => setViewMode('preview')}
                data-active={viewMode === 'preview'}
                className="app-topbar-btn !p-2"
                title={isCompact ? 'Read' : 'Preview'}
                aria-label={isCompact ? 'Read' : 'Preview'}
              >
                <Eye className="h-4 w-4" />
              </button>
              {!isCompact ? (
                <button
                  type="button"
                  onClick={() => setDualPageOpen((v) => !v)}
                  data-active={dualPageOpen}
                  className="app-topbar-btn !p-2"
                  title="Two pages side by side — Shift+click a page for the right pane"
                  aria-label="Two pages"
                >
                  <SquareSplitHorizontal className="h-4 w-4" />
                </button>
              ) : null}
              <div className="mx-1 hidden h-4 w-px bg-[var(--app-border)] sm:block" />
            </>
          )}

          {mainView === 'notes' && (
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              className="app-topbar-btn"
              title="Search (Ctrl+K)"
            >
              <Search className="h-4 w-4" />
              <span className="hidden lg:inline">Search</span>
              <kbd className="hidden rounded border border-[var(--app-border)] bg-[var(--gutter)] px-1 font-mono text-[10px] lg:inline">
                {typeof navigator !== 'undefined' &&
                /Mac|iPhone|iPod|iPad/i.test(navigator.platform)
                  ? '⌘K'
                  : 'Ctrl+K'}
              </kbd>
            </button>
          )}

          <div className="relative z-[70]" ref={profileMenuRef}>
            <button
              type="button"
              onClick={() => setProfileMenuOpen((o) => !o)}
              aria-expanded={profileMenuOpen}
              aria-haspopup="menu"
              className="app-topbar-btn"
            >
              <UserIcon className="h-4 w-4 shrink-0" aria-hidden />
              <span className="hidden max-w-[80px] truncate text-xs font-medium sm:inline sm:max-w-[120px]">
                {auth.user.name}
              </span>
              <ChevronDown
                className={cn(
                  'hidden h-3.5 w-3.5 shrink-0 opacity-70 transition-transform sm:block',
                  profileMenuOpen && 'rotate-180'
                )}
                aria-hidden
              />
            </button>
            {profileMenuOpen ? (
              <div
                className="studio-panel absolute top-full right-0 z-[80] mt-1 w-52 bg-[var(--paper)] p-1 shadow-[var(--shadow-soft)]"
                role="menu"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMainView('profile');
                    setProfileMenuOpen(false);
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs hover:bg-[var(--gutter)]"
                >
                  <UserIcon className="h-4 w-4 shrink-0 opacity-80" />
                  Profile
                </button>
                <div className="border-t border-[var(--app-border)] px-3 py-2">
                  <div className="truncate text-xs font-semibold">{auth.user.name}</div>
                  <div className="truncate text-[10px] text-[var(--app-muted)]">
                    {auth.user.email}
                  </div>
                </div>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setProfileMenuOpen(false);
                    handleLogout();
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs studio-danger-text transition-colors hover:bg-[var(--danger-soft)]"
                >
                  <LogOut className="h-3 w-3 shrink-0" />
                  Logout
                </button>
              </div>
            ) : null}
          </div>
        </div>
      </header>

      <SearchPanel
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        state={state}
        onNavigate={({ notebookId, sectionId, pageId }) => {
          setMainView('notes');
          setState((s) => ({
            ...s,
            activeNotebookId: notebookId,
            activeSectionId: sectionId,
            activePageId: pageId,
            secondaryPageId: null,
          }));
        }}
      />

      <main className="relative z-0 min-h-0 flex-1 overflow-hidden">
        {isAppLoading && (
          <div className="absolute inset-0 bg-white/80 dark:bg-[var(--app-bg)]/80 backdrop-blur-[1px] z-50 flex items-center justify-center">
            <Loader2 className="w-8 h-8 text-brand-600 animate-spin" />
          </div>
        )}
        {mainView === 'profile' && auth.user ? (
          <React.Suspense
            fallback={
              <div className="flex h-full items-center justify-center">
                <Loader2 className="w-8 h-8 text-brand-600 animate-spin" />
              </div>
            }
          >
            <ProfilePage
              user={auth.user}
              theme={theme}
              onThemeChange={setTheme}
              a11y={a11y}
              onA11yChange={setA11y}
              onBack={() => setMainView('notes')}
              onUserUpdated={handleUserUpdated}
              onLibraryChanged={() => {
                void fetchData();
                void refreshBookshelves();
              }}
              onAccountClosed={() => {
                setMainView('notes');
                handleLogout();
              }}
            />
          </React.Suspense>
        ) : mainView === 'bookshelf' ? (
          <React.Suspense
            fallback={
              <div className="flex h-full items-center justify-center">
                <Loader2 className="w-8 h-8 text-brand-600 animate-spin" />
              </div>
            }
          >
            <BookshelfPage
              key={librarySession}
              bookshelves={bookshelves}
              activeBookshelfId={activeBookshelfId}
              onBack={() => setMainView('notes')}
              onOpenShelfForNotes={handleOpenShelfForNotes}
              onOpenNotebook={handleOpenNotebookFromShelf}
              onLibraryChanged={fetchData}
              onRefreshBookshelves={refreshBookshelves}
            />
          </React.Suspense>
        ) : !activeBookshelfId ? (
          <div className="flex h-full flex-col items-center justify-center px-6 text-[var(--app-muted)]">
            <Library className="mb-4 h-12 w-12 text-[var(--spine)]" />
            <p className="mb-4 max-w-md text-center font-display text-lg text-[var(--app-fg)]">
              Open a storage unit
            </p>
            <p className="mb-6 max-w-md text-center text-sm">
              {bookshelves.length === 0
                ? 'In Library, add a storage unit, put books on its shelves, then open one in Notes to write.'
                : 'Open a storage unit in Library — its books become the notebooks you write in Notes.'}
            </p>
            <button
              type="button"
              onClick={() => setMainView('bookshelf')}
              className="studio-btn-primary"
            >
              Open Library
            </button>
          </div>
        ) : (
          <React.Suspense
            fallback={
              <div className="flex h-full items-center justify-center">
                <Loader2 className="w-8 h-8 text-brand-600 animate-spin" />
              </div>
            }
          >
            {isCompact ? (
          <div className="relative h-full">
            {isSidebarVisible ? (
              <div className="notes-mobile-drawer" role="dialog" aria-label="Notebooks">
                <button
                  type="button"
                  className="absolute inset-0 bg-black/35"
                  aria-label="Close notebook list"
                  onClick={() => setIsSidebarVisible(false)}
                />
                <div className="notes-mobile-drawer-panel">
                  <Sidebar
                    notebooks={state.notebooks.filter((nb) => !nb.archived)}
                    activeNotebookId={state.activeNotebookId}
                    activeSectionId={state.activeSectionId}
                    activePageId={state.activePageId}
                    secondaryPageId={state.secondaryPageId}
                    dualPageOpen={false}
                    onSelectNotebook={(id) =>
                      setState((s) => ({ ...s, activeNotebookId: id }))
                    }
                    onSelectSection={(id) =>
                      setState((s) => ({ ...s, activeSectionId: id }))
                    }
                    onSelectPage={(id) => {
                      setState((s) => ({ ...s, activePageId: id }));
                      setIsSidebarVisible(false);
                    }}
                    onAddNotebook={handleAddNotebook}
                    onAddSection={handleAddSection}
                    onAddPage={handleAddPage}
                    onArchiveNotebook={handleArchiveNotebook}
                    onDeleteSection={handleDeleteSection}
                    onDeletePage={handleDeletePage}
                    onRenameNotebook={handleRenameNotebook}
                    onRenameSection={handleRenameSection}
                    onRenamePage={handleRenamePage}
                    onMovePage={(id, to) => void handleMovePage(id, to).catch(() => {})}
                    onMoveSection={(id, to) => void handleMoveSection(id, to).catch(() => {})}
                    onRequestMove={requestMove}
                  />
                </div>
              </div>
            ) : null}
            {activePage && state.activePageId ? (
              <NotePanel
                key={state.activePageId}
                page={activePage}
                path={notePath}
                viewMode={viewMode === 'split' ? 'preview' : viewMode}
                onTitleChange={(t) => updatePageTitleById(state.activePageId!, t)}
                onContentChange={(c) =>
                  updatePageContentById(state.activePageId!, c)
                }
                onPrint={() => handlePrintPrimary()}
                onExportPdf={handleExportPdfPrimary}
                onExportMarkdown={() =>
                  handleExportMarkdownPage(
                    {
                      book: notePath.bookTitle,
                      chapter: notePath.chapterTitle,
                      page: activePage.title,
                    },
                    activePage.content
                  )
                }
                pdfExporting={pdfExportingPrimary}
              />
            ) : (
              <div className="flex h-full flex-col items-center justify-center gap-4 px-6 text-[var(--app-muted)]">
                <BookOpen className="h-10 w-10 text-[var(--spine)]" />
                <p className="max-w-xs text-center text-sm leading-relaxed">
                  Open the menu to pick a book and page — then read your Markdown notes
                  on the go.
                </p>
                <button
                  type="button"
                  className="studio-btn-primary"
                  onClick={() => setIsSidebarVisible(true)}
                >
                  Browse notes
                </button>
              </div>
            )}
          </div>
        ) : (
          <PanelGroup orientation="horizontal" className="h-full">
            {isSidebarVisible && (
              <>
                <Panel
                  defaultSize="33.333%"
                  minSize="15%"
                  maxSize="50%"
                  className="min-w-0"
                >
                  <Sidebar
                    notebooks={state.notebooks.filter((nb) => !nb.archived)}
                    activeNotebookId={state.activeNotebookId}
                    activeSectionId={state.activeSectionId}
                    activePageId={state.activePageId}
                    secondaryPageId={state.secondaryPageId}
                    dualPageOpen={dualPageOpen}
                    onSelectNotebook={(id) =>
                      setState((s) => ({ ...s, activeNotebookId: id }))
                    }
                    onSelectSection={(id) =>
                      setState((s) => ({ ...s, activeSectionId: id }))
                    }
                    onSelectPage={(id, asSecondary) => {
                      setState((s) => {
                        if (dualPageOpen && asSecondary && id !== s.activePageId) {
                          return { ...s, secondaryPageId: id };
                        }
                        return { ...s, activePageId: id };
                      });
                    }}
                    onAddNotebook={handleAddNotebook}
                    onAddSection={handleAddSection}
                    onAddPage={handleAddPage}
                    onArchiveNotebook={handleArchiveNotebook}
                    onDeleteSection={handleDeleteSection}
                    onDeletePage={handleDeletePage}
                    onRenameNotebook={handleRenameNotebook}
                    onRenameSection={handleRenameSection}
                    onRenamePage={handleRenamePage}
                    onMovePage={(id, to) => void handleMovePage(id, to).catch(() => {})}
                    onMoveSection={(id, to) => void handleMoveSection(id, to).catch(() => {})}
                    onRequestMove={requestMove}
                  />
                </Panel>
                <PanelResizeHandle className="w-1.5 shrink-0 cursor-col-resize bg-[var(--gutter)] transition-colors hover:bg-brand-200 dark:hover:bg-brand-800" />
              </>
            )}

            <Panel
              defaultSize={isSidebarVisible ? '66.667%' : '100%'}
              minSize={isSidebarVisible ? '45%' : '100%'}
              className="min-w-0"
            >
              {activePage && state.activePageId ? (
                dualPageOpen ? (
                  <PanelGroup orientation="horizontal" className="h-full">
                    <Panel defaultSize="50%" minSize="22%" className="min-w-0">
                      <NotePanel
                        key={state.activePageId}
                        page={activePage}
                        path={notePath}
                        paneLabel="Left"
                        viewMode={viewMode}
                        onTitleChange={(t) => updatePageTitleById(state.activePageId!, t)}
                        onContentChange={(c) =>
                          updatePageContentById(state.activePageId!, c)
                        }
                        onPrint={() => handlePrintPrimary()}
                        onExportPdf={handleExportPdfPrimary}
                        onExportMarkdown={() =>
                          handleExportMarkdownPage(
                            {
                              book: notePath.bookTitle,
                              chapter: notePath.chapterTitle,
                              page: activePage.title,
                            },
                            activePage.content
                          )
                        }
                        pdfExporting={pdfExportingPrimary}
                      />
                    </Panel>
                    <PanelResizeHandle className="w-1.5 shrink-0 cursor-col-resize bg-[var(--gutter)] transition-colors hover:bg-brand-200 dark:hover:bg-brand-800" />
                    <Panel defaultSize="50%" minSize="22%" className="min-w-0">
                      {secondaryPage && state.secondaryPageId ? (
                        <NotePanel
                          page={secondaryPage}
                          path={secondaryPath}
                          paneLabel="Right"
                          viewMode={viewMode}
                          onTitleChange={(t) =>
                            updatePageTitleById(state.secondaryPageId!, t)
                          }
                          onContentChange={(c) =>
                            updatePageContentById(state.secondaryPageId!, c)
                          }
                          onPrint={() => handlePrintSecondary()}
                          onExportPdf={handleExportPdfSecondary}
                          onExportMarkdown={() =>
                            handleExportMarkdownPage(
                              {
                                book: secondaryPath.bookTitle,
                                chapter: secondaryPath.chapterTitle,
                                page: secondaryPage.title,
                              },
                              secondaryPage.content
                            )
                          }
                          pdfExporting={pdfExportingSecondary}
                        />
                      ) : (
                        <div className="flex h-full flex-col items-center justify-center border-l border-[var(--app-border)] bg-gray-50 px-6 text-center text-gray-500 dark:bg-[var(--app-surface)]/80 dark:text-[var(--app-muted)]">
                          <SquareSplitHorizontal className="w-12 h-12 text-brand-300 dark:text-brand-600 mb-4" />
                          <p className="mb-2 text-sm font-medium text-gray-700 dark:text-[var(--app-fg)]">
                            Second page
                          </p>
                          <p className="text-xs leading-relaxed max-w-[260px]">
                            Hold{' '}
                            <kbd className="rounded border border-gray-200 bg-white px-1.5 py-0.5 font-mono text-[10px] text-gray-800 dark:border-[var(--app-border)] dark:bg-[var(--app-surface)] dark:text-[var(--app-fg)]">
                              Shift
                            </kbd>{' '}
                            and click a page in the sidebar to open it here — compare
                            notes, questions vs answers, or two related topics at once.
                          </p>
                        </div>
                      )}
                    </Panel>
                  </PanelGroup>
                ) : (
                  <NotePanel
                    key={state.activePageId}
                    page={activePage}
                    path={notePath}
                    viewMode={viewMode}
                    onTitleChange={(t) => updatePageTitleById(state.activePageId!, t)}
                    onContentChange={(c) =>
                      updatePageContentById(state.activePageId!, c)
                    }
                    onPrint={() => handlePrintPrimary()}
                    onExportPdf={handleExportPdfPrimary}
                    onExportMarkdown={() =>
                      handleExportMarkdownPage(
                        {
                          book: notePath.bookTitle,
                          chapter: notePath.chapterTitle,
                          page: activePage.title,
                        },
                        activePage.content
                      )
                    }
                    pdfExporting={pdfExportingPrimary}
                  />
                )
              ) : (
                <div className="flex h-full flex-col items-center justify-center px-6 text-[var(--app-muted)]">
                  <div className="paper-page flex max-w-md flex-col items-center rounded-2xl border border-[var(--app-border)] p-10 text-center">
                    <BookOpen className="mb-4 h-10 w-10 text-[var(--spine)]" />
                    <h2 className="font-display text-2xl font-medium tracking-tight text-[var(--app-fg)]">
                      Begin typing
                    </h2>
                    <p className="mt-2 text-sm leading-relaxed tracking-[0.02em]">
                      Open a book, chapter, and page — or speak a thought into Markdown.
                      The Acoustic Pillar waits without noise.
                    </p>
                  </div>
                </div>
              )}
            </Panel>
          </PanelGroup>
            )}
          </React.Suspense>
        )}
      </main>

      {/* Footer / Status Bar */}
      <footer className="hidden h-6 shrink-0 select-none items-center justify-between border-t border-[var(--app-border)] bg-[var(--app-surface)] px-4 text-[10px] font-semibold uppercase tracking-widest text-[var(--app-muted)] sm:flex">
        <div className="flex items-center gap-4">
          <span>Ready</span>
          {activeNotebook ? (
            <span className="normal-case tracking-normal font-medium">
              {activeNotebook.title}
              {activeSection ? ` · ${activeSection.title}` : ''}
            </span>
          ) : null}
        </div>
        <div className="flex items-center gap-4">
          <span>
            {mainView === 'notes'
              ? 'Acoustic pillar'
              : mainView === 'bookshelf'
                ? 'Library'
                : 'Inner resonance'}
          </span>
        </div>
      </footer>

      <InstallPrompt />
      {moveRequest ? (
        <React.Suspense fallback={null}>
          <MoveDialog
            item={moveRequest.item}
            itemLabel={moveRequest.label}
            onClose={() => setMoveRequest(null)}
            onMove={(destId, destLabel) =>
              moveRequest.item.kind === 'page'
                ? handleMovePage(moveRequest.item.id, destId, destLabel)
                : handleMoveSection(moveRequest.item.id, destId, destLabel)
            }
          />
        </React.Suspense>
      ) : null}
    </div>
  );
}
