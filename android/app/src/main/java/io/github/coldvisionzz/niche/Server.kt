package io.github.coldvisionzz.niche

import java.io.IOException
import java.net.HttpURLConnection
import java.net.URI
import java.net.URL

/** Finds the server behind what someone typed. */
object Server {
    class NotFound(message: String) : Exception(message)

    /** The origins to try, best first. Unencrypted is only a guess for an address at home; elsewhere it has to be typed out. */
    fun candidates(typed: String): List<String> {
        val text = typed.trim()
        val scheme = Regex("^(https?)://", RegexOption.IGNORE_CASE).find(text)?.groupValues?.get(1)?.lowercase()
        if (scheme == null && "://" in text) return emptyList()
        val uri = runCatching { URI("${scheme ?: "https"}://${text.substringAfter("://")}") }.getOrNull()
        val host = uri?.host?.lowercase() ?: return emptyList()
        val port = if (uri.port == -1) "" else ":${uri.port}"
        val schemes = if (scheme != null) listOf(scheme) else if (atHome(host)) listOf("https", "http") else listOf("https")
        return schemes.map { s -> "$s://$host" + port.takeUnless { it == (if (s == "https") ":443" else ":80") }.orEmpty() }
    }

    fun atHome(host: String): Boolean {
        val ip = Regex("""^(\d+)\.(\d+)\.\d+\.\d+$""").find(host)?.groupValues?.drop(1)?.map { it.toInt() }
        if (ip != null) {
            val (a, b) = ip
            return a == 10 || a == 127 || (a == 192 && b == 168) || (a == 172 && b in 16..31) || (a == 100 && b in 64..127)
        }
        return '.' !in host || host.startsWith("[") || listOf(".local", ".lan", ".home", ".internal").any(host::endsWith)
    }

    /** The origin of a niche server at `typed`. Blocks. */
    fun find(typed: String): String {
        val all = candidates(typed)
        if (all.isEmpty()) throw NotFound("that isn’t an address. it looks like music.example.com")
        var problem: NotFound? = null
        for (origin in all) {
            try {
                return check(origin)
            } catch (e: NotFound) {
                problem = e // it answered, so this is the better reason
            } catch (_: IOException) {
            }
        }
        throw problem ?: NotFound("nothing answers at ${all.last()}" + if (all.size == 1 && !typed.contains("://")) ". without https, type http:// in front" else "")
    }

    /** The sidecar refuses a caller without a login in its own words, which tells it from any other server. */
    private fun check(origin: String, redirected: Boolean = false): String {
        val c = open("$origin/niche/health")
        try {
            val status = c.responseCode
            if (status in 300..399 && !redirected) {
                val to = c.getHeaderField("Location")?.let { runCatching { URL(URL(c.url.toString()), it) }.getOrNull() }
                // Only up: a redirect may lead to https, never away from it.
                if (to != null && (to.protocol == "https" || c.url.protocol == "http")) return check(originOf(android.net.Uri.parse(to.toString())), true)
            }
            val body = (if (status < 400) c.inputStream else c.errorStream)?.use { String(it.readNBytesCompat(2000)) }.orEmpty()
            if (status == 503 || status == 502) throw NotFound("the server is there, but its music library doesn’t answer")
            if (status != 401 || "unauthorised" !in body) throw NotFound("there is something at $origin, but it isn’t niche")
            return origin
        } finally {
            c.disconnect()
        }
    }

    fun open(url: String) = (URL(url).openConnection() as HttpURLConnection).apply {
        connectTimeout = 10_000
        readTimeout = 20_000
        instanceFollowRedirects = false
    }
}

/** InputStream.readNBytes, which Android has only since 13. */
fun java.io.InputStream.readNBytesCompat(max: Int): ByteArray {
    val out = java.io.ByteArrayOutputStream()
    val buffer = ByteArray(8192)
    while (out.size() < max) {
        val n = read(buffer, 0, minOf(buffer.size, max - out.size()))
        if (n < 0) break
        out.write(buffer, 0, n)
    }
    return out.toByteArray()
}
