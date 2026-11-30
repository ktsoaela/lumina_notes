import 'data/models.dart';
import 'data/notes_repository.dart';

/// A single Markdown file read from Android SAF, share sheet, or tests.
class ImportedMarkdownFile {
  const ImportedMarkdownFile({
    required this.name,
    required this.content,
    this.relativePath,
    this.rootFolderName,
  });

  final String name;
  final String content;

  /// Path relative to the selected root folder (e.g. `Chapter 1/intro.md`).
  final String? relativePath;

  /// Display name of the folder picked by the user (used as the Book title).
  final String? rootFolderName;

  factory ImportedMarkdownFile.fromMap(Map<Object?, Object?> raw, {String? defaultRoot}) {
    return ImportedMarkdownFile(
      name: (raw['name'] as String? ?? 'Untitled.md').trim(),
      content: raw['content'] as String? ?? '',
      relativePath: (raw['relativePath'] as String?)?.trim(),
      rootFolderName: ((raw['rootFolderName'] as String?) ?? defaultRoot)?.trim(),
    );
  }
}

/// Resolved destination in the Lumina hierarchy for one Markdown file.
class ResolvedMarkdownTarget {
  const ResolvedMarkdownTarget({
    required this.bookName,
    required this.chapterName,
    required this.pageTitle,
  });

  final String bookName;
  final String chapterName;
  final String pageTitle;
}

class MarkdownImportSummary {
  const MarkdownImportSummary({
    required this.booksCreated,
    required this.chaptersCreated,
    required this.pagesImported,
    this.firstNotebook,
    this.firstSectionId,
    this.firstPageId,
  });

  final int booksCreated;
  final int chaptersCreated;
  final int pagesImported;
  final Notebook? firstNotebook;
  final String? firstSectionId;
  final String? firstPageId;
}

bool isMarkdownFilename(String name) {
  final lower = name.trim().toLowerCase();
  return lower.endsWith('.md') || lower.endsWith('.markdown');
}

/// Strips `.md` / `.markdown` and falls back to the first `# Heading` or `Untitled`.
String derivePageTitle(String filename, String content) {
  var base = filename.trim();
  if (base.contains('/')) base = base.split('/').last;
  if (base.contains('\\')) base = base.split('\\').last;
  base = base.replaceFirst(RegExp(r'\.(md|markdown)$', caseSensitive: false), '').trim();
  if (base.isNotEmpty) return base;

  for (final line in content.split('\n')) {
    final trimmed = line.trim();
    if (trimmed.startsWith('#')) {
      final heading = trimmed.replaceFirst(RegExp(r'^#+\s*'), '').trim();
      if (heading.isNotEmpty) return heading;
    }
  }
  return 'Untitled';
}

/// Maps a file's folder structure to `(Book, Chapter, Page)`:
/// - Folder import (`rootFolderName` set):
///   - `notes.md` → Book: `<rootFolderName>`, Chapter: `General`, Page: `notes`
///   - `Chapter 1/intro.md` → Book: `<rootFolderName>`, Chapter: `Chapter 1`, Page: `intro`
///   - `Part 1/Sub/intro.md` → Book: `<rootFolderName>`, Chapter: `Part 1 / Sub`, Page: `intro`
/// - Loose `.md` file import (`rootFolderName` empty):
///   - Book: `Imported`, Chapter: `Markdown`, Page: `<filename without .md>`
ResolvedMarkdownTarget resolveMarkdownTarget(
  ImportedMarkdownFile file, {
  String defaultBook = 'Imported',
  String defaultChapterForLoose = 'Markdown',
  String defaultChapterForFolder = 'General',
}) {
  final root = file.rootFolderName?.trim();
  final rel = (file.relativePath ?? file.name).replaceAll('\\', '/').trim();
  final segments = rel.split('/').where((s) => s.trim().isNotEmpty).toList();
  final filename = segments.isNotEmpty ? segments.last : file.name;
  final dirSegments = segments.length > 1 ? segments.sublist(0, segments.length - 1) : const <String>[];

  final pageTitle = derivePageTitle(filename, file.content);

  if (root != null && root.isNotEmpty) {
    final chapter = dirSegments.isEmpty ? defaultChapterForFolder : dirSegments.join(' / ');
    return ResolvedMarkdownTarget(bookName: root, chapterName: chapter, pageTitle: pageTitle);
  }

  if (dirSegments.isNotEmpty) {
    final book = dirSegments.first;
    final chapter = dirSegments.length > 1
        ? dirSegments.sublist(1).join(' / ')
        : defaultChapterForFolder;
    return ResolvedMarkdownTarget(bookName: book, chapterName: chapter, pageTitle: pageTitle);
  }

  return ResolvedMarkdownTarget(
    bookName: defaultBook,
    chapterName: defaultChapterForLoose,
    pageTitle: pageTitle,
  );
}

/// Imports one or more Markdown files into [repo] on [bookshelfId], creating or
/// reusing Books and Chapters named after the directory structure.
Future<MarkdownImportSummary> importMarkdownFiles({
  required NotesRepository repo,
  required String bookshelfId,
  required List<ImportedMarkdownFile> files,
  bool filterByExtension = true,
}) async {
  final candidates = filterByExtension
      ? files.where((f) => isMarkdownFilename(f.name) || (f.relativePath != null && isMarkdownFilename(f.relativePath!))).toList()
      : files;

  if (candidates.isEmpty) {
    return const MarkdownImportSummary(booksCreated: 0, chaptersCreated: 0, pagesImported: 0);
  }

  // Ensure shelf exists (callers normally pass an existing shelf id).
  final existingBooks = await repo.notebooks(bookshelfId);
  final bookByName = <String, Notebook>{
    for (final b in existingBooks) b.name.trim().toLowerCase(): b,
  };
  final sectionsByBook = <String, Map<String, Section>>{};

  var booksCreated = 0;
  var chaptersCreated = 0;
  var pagesImported = 0;
  Notebook? firstNotebook;
  String? firstSectionId;
  String? firstPageId;

  for (final file in candidates) {
    final target = resolveMarkdownTarget(file);
    final bookKey = target.bookName.trim().toLowerCase();

    var book = bookByName[bookKey];
    if (book == null) {
      book = await repo.createNotebook(bookshelfId, target.bookName);
      bookByName[bookKey] = book;
      booksCreated++;
    }

    var sectionMap = sectionsByBook[book.id];
    if (sectionMap == null) {
      final existingSections = await repo.sections(book.id);
      sectionMap = <String, Section>{
        for (final s in existingSections) s.name.trim().toLowerCase(): s,
      };
      sectionsByBook[book.id] = sectionMap;
    }

    final chapKey = target.chapterName.trim().toLowerCase();
    var section = sectionMap[chapKey];
    if (section == null) {
      section = await repo.createSection(book.id, target.chapterName);
      sectionMap[chapKey] = section;
      chaptersCreated++;
    }

    final created = await repo.createPage(section.id, target.pageTitle);
    await repo.savePage(created.copyWith(title: target.pageTitle, content: file.content));
    pagesImported++;

    firstNotebook ??= book;
    firstSectionId ??= section.id;
    firstPageId ??= created.id;
  }

  return MarkdownImportSummary(
    booksCreated: booksCreated,
    chaptersCreated: chaptersCreated,
    pagesImported: pagesImported,
    firstNotebook: firstNotebook,
    firstSectionId: firstSectionId,
    firstPageId: firstPageId,
  );
}
