import 'package:drift/native.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:lumina_notes/data/local_db.dart';
import 'package:lumina_notes/data/local_repository.dart';
import 'package:lumina_notes/markdown_import.dart';

void main() {
  late LocalDb db;
  late LocalRepository repo;
  late String shelfId;

  setUp(() async {
    db = LocalDb.forTesting(NativeDatabase.memory());
    repo = LocalRepository(db);
    final shelf = await repo.createBookshelf('Main');
    shelfId = shelf.id;
  });

  tearDown(() => db.close());

  test('resolveMarkdownTarget names book and chapter from folder tree', () {
    final rootFile = resolveMarkdownTarget(
      const ImportedMarkdownFile(
        name: 'overview.md',
        relativePath: 'overview.md',
        rootFolderName: 'Physics 101',
        content: '# Overview',
      ),
    );
    expect(rootFile.bookName, 'Physics 101');
    expect(rootFile.chapterName, 'General');
    expect(rootFile.pageTitle, 'overview');

    final chapterFile = resolveMarkdownTarget(
      const ImportedMarkdownFile(
        name: 'lec1.md',
        relativePath: 'Thermodynamics/lec1.md',
        rootFolderName: 'Physics 101',
        content: '# Lecture 1',
      ),
    );
    expect(chapterFile.bookName, 'Physics 101');
    expect(chapterFile.chapterName, 'Thermodynamics');
    expect(chapterFile.pageTitle, 'lec1');

    final nestedFile = resolveMarkdownTarget(
      const ImportedMarkdownFile(
        name: 'lab.markdown',
        relativePath: 'Thermodynamics/Labs/lab.markdown',
        rootFolderName: 'Physics 101',
        content: '# Lab',
      ),
    );
    expect(nestedFile.bookName, 'Physics 101');
    expect(nestedFile.chapterName, 'Thermodynamics / Labs');
    expect(nestedFile.pageTitle, 'lab');
  });

  test('importMarkdownFiles creates book, chapters, and pages from directory tree', () async {
    final summary = await importMarkdownFiles(
      repo: repo,
      bookshelfId: shelfId,
      files: const [
        ImportedMarkdownFile(
          name: 'README.md',
          relativePath: 'README.md',
          rootFolderName: 'Field Guide',
          content: '# Field Guide\nWelcome',
        ),
        ImportedMarkdownFile(
          name: 'plants.md',
          relativePath: 'Botany/plants.md',
          rootFolderName: 'Field Guide',
          content: '# Plants\nFerns',
        ),
        ImportedMarkdownFile(
          name: 'trees.md',
          relativePath: 'Botany/trees.md',
          rootFolderName: 'Field Guide',
          content: '# Trees\nOak',
        ),
        ImportedMarkdownFile(
          name: 'ignore.png',
          relativePath: 'Botany/ignore.png',
          rootFolderName: 'Field Guide',
          content: 'binary',
        ),
      ],
    );

    expect(summary.booksCreated, 1);
    expect(summary.chaptersCreated, 2); // General + Botany
    expect(summary.pagesImported, 3);
    expect(summary.firstNotebook?.name, 'Field Guide');

    final books = await repo.notebooks(shelfId);
    expect(books.length, 1);
    final sections = await repo.sections(books.first.id);
    expect(sections.map((s) => s.name).toSet(), {'General', 'Botany'});

    final botany = sections.firstWhere((s) => s.name == 'Botany');
    final pages = await repo.pages(botany.id);
    expect(pages.map((p) => p.title).toSet(), {'plants', 'trees'});
    expect(pages.firstWhere((p) => p.title == 'plants').content, '# Plants\nFerns');
  });

  test('importMarkdownFiles reuses existing book and chapter names', () async {
    final existingBook = await repo.createNotebook(shelfId, 'Imported');
    await repo.createSection(existingBook.id, 'Markdown');

    final summary = await importMarkdownFiles(
      repo: repo,
      bookshelfId: shelfId,
      files: const [
        ImportedMarkdownFile(name: 'quick-note.md', content: '# Quick\nHello'),
      ],
    );

    expect(summary.booksCreated, 0);
    expect(summary.chaptersCreated, 0);
    expect(summary.pagesImported, 1);
    expect(summary.firstNotebook?.id, existingBook.id);
  });
}
