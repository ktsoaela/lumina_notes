import { describe, expect, it } from 'vitest';
import {
  isMarkdownFileName,
  planMarkdownImport,
  resolveMarkdownTarget,
  shouldSkipPath,
} from './markdownFolderImport';

describe('markdownFolderImport', () => {
  it('recognizes .md and .markdown case-insensitively', () => {
    expect(isMarkdownFileName('notes.md')).toBe(true);
    expect(isMarkdownFileName('README.MARKDOWN')).toBe(true);
    expect(isMarkdownFileName('image.png')).toBe(false);
  });

  it('skips hidden dotfiles, dot-folders, and node_modules', () => {
    expect(shouldSkipPath('.git/config.md')).toBe(true);
    expect(shouldSkipPath('docs/.obsidian/app.md')).toBe(true);
    expect(shouldSkipPath('node_modules/pkg/README.md')).toBe(true);
    expect(shouldSkipPath('guides/setup.md')).toBe(false);
  });

  it('maps folder hierarchy to Book / Chapter / Page', () => {
    expect(
      resolveMarkdownTarget(
        { relativePath: 'README.md', name: 'README.md', content: '# Hi' },
        'Engineering'
      )
    ).toEqual({
      bookTitle: 'Engineering',
      chapterTitle: 'General',
      pageTitle: 'README',
    });

    expect(
      resolveMarkdownTarget(
        { relativePath: 'Guides/API/auth.md', name: 'auth.md', content: 'Body' },
        'Engineering'
      )
    ).toEqual({
      bookTitle: 'Engineering',
      chapterTitle: 'Guides / API',
      pageTitle: 'auth',
    });
  });

  it('maps loose files to Imported / Markdown', () => {
    expect(
      resolveMarkdownTarget({
        relativePath: 'meeting.md',
        name: 'meeting.md',
        content: '# Standup',
      })
    ).toEqual({
      bookTitle: 'Imported',
      chapterTitle: 'Markdown',
      pageTitle: 'meeting',
    });
  });

  it('plans a multi-folder import with General first and skips non-md/hidden files', () => {
    const plan = planMarkdownImport(
      [
        { relativePath: 'Guides/install.md', name: 'install.md', content: '# Install' },
        { relativePath: 'README.md', name: 'README.md', content: '# Root' },
        { relativePath: '.obsidian/workspace.md', name: 'workspace.md', content: 'skip' },
        { relativePath: 'logo.png', name: 'logo.png', content: 'binary' },
        { relativePath: 'API/v1/users.markdown', name: 'users.markdown', content: 'Users' },
      ],
      'My Docs'
    );

    expect(plan).not.toBeNull();
    expect(plan!.bookTitle).toBe('My Docs');
    expect(plan!.totalFiles).toBe(3);
    expect(plan!.totalPages).toBe(3);
    expect(plan!.chapters.map((c) => c.title)).toEqual(['General', 'API / v1', 'Guides']);
    expect(plan!.chapters[0].pages[0].title).toBe('README');
    expect(plan!.chapters[1].pages[0].title).toBe('users');
    expect(plan!.chapters[2].pages[0].title).toBe('install');
  });
});
