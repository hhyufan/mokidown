package com.mokidown.app

import android.content.ContentUris
import android.content.Intent
import android.database.Cursor
import android.net.Uri
import android.os.Looper
import android.provider.DocumentsContract
import android.util.Base64
import android.webkit.WebView
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/** SAF access for the top-level editor. Document providers run on a worker thread. */
class SafBridge(private val host: MainActivity) {
    private val io = Executors.newSingleThreadExecutor()
    // Picker requests and replies are both handled on the UI thread.
    private var pickerRequest: Pair<Long, JavaScriptReplyProxy>? = null

    /** 接收网页端的文件操作并分派选择器请求。 */
    fun attach(webView: WebView) {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) return
        val appOrigins = setOf("http://tauri.localhost", "https://tauri.localhost")
        val rules = if (BuildConfig.DEBUG) setOf("*") else appOrigins
        WebViewCompat.addWebMessageListener(webView, "AndroidSaf", rules) { _, message, origin, isMainFrame, reply ->
            if (!isMainFrame) return@addWebMessageListener
            val devOrigin = BuildConfig.DEBUG && origin.scheme == "http" && origin.port == 1421
            if (origin.toString() !in appOrigins && !devOrigin) return@addWebMessageListener
            val json = runCatching { JSONObject(message.data ?: "") }.getOrNull() ?: return@addWebMessageListener
            val id = json.optLong("id")
            if (id <= 0) return@addWebMessageListener
            val args = json.optJSONArray("args") ?: JSONArray()
            val method = json.optString("method")
            when (method) {
                "pickFolder", "pickFile", "pickSaveFile" -> {
                    if (pickerRequest != null) {
                        respond(reply, id, error = "A document picker is already open")
                    } else {
                        pickerRequest = id to reply
                        when (method) {
                            "pickFolder" -> host.launchPickFolder(id, args.stringOrNull(0))
                            "pickFile" -> host.launchPickFile(id, parseStringArray(args.stringOrNull(0)))
                            "pickSaveFile" -> host.launchCreateFile(id, args.optString(0, "untitled.md"), args.optString(1, "text/markdown"))
                        }
                    }
                }
                "openExternal" -> respond(reply, id, openExternal(args.optString(0)))
                else -> io.execute {
                    val result = runCatching { dispatch(method, args) }
                    host.runOnUiThread {
                        result.fold(
                            onSuccess = { respond(reply, id, it) },
                            onFailure = { respond(reply, id, error = it.message ?: "SAF call failed") },
                        )
                    }
                }
            }
        }
    }

    /** 匹配待处理请求后回传选择结果。 */
    fun resolvePicker(id: Long, uri: String?) {
        val (pendingId, reply) = pickerRequest ?: return
        if (id != pendingId) return
        pickerRequest = null
        respond(reply, id, uri)
    }

    /** 清空未完成的选择并释放桥接资源。 */
    fun close() {
        pickerRequest = null
        io.shutdownNow()
    }

    /** 按请求标识回传结果或错误。 */
    private fun respond(reply: JavaScriptReplyProxy, id: Long, result: Any? = null, error: String? = null) {
        val response = JSONObject().put("id", id).put("result", result ?: JSONObject.NULL)
        if (error != null) response.put("error", error)
        reply.postMessage(response.toString())
    }

    /** 安全读取数组中可选的字符串参数。 */
    private fun JSONArray.stringOrNull(index: Int): String? =
        if (isNull(index)) null else getString(index)

    /** 按方法名分派后台文件操作。 */
    private fun dispatch(method: String, args: JSONArray): Any? = when (method) {
        "listPersistedUris" -> listPersistedUris()
        "releaseUri" -> releaseUri(args.getString(0))
        "listFolder" -> listFolder(args.getString(0))
        "statUri" -> statUri(args.getString(0))
        "childExists" -> childExists(args.getString(0), args.getString(1))
        "resolveChild" -> resolveChild(args.getString(0), args.getString(1))
        "readFile" -> readFile(args.getString(0))
        "writeFile" -> writeFile(args.getString(0), args.getString(1))
        "createFile" -> createFile(args.getString(0), args.getString(1), args.stringOrNull(2))
        "createSubdir" -> createSubdir(args.getString(0), args.getString(1))
        "deleteUri" -> deleteUri(args.getString(0))
        "renameUri" -> renameUri(args.getString(0), args.getString(1))
        "openInFileManager" -> openInFileManager(args.getString(0))
        else -> error("Unknown Android SAF operation")
    }

    /** 请求系统打开外部地址。 */
    private fun openExternal(rawUrl: String): Boolean {
        val uri = Uri.parse(rawUrl)
        if (uri.scheme !in setOf("https", "http", "mailto")) return false
        return runCatching {
            host.startActivity(Intent(Intent.ACTION_VIEW, uri))
            true
        }.getOrDefault(false)
    }

    // ---------------------------------------------------------------------
    // 当前授权状态
    // ---------------------------------------------------------------------

    /** 列出当前进程持有持久化权限的 URI（重启后仍然可用）。 */
    fun listPersistedUris(): String {
        val arr = JSONArray()
        host.contentResolver.persistedUriPermissions.forEach { p ->
            val obj = JSONObject()
                .put("uri", p.uri.toString())
                .put("read", p.isReadPermission)
                .put("write", p.isWritePermission)
                .put("time", p.persistedTime)
            arr.put(obj)
        }
        return arr.toString()
    }

    /** 主动释放持久化权限（用户在前端解除收藏目录时用）。 */
    fun releaseUri(uriStr: String): Boolean {
        return try {
            val uri = Uri.parse(uriStr)
            val flags = Intent.FLAG_GRANT_READ_URI_PERMISSION or
                    Intent.FLAG_GRANT_WRITE_URI_PERMISSION
            host.contentResolver.releasePersistableUriPermission(uri, flags)
            true
        } catch (_: Throwable) {
            false
        }
    }

    // ---------------------------------------------------------------------
    // 目录列表 / 文件信息
    // ---------------------------------------------------------------------

    /**
     * 列出 tree URI 下的直接子项。返回 JSON 数组，结构和桌面端
     * `get_directory_contents` 命令对齐，前端不需要再分情况渲染。
     *
     *   [{ name, path, uri, is_file, is_dir, size, modified }, ...]
     *
     * 这里同时输出 `path` 与 `uri`：`path` 是给现有代码当主键用的 `content://`
     * 形式 child document URI；`uri` 是同一个值的别名，方便后续扩展时区分。
     */
    fun listFolder(treeUri: String): String {
        val arr = JSONArray()
        try {
            val tree = Uri.parse(treeUri)
            val docId = documentIdForTreeOrDocument(tree)
            val childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(tree, docId)
            val projection = arrayOf(
                DocumentsContract.Document.COLUMN_DOCUMENT_ID,
                DocumentsContract.Document.COLUMN_DISPLAY_NAME,
                DocumentsContract.Document.COLUMN_MIME_TYPE,
                DocumentsContract.Document.COLUMN_SIZE,
                DocumentsContract.Document.COLUMN_LAST_MODIFIED,
            )
            host.contentResolver.query(childrenUri, projection, null, null, null)?.use { c ->
                val idIdx = c.getColumnIndexOrThrow(DocumentsContract.Document.COLUMN_DOCUMENT_ID)
                val nameIdx = c.getColumnIndexOrThrow(DocumentsContract.Document.COLUMN_DISPLAY_NAME)
                val mimeIdx = c.getColumnIndexOrThrow(DocumentsContract.Document.COLUMN_MIME_TYPE)
                val sizeIdx = c.getColumnIndexOrThrow(DocumentsContract.Document.COLUMN_SIZE)
                val modIdx = c.getColumnIndexOrThrow(DocumentsContract.Document.COLUMN_LAST_MODIFIED)
                while (c.moveToNext()) {
                    val childId = c.getString(idIdx)
                    val name = c.getString(nameIdx) ?: ""
                    val mime = c.getString(mimeIdx) ?: ""
                    val size = if (c.isNull(sizeIdx)) 0L else c.getLong(sizeIdx)
                    val modified = if (c.isNull(modIdx)) 0L else c.getLong(modIdx)
                    val childUri = DocumentsContract.buildDocumentUriUsingTree(tree, childId)
                    val isDir = mime == DocumentsContract.Document.MIME_TYPE_DIR
                    val obj = JSONObject()
                        .put("name", name)
                        .put("path", childUri.toString())
                        .put("uri", childUri.toString())
                        .put("is_file", !isDir)
                        .put("is_dir", isDir)
                        .put("size", size)
                        // DocumentsContract 用毫秒，桌面端 metadata 用秒；这里换算成秒以保持一致
                        .put("modified", modified / 1000)
                        .put("mime_type", mime)
                    arr.put(obj)
                }
            }
        } catch (e: Throwable) {
            return errorJson(e.message ?: e.toString())
        }
        return arr.toString()
    }

    /** 把 tree URI 自己的元信息也拿出来（前端用来显示 currentDir 名字）。 */
    fun statUri(uriStr: String): String {
        return try {
            val uri = Uri.parse(uriStr)
            val docUri = toDocumentUri(uri) ?: return errorJson("Invalid URI")
            val projection = arrayOf(
                DocumentsContract.Document.COLUMN_DISPLAY_NAME,
                DocumentsContract.Document.COLUMN_MIME_TYPE,
                DocumentsContract.Document.COLUMN_SIZE,
                DocumentsContract.Document.COLUMN_LAST_MODIFIED,
            )
            host.contentResolver.query(docUri, projection, null, null, null)?.use { c ->
                if (!c.moveToFirst()) return errorJson("Not found")
                val name = c.getString(0) ?: ""
                val mime = c.getString(1) ?: ""
                val size = if (c.isNull(2)) 0L else c.getLong(2)
                val modified = if (c.isNull(3)) 0L else c.getLong(3)
                val isDir = mime == DocumentsContract.Document.MIME_TYPE_DIR
                JSONObject()
                    .put("name", name)
                    .put("path", docUri.toString())
                    .put("uri", docUri.toString())
                    .put("is_file", !isDir)
                    .put("is_dir", isDir)
                    .put("size", size)
                    .put("modified", modified / 1000)
                    .put("mime_type", mime)
                    .toString()
            } ?: errorJson("Query failed")
        } catch (e: Throwable) {
            errorJson(e.message ?: e.toString())
        }
    }

    /** 检查 tree 下是否存在指定名字的子项。 */
    fun childExists(treeUri: String, name: String): Boolean {
        return findChild(Uri.parse(treeUri), name) != null
    }

    /** tree 下按名字解析出 child URI；不存在时返回 null。 */
    fun resolveChild(treeUri: String, name: String): String? {
        return findChild(Uri.parse(treeUri), name)?.toString()
    }

    // ---------------------------------------------------------------------
    // 文件 IO（Base64 通道，避免在 JS bridge 上做 UTF-16/UTF-8 二次转换出错）
    // ---------------------------------------------------------------------

    /**
     * 读取文件内容。返回 JSON：
     *   { "ok": true, "content_base64": "...", "size": N, "modified": ms, "name": "..." }
     * JS 侧 atob/TextDecoder 解码成 UTF-8 字符串。
     */
    fun readFile(uriStr: String): String {
        return try {
            val uri = Uri.parse(uriStr)
            val bytes = host.contentResolver.openInputStream(uri)?.use { input ->
                val buf = ByteArrayOutputStream()
                val tmp = ByteArray(8192)
                while (true) {
                    val n = input.read(tmp)
                    if (n <= 0) break
                    // Bound allocations even when provider size metadata is stale/unknown.
                    if (buf.size().toLong() + n > 20L * 1024 * 1024) {
                        return JSONObject().put("ok", false).put("kind", "too-large")
                            .put("message", "File exceeds the text size limit").toString()
                    }
                    buf.write(tmp, 0, n)
                }
                buf.toByteArray()
            } ?: return errorJson("openInputStream returned null")

            JSONObject()
                .put("ok", true)
                .put("content_base64", Base64.encodeToString(bytes, Base64.NO_WRAP))
                .put("size", bytes.size)
                .toString()
        } catch (e: Throwable) {
            errorJson(e.message ?: e.toString())
        }
    }

    /**
     * 写入文件内容。`contentBase64` 是 JS 端 base64 编码的 UTF-8 字节流；
     * 用 truncate mode (`"wt"`) 打开输出流，防止旧内容残留导致比 sourceSize 短时
     * 末尾还留着上次的数据。
     */
    fun writeFile(uriStr: String, contentBase64: String): String {
        return try {
            val uri = Uri.parse(uriStr)
            val bytes = Base64.decode(contentBase64, Base64.NO_WRAP)
            host.contentResolver.openOutputStream(uri, "wt")?.use { out ->
                out.write(bytes)
                out.flush()
            } ?: return errorJson("openOutputStream returned null")
            JSONObject().put("ok", true).put("size", bytes.size).toString()
        } catch (e: Throwable) {
            errorJson(e.message ?: e.toString())
        }
    }

    // ---------------------------------------------------------------------
    // 增删改
    // ---------------------------------------------------------------------

    /** 在 tree 下新建文件；如同名已存在直接返回错误（让前端走「文件已存在」分支）。 */
    fun createFile(treeUri: String, displayName: String, mimeType: String?): String {
        return try {
            val tree = Uri.parse(treeUri)
            if (findChild(tree, displayName) != null) {
                return errorJson("AlreadyExists")
            }
            val docId = documentIdForTreeOrDocument(tree)
            val parentUri = DocumentsContract.buildDocumentUriUsingTree(tree, docId)
            val mime = mimeType ?: guessMime(displayName)
            val newUri = DocumentsContract.createDocument(
                host.contentResolver, parentUri, mime, displayName
            ) ?: return errorJson("createDocument returned null")
            JSONObject().put("ok", true).put("uri", newUri.toString()).toString()
        } catch (e: Throwable) {
            errorJson(e.message ?: e.toString())
        }
    }

    /** 创建子目录；同名已存在则返回错误。 */
    fun createSubdir(treeUri: String, displayName: String): String {
        return try {
            val tree = Uri.parse(treeUri)
            if (findChild(tree, displayName) != null) {
                return errorJson("AlreadyExists")
            }
            val docId = documentIdForTreeOrDocument(tree)
            val parentUri = DocumentsContract.buildDocumentUriUsingTree(tree, docId)
            val newUri = DocumentsContract.createDocument(
                host.contentResolver,
                parentUri,
                DocumentsContract.Document.MIME_TYPE_DIR,
                displayName,
            ) ?: return errorJson("createDocument returned null")
            JSONObject().put("ok", true).put("uri", newUri.toString()).toString()
        } catch (e: Throwable) {
            errorJson(e.message ?: e.toString())
        }
    }

    /** 删除内容地址对应的文档。 */
    fun deleteUri(uriStr: String): Boolean {
        return try {
            DocumentsContract.deleteDocument(host.contentResolver, Uri.parse(uriStr))
        } catch (_: Throwable) {
            false
        }
    }

    /**
     * 重命名。SAF 在 API 21+ 提供 `renameDocument`，新返回的 URI 可能因为 docId
     * 变化而变化（多见于第三方 DocumentsProvider），调用方必须用新 URI 替换旧值。
     */
    fun renameUri(uriStr: String, newName: String): String {
        return try {
            val newUri = DocumentsContract.renameDocument(
                host.contentResolver, Uri.parse(uriStr), newName
            ) ?: return errorJson("renameDocument returned null")
            JSONObject().put("ok", true).put("uri", newUri.toString()).toString()
        } catch (e: Throwable) {
            errorJson(e.message ?: e.toString())
        }
    }

    // ---------------------------------------------------------------------
    // 打开系统文件管理器
    // ---------------------------------------------------------------------

    /**
     * 用系统的 DocumentsUI 打开传入的目录/文件。
     *
     * Android 没有「在 Explorer 中显示并选中」这种功能，能做到的极限是
     * 让 DocumentsUI 跳到对应的目录视图；这里走 `ACTION_VIEW`，并附带
     * 读权限 flag，绝大多数 OEM 的 Files / DocumentsUI 都能识别。
     */
    fun openInFileManager(uriStr: String): Boolean {
        val source = try {
            Uri.parse(uriStr)
        } catch (_: Throwable) {
            return false
        }

        val target = toDocumentUri(source) ?: source
        val done = CountDownLatch(1)
        var opened = false

        val open = {
            opened = tryOpenDocumentView(target) || tryOpenDocumentTreeAt(source)
            done.countDown()
        }

        if (Looper.myLooper() == Looper.getMainLooper()) {
            open()
        } else {
            host.runOnUiThread(open)
            done.await(2, TimeUnit.SECONDS)
        }
        return opened
    }

    // ---------------------------------------------------------------------
    // 内部工具
    // ---------------------------------------------------------------------

    /** 将失败原因封装为可传输的错误。 */
    private fun errorJson(message: String): String =
        JSONObject().put("ok", false).put("message", message).toString()

    /** 解析选择器接受的字符串数组。 */
    private fun parseStringArray(json: String?): Array<String> {
        if (json.isNullOrBlank()) return arrayOf("*/*")
        return try {
            val arr = JSONArray(json)
            Array(arr.length()) { arr.getString(it) }.ifEmpty { arrayOf("*/*") }
        } catch (_: Throwable) {
            arrayOf("*/*")
        }
    }

    /**
     * tree URI 自己也是一个 document，但 DocumentsContract.getDocumentId(tree) 在
     * Android < O 上会抛异常；用 treeDocumentId 兜底。
     */
    private fun treeDocumentId(tree: Uri): String {
        return try {
            DocumentsContract.getTreeDocumentId(tree)
        } catch (_: Throwable) {
            // 退回旧 API
            DocumentsContract.getDocumentId(tree)
        }
    }

    /**
     * SAF child directories arrive as tree-backed document URIs:
     * `.../tree/root/document/root/child`. For those, `getTreeDocumentId`
     * still returns the root id, so list/create operations would keep acting
     * on the workspace root. Prefer the concrete document id when present.
     */
    /** 区分文档树与单个文档并取出标识。 */
    private fun documentIdForTreeOrDocument(uri: Uri): String {
        return try {
            DocumentsContract.getDocumentId(uri)
        } catch (_: Throwable) {
            treeDocumentId(uri)
        }
    }

    /** tree URI → 该目录自身对应的 document URI（用来作为父节点）。 */
    private fun toDocumentUri(uri: Uri): Uri? {
        return try {
            if (DocumentsContract.isTreeUri(uri)) {
                DocumentsContract.buildDocumentUriUsingTree(uri, documentIdForTreeOrDocument(uri))
            } else {
                uri
            }
        } catch (_: Throwable) {
            uri
        }
    }

    /** 尝试交给系统文档查看器。 */
    private fun tryOpenDocumentView(uri: Uri): Boolean {
        val intent = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(uri, host.contentResolver.getType(uri) ?: "*/*")
            addFlags(
                Intent.FLAG_GRANT_READ_URI_PERMISSION or
                    Intent.FLAG_GRANT_WRITE_URI_PERMISSION or
                    Intent.FLAG_ACTIVITY_NEW_TASK
            )
        }
        return runCatching {
            host.startActivity(intent)
            true
        }.getOrDefault(false)
    }

    /** 请求系统从指定文档树打开。 */
    private fun tryOpenDocumentTreeAt(uri: Uri): Boolean {
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).apply {
            putExtra("android.provider.extra.INITIAL_URI", uri)
            addFlags(
                Intent.FLAG_GRANT_READ_URI_PERMISSION or
                    Intent.FLAG_GRANT_WRITE_URI_PERMISSION or
                    Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION or
                    Intent.FLAG_ACTIVITY_NEW_TASK
            )
        }
        return runCatching {
            host.startActivity(intent)
            true
        }.getOrDefault(false)
    }

    /** 在 tree 下按 displayName 查找子项，返回它的 document URI。 */
    private fun findChild(tree: Uri, name: String): Uri? {
        val docId = documentIdForTreeOrDocument(tree)
        val childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(tree, docId)
        val projection = arrayOf(
            DocumentsContract.Document.COLUMN_DOCUMENT_ID,
            DocumentsContract.Document.COLUMN_DISPLAY_NAME,
        )
        host.contentResolver.query(childrenUri, projection, null, null, null)?.use { c ->
            val idIdx = c.getColumnIndexOrThrow(DocumentsContract.Document.COLUMN_DOCUMENT_ID)
            val nameIdx = c.getColumnIndexOrThrow(DocumentsContract.Document.COLUMN_DISPLAY_NAME)
            while (c.moveToNext()) {
                if (c.getString(nameIdx) == name) {
                    val childId = c.getString(idIdx)
                    return DocumentsContract.buildDocumentUriUsingTree(tree, childId)
                }
            }
        }
        return null
    }

    /** 由文件名推测媒体类型。 */
    private fun guessMime(name: String): String {
        val dot = name.lastIndexOf('.')
        if (dot < 0) return "application/octet-stream"
        return when (name.substring(dot + 1).lowercase()) {
            "md", "markdown", "mdx" -> "text/markdown"
            "txt" -> "text/plain"
            "json" -> "application/json"
            "html", "htm" -> "text/html"
            "xml" -> "application/xml"
            "css" -> "text/css"
            "js", "mjs" -> "application/javascript"
            "ts" -> "application/typescript"
            "png" -> "image/png"
            "jpg", "jpeg" -> "image/jpeg"
            "gif" -> "image/gif"
            "svg" -> "image/svg+xml"
            else -> "application/octet-stream"
        }
    }
}

// 让 ContentUris 可见，避免 Kotlin 编译时未使用 import 警告（保留以便后续扩展）
@Suppress("unused")
private val _keep = ContentUris::class.java
@Suppress("unused")
private val _keep2: Cursor? = null
