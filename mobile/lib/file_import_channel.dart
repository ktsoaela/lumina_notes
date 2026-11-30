import 'dart:async';
import 'dart:io' show Platform;

import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:flutter/services.dart';

import 'markdown_import.dart';

/// Native Android bridge for:
/// - Picking one or more `.md` files (`ACTION_OPEN_DOCUMENT`)
/// - Picking a folder of `.md` files (`ACTION_OPEN_DOCUMENT_TREE`)
/// - Receiving `.md` files opened via "Open with Lumina Notes" or Android Share
class FileImportChannel {
  static const _method = MethodChannel('com.lumina.notes/files');
  static const _events = EventChannel('com.lumina.notes/incoming_files');

  static bool get isSupported => !kIsWeb && Platform.isAndroid;

  static Future<List<ImportedMarkdownFile>?> pickMarkdownFiles() async {
    if (!isSupported) return null;
    try {
      final raw = await _method.invokeListMethod<Object?>('pickMarkdownFiles');
      if (raw == null) return null;
      return raw
          .whereType<Map<Object?, Object?>>()
          .map(ImportedMarkdownFile.fromMap)
          .toList();
    } on MissingPluginException {
      return null;
    }
  }

  static Future<({String rootName, List<ImportedMarkdownFile> files})?> pickMarkdownFolder() async {
    if (!isSupported) return null;
    try {
      final raw = await _method.invokeMapMethod<Object?, Object?>('pickMarkdownFolder');
      if (raw == null) return null;
      final rootName = (raw['rootName'] as String? ?? 'Imported Folder').trim();
      final list = (raw['files'] as List<Object?>? ?? const <Object?>[])
          .whereType<Map<Object?, Object?>>()
          .map((m) => ImportedMarkdownFile.fromMap(m, defaultRoot: rootName))
          .toList();
      return (rootName: rootName, files: list);
    } on MissingPluginException {
      return null;
    }
  }

  static Future<ImportedMarkdownFile?> getInitialFile() async {
    if (!isSupported) return null;
    try {
      final raw = await _method.invokeMapMethod<Object?, Object?>('getInitialFile');
      if (raw == null) return null;
      return ImportedMarkdownFile.fromMap(raw);
    } on MissingPluginException {
      return null;
    }
  }

  static Stream<ImportedMarkdownFile> incomingFiles() {
    if (!isSupported) return const Stream.empty();
    return _events.receiveBroadcastStream().transform(
      StreamTransformer<dynamic, ImportedMarkdownFile>.fromHandlers(
        handleData: (data, sink) {
          if (data is Map<Object?, Object?>) {
            sink.add(ImportedMarkdownFile.fromMap(data));
          }
        },
        handleError: (_, _, _) {
          // Ignore MissingPluginException in widget tests / non-Android hosts.
        },
      ),
    );
  }
}
