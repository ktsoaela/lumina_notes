package com.lumina.lumina_notes

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.DocumentsContract
import android.provider.OpenableColumns
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.EventChannel
import io.flutter.plugin.common.MethodChannel
import java.io.BufferedReader
import java.io.InputStreamReader
import kotlin.concurrent.thread

class MainActivity : FlutterActivity() {
    companion object {
        private const val METHOD_CHANNEL = "com.lumina.notes/files"
        private const val EVENT_CHANNEL = "com.lumina.notes/incoming_files"
        private const val REQ_PICK_FILES = 4101
        private const val REQ_PICK_FOLDER = 4102
        private const val MAX_FILE_BYTES = 20 * 1024 * 1024 // 20 MB per file
    }

    private var pendingResult: MethodChannel.Result? = null
    private var incomingSink: EventChannel.EventSink? = null
    private var initialIncomingFile: Map<String, Any?>? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        extractIncomingMarkdown(intent)?.let { initialIncomingFile = it }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        extractIncomingMarkdown(intent)?.let { payload ->
            val sink = incomingSink
            if (sink != null) {
                sink.success(payload)
            } else {
                initialIncomingFile = payload
            }
        }
    }

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)

        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, METHOD_CHANNEL)
            .setMethodCallHandler { call, result ->
                when (call.method) {
                    "pickMarkdownFiles" -> {
                        if (pendingResult != null) {
                            result.error("BUSY", "Another picker is already open", null)
                            return@setMethodCallHandler
                        }
                        pendingResult = result
                        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                            addCategory(Intent.CATEGORY_OPENABLE)
                            type = "*/*"
                            putExtra(
                                Intent.EXTRA_MIME_TYPES,
                                arrayOf("text/markdown", "text/x-markdown", "text/plain", "application/octet-stream")
                            )
                            putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
                        }
                        startActivityForResult(intent, REQ_PICK_FILES)
                    }

                    "pickMarkdownFolder" -> {
                        if (pendingResult != null) {
                            result.error("BUSY", "Another picker is already open", null)
                            return@setMethodCallHandler
                        }
                        pendingResult = result
                        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).apply {
                            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                        }
                        startActivityForResult(intent, REQ_PICK_FOLDER)
                    }

                    "getInitialFile" -> {
                        val file = initialIncomingFile
                        initialIncomingFile = null
                        result.success(file)
                    }

                    else -> result.notImplemented()
                }
            }

        EventChannel(flutterEngine.dartExecutor.binaryMessenger, EVENT_CHANNEL)
            .setStreamHandler(object : EventChannel.StreamHandler {
                override fun onListen(arguments: Any?, events: EventChannel.EventSink?) {
                    incomingSink = events
                }

                override fun onCancel(arguments: Any?) {
                    incomingSink = null
                }
            })
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode != REQ_PICK_FILES && requestCode != REQ_PICK_FOLDER) return

        val callback = pendingResult
        pendingResult = null
        if (callback == null) return

        if (resultCode != Activity.RESULT_OK || data == null) {
            callback.success(null)
            return
        }

        when (requestCode) {
            REQ_PICK_FILES -> {
                thread {
                    try {
                        val uris = mutableListOf<Uri>()
                        data.clipData?.let { clip ->
                            for (i in 0 until clip.itemCount) {
                                clip.getItemAt(i)?.uri?.let { uris.add(it) }
                            }
                        }
                        if (uris.isEmpty()) {
                            data.data?.let { uris.add(it) }
                        }
                        val files = uris.mapNotNull { uri -> readMarkdownUri(uri) }
                        runOnUiThread { callback.success(files) }
                    } catch (e: Exception) {
                        runOnUiThread { callback.error("READ_ERROR", e.message ?: "Failed to read file", null) }
                    }
                }
            }

            REQ_PICK_FOLDER -> {
                val treeUri = data.data
                if (treeUri == null) {
                    callback.success(null)
                    return
                }
                thread {
                    try {
                        val rootDocId = DocumentsContract.getTreeDocumentId(treeUri)
                        val rootName = queryTreeRootName(treeUri, rootDocId)
                        val files = mutableListOf<Map<String, Any?>>()
                        walkDocumentTree(treeUri, rootDocId, "", rootName, files)
                        runOnUiThread {
                            callback.success(
                                mapOf(
                                    "rootName" to rootName,
                                    "files" to files
                                )
                            )
                        }
                    } catch (e: Exception) {
                        runOnUiThread { callback.error("FOLDER_ERROR", e.message ?: "Failed to scan folder", null) }
                    }
                }
            }
        }
    }

    private fun extractIncomingMarkdown(intent: Intent?): Map<String, Any?>? {
        if (intent == null) return null
        val action = intent.action ?: return null

        // Ignore lumina://pair deep links (handled by app_links)
        if (intent.data?.scheme == "lumina") return null

        return when (action) {
            Intent.ACTION_VIEW -> {
                val uri = intent.data ?: return null
                readMarkdownUri(uri)
            }

            Intent.ACTION_SEND -> {
                val streamUri = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)
                } else {
                    @Suppress("DEPRECATION")
                    intent.getParcelableExtra(Intent.EXTRA_STREAM)
                }
                if (streamUri != null) {
                    readMarkdownUri(streamUri)
                } else {
                    val sharedText = intent.getStringExtra(Intent.EXTRA_TEXT)
                    if (!sharedText.isNullOrBlank()) {
                        val subject = intent.getStringExtra(Intent.EXTRA_SUBJECT)?.trim()
                        val name = if (!subject.isNullOrEmpty()) "$subject.md" else "Shared note.md"
                        mapOf(
                            "name" to name,
                            "relativePath" to name,
                            "content" to sharedText
                        )
                    } else {
                        null
                    }
                }
            }

            else -> null
        }
    }

    private fun readMarkdownUri(uri: Uri): Map<String, Any?>? {
        val name = queryDisplayName(uri) ?: uri.lastPathSegment?.substringAfterLast('/') ?: "Untitled.md"
        val content = readTextFromUri(uri) ?: return null
        return mapOf(
            "name" to name,
            "relativePath" to name,
            "content" to content
        )
    }

    private fun queryDisplayName(uri: Uri): String? {
        return try {
            contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
                if (c.moveToFirst()) c.getString(0) else null
            }
        } catch (_: Exception) {
            null
        }
    }

    private fun queryTreeRootName(treeUri: Uri, rootDocId: String): String {
        val docUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, rootDocId)
        val queried = try {
            contentResolver.query(
                docUri,
                arrayOf(DocumentsContract.Document.COLUMN_DISPLAY_NAME),
                null,
                null,
                null
            )?.use { c ->
                if (c.moveToFirst()) c.getString(0) else null
            }
        } catch (_: Exception) {
            null
        }
        if (!queried.isNullOrBlank()) return queried.trim()
        val fallback = rootDocId.substringAfterLast(':').substringAfterLast('/').trim()
        return if (fallback.isNotEmpty()) fallback else "Imported Folder"
    }

    private fun walkDocumentTree(
        treeUri: Uri,
        parentDocId: String,
        relPrefix: String,
        rootName: String,
        out: MutableList<Map<String, Any?>>
    ) {
        val childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, parentDocId)
        val projection = arrayOf(
            DocumentsContract.Document.COLUMN_DOCUMENT_ID,
            DocumentsContract.Document.COLUMN_DISPLAY_NAME,
            DocumentsContract.Document.COLUMN_MIME_TYPE
        )
        contentResolver.query(childrenUri, projection, null, null, null)?.use { cursor ->
            while (cursor.moveToNext()) {
                val docId = cursor.getString(0) ?: continue
                val name = cursor.getString(1) ?: continue
                val mime = cursor.getString(2) ?: ""

                // Skip hidden dotfiles / directories (.git, .obsidian, etc.)
                if (name.startsWith(".")) continue

                val relPath = if (relPrefix.isEmpty()) name else "$relPrefix/$name"
                if (mime == DocumentsContract.Document.MIME_TYPE_DIR) {
                    walkDocumentTree(treeUri, docId, relPath, rootName, out)
                } else if (isMarkdownFile(name, mime)) {
                    val fileUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, docId)
                    val content = readTextFromUri(fileUri) ?: continue
                    out.add(
                        mapOf(
                            "name" to name,
                            "relativePath" to relPath,
                            "rootFolderName" to rootName,
                            "content" to content
                        )
                    )
                }
            }
        }
    }

    private fun isMarkdownFile(name: String, mime: String): Boolean {
        val lower = name.lowercase()
        return lower.endsWith(".md") ||
            lower.endsWith(".markdown") ||
            mime == "text/markdown" ||
            mime == "text/x-markdown"
    }

    private fun readTextFromUri(uri: Uri): String? {
        return try {
            contentResolver.openInputStream(uri)?.use { input ->
                val sb = StringBuilder()
                val reader = BufferedReader(InputStreamReader(input, Charsets.UTF_8))
                val buf = CharArray(8192)
                var total = 0
                while (true) {
                    val n = reader.read(buf)
                    if (n < 0) break
                    total += n
                    if (total > MAX_FILE_BYTES) {
                        sb.append(buf, 0, n - (total - MAX_FILE_BYTES))
                        break
                    }
                    sb.append(buf, 0, n)
                }
                sb.toString()
            }
        } catch (_: Exception) {
            null
        }
    }
}
