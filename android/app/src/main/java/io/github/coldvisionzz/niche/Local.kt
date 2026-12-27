package io.github.coldvisionzz.niche

import android.net.Uri
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import java.io.ByteArrayInputStream
import java.io.File
import java.io.FilterInputStream
import java.io.InputStream

/** Answers the page's requests that this device can: the frontend's files, songs kept here and their covers. The rest goes to the server. */
class Local(private val app: App, private val online: () -> Boolean) {
    fun answer(request: WebResourceRequest, origin: String): WebResourceResponse? {
        val url = request.url
        if (request.method != "GET" || originOf(url) != origin) return null
        return when (val path = url.path ?: "/") {
            "/niche/stream" -> song(url, request.requestHeaders.entries.find { it.key.equals("Range", true) }?.value)
            "/rest/getCoverArt", "/rest/getCoverArt.view" -> cover(url)
            // The worker's script comes from the server: a WebView asks for it past this.
            "/sw.js" -> null
            else -> app.web.open(path)?.let { WebResourceResponse(WebFiles.typeOf(path), null, 200, "OK", HEADERS, it) }
        }
    }

    private fun song(url: Uri, header: String?): WebResourceResponse? {
        val kept = app.downloads.song(url.getQueryParameter("id") ?: return null) ?: return null
        val size = kept.file.length()
        val headers = mutableMapOf("Accept-Ranges" to "bytes", "Cache-Control" to "no-store")
        val range = rangeOf(header, size)
        if (range == null) {
            headers["Content-Length"] = "$size"
            return WebResourceResponse(kept.type, null, 200, "OK", headers, kept.file.inputStream())
        }
        if (range.isEmpty()) return WebResourceResponse(kept.type, null, 416, "Range Not Satisfiable", mapOf("Content-Range" to "bytes */$size"), ByteArrayInputStream(ByteArray(0)))
        headers["Content-Range"] = "bytes ${range.first}-${range.last}/$size"
        headers["Content-Length"] = "${range.last - range.first + 1}"
        // The WebView itself skips to the start of the range it asked for, so it gets the file from the beginning.
        return WebResourceResponse(kept.type, null, 206, "Partial Content", headers, Until(kept.file, range.last + 1))
    }

    private fun cover(url: Uri): WebResourceResponse? {
        val id = url.getQueryParameter("id") ?: return null
        val file = app.downloads.cover(id, url.getQueryParameter("size"), any = !online()) ?: return null
        return WebResourceResponse("image/webp".takeIf { isWebp(file) } ?: "image/jpeg", null, 200, "OK", mapOf("Cache-Control" to "no-store"), file.inputStream())
    }

    private fun isWebp(file: File) = file.inputStream().use { s -> ByteArray(4).also { s.read(it) }.decodeToString() == "RIFF" }

    /** A file that ends early. `available` is what the WebView takes for its size. */
    private class Until(file: File, private val end: Long) : FilterInputStream(file.inputStream()) {
        private var at = 0L
        override fun read(): Int = if (at >= end) -1 else super.read().also { if (it >= 0) at++ }
        override fun read(b: ByteArray, off: Int, len: Int): Int {
            if (len == 0) return 0
            if (at >= end) return -1
            return `in`.read(b, off, minOf(len.toLong(), end - at).toInt()).also { if (it > 0) at += it }
        }
        override fun skip(n: Long): Long = `in`.skip(minOf(n, end - at)).also { at += it }
        override fun available() = (end - at).coerceAtMost(Int.MAX_VALUE.toLong()).toInt()
        override fun markSupported() = false
    }

    companion object {
        // The policy of the Caddyfile, which these files no longer pass through.
        private val HEADERS = mapOf(
            "Cache-Control" to "no-cache",
            "X-Content-Type-Options" to "nosniff",
            "Referrer-Policy" to "no-referrer",
            "Content-Security-Policy" to "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
        )

        /** What a Range header asks for of `size` bytes: null for all of it, empty when it starts past the end. */
        fun rangeOf(header: String?, size: Long): LongRange? {
            val (from, to) = Regex("""^bytes=(\d+)-(\d*)$""").find(header?.trim() ?: return null)?.destructured ?: return null
            val start = from.toLongOrNull() ?: return LongRange.EMPTY
            if (start >= size) return LongRange.EMPTY
            val end = minOf(to.toLongOrNull() ?: (size - 1), size - 1)
            return if (end < start) null else start..end
        }
    }
}
