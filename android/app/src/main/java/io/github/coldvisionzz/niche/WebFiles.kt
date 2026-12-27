package io.github.coldvisionzz.niche

import android.content.Context
import android.util.Log
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.io.InputStream

/** Must match BRIDGE in frontend/src/lib/native.ts. */
const val BRIDGE = 1

/**
 * The frontend's own files. One build comes with the app. When the server has a newer one that
 * speaks the same bridge, that is fetched in the background and used from the next start, so a
 * feature added on the server reaches the app without a new APK. Always read from the device: the app
 * opens at once, and without a connection.
 */
class WebFiles(private val context: Context) {
    private val dir = File(context.filesDir, "web")
    private val next = File(context.filesDir, "web.next")
    private val list: JSONObject
    private val fromServer: Boolean

    init {
        val bundled = JSONObject(context.assets.open("web/shell.json").use { it.reader().readText() })
        val newer = { d: File ->
            runCatching { JSONObject(File(d, "shell.json").readText()) }.getOrNull()?.takeIf { usable(it, bundled.getString("built")) }
        }
        if (newer(next) != null) {
            dir.deleteRecursively()
            next.renameTo(dir)
        }
        next.deleteRecursively()
        val updated = newer(dir)
        if (updated == null) dir.deleteRecursively() // the app itself was updated since
        fromServer = updated != null
        list = updated ?: bundled
    }

    val built: String get() = list.getString("built")

    /** A file of the frontend by its URL path, "/" being the page; null when it isn't one. */
    fun open(path: String): InputStream? {
        val name = if (path == "/") "/index.html" else path
        if (!SAFE.matches(name) || ".." in name) return null
        return try {
            if (fromServer) File(dir, name).inputStream() else context.assets.open("web$name")
        } catch (_: IOException) {
            null
        }
    }

    /** Fetches the server's build if it is newer. Blocks. */
    fun update(server: String) {
        try {
            val shell = String(get(server, "/shell.json"))
            val theirs = JSONObject(shell)
            if (!usable(theirs, built)) return
            val files = theirs.getJSONArray("files").let { a -> List(a.length()) { a.getString(it) } }
            if (files.any { !SAFE.matches(it) || ".." in it }) return
            val temp = File(context.filesDir, "web.new").apply { deleteRecursively() }
            for (f in files + "/cover.png") File(temp, f).apply { parentFile!!.mkdirs() }.writeBytes(get(server, f))
            File(temp, "index.html").writeBytes(get(server, "/"))
            // Deployed in the middle of this: the files may be of two builds.
            if (String(get(server, "/shell.json")) != shell) return
            File(temp, "shell.json").writeText(shell)
            next.deleteRecursively()
            temp.renameTo(next)
        } catch (e: Exception) {
            Log.i("niche", "no update of the frontend: $e")
        }
    }

    private fun get(server: String, path: String): ByteArray {
        val c = Server.open(server + path)
        try {
            if (c.responseCode != 200) throw IOException("$path: ${c.responseCode}")
            // A server without the file answers with the page.
            if (path != "/" && c.contentType.orEmpty().startsWith("text/html")) throw IOException("$path: not there")
            return c.inputStream.use { it.readBytes() }
        } finally {
            c.disconnect()
        }
    }

    companion object {
        private val SAFE = Regex("^/[A-Za-z0-9._/-]+$")

        fun usable(shell: JSONObject, than: String) = shell.optInt("bridge") == BRIDGE && shell.optString("built") > than

        fun typeOf(path: String) = when (path.substringAfterLast('.', "")) {
            "js" -> "text/javascript"
            "css" -> "text/css"
            "svg" -> "image/svg+xml"
            "png" -> "image/png"
            "woff2" -> "font/woff2"
            "json" -> "application/json"
            "webmanifest" -> "application/manifest+json"
            else -> "text/html"
        }
    }
}
