package io.github.coldvisionzz.niche

import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import kotlin.concurrent.thread

private const val EVERY = 6 * 60 * 60 * 1000L
private const val RELEASES = "https://github.com/ColdVisionzz/niche-music-streamer/releases/download"

/**
 * Whether there is a newer APK. Asks GitHub, which learns nothing about the listener or their server,
 * and only remembers the answer: the page shows it, and the browser fetches the APK. Used on the main thread.
 */
class Updates {
    /** The newer version, once there is one. */
    var newer: String? = null
        private set
    var listener: (() -> Unit)? = null

    private val main = Handler(Looper.getMainLooper())
    private val again = Runnable { look() }
    private var looked: Long? = null

    /** Looks, unless it did in the last six hours, and then every six hours. A phone asleep doesn't count, so it is called each time the app is opened too. */
    fun look() {
        val now = SystemClock.elapsedRealtime()
        if (looked?.let { now - it < EVERY } == true) return
        looked = now
        main.removeCallbacks(again)
        main.postDelayed(again, EVERY)
        thread {
            val version = runCatching { latest() }.getOrNull()
            main.post {
                if (version == null) looked = null // no connection, or no release yet: the next time the app is opened will do
                else if (isNewer(version, BuildConfig.VERSION_NAME) && version != newer) {
                    newer = version
                    listener?.invoke()
                }
            }
        }
    }

    private fun latest(): String {
        val c = URL(BuildConfig.LATEST).openConnection() as HttpURLConnection
        try {
            c.connectTimeout = 10_000
            c.readTimeout = 20_000
            c.setRequestProperty("User-Agent", "niche") // the default one names the phone
            if (c.responseCode != 200) throw IOException("${c.responseCode}")
            return JSONObject(String(c.inputStream.use { it.readNBytesCompat(100_000) })).getString("version")
        } finally {
            c.disconnect()
        }
    }

    companion object {
        private val VERSION = Regex("[0-9]{1,6}\\.[0-9]{1,6}\\.[0-9]{1,6}")

        fun isNewer(version: String, than: String): Boolean {
            if (!VERSION.matches(version) || !VERSION.matches(than)) return false
            val (a, b) = listOf(version, than).map { v -> v.split('.').map { it.toInt() } }
            return a.zip(b).firstOrNull { (x, y) -> x != y }?.let { (x, y) -> x > y } ?: false
        }

        /** Only for a version that isNewer let through. */
        fun apk(version: String) = "$RELEASES/v$version/niche-$version.apk"
    }
}
