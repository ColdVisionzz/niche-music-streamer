package io.github.coldvisionzz.niche

import android.app.Application
import android.content.Context
import android.net.Uri
import androidx.core.content.edit

/** What outlives a screen: the server's address, the frontend's files, the songs kept here, and what plays. */
class App : Application() {
    val web by lazy { WebFiles(this) }
    val downloads by lazy { Downloads(this) }
    val playback by lazy { Playback(this) }
    val updates by lazy { Updates() }

    private val prefs by lazy { getSharedPreferences("niche", MODE_PRIVATE) }

    /** The server's origin, "https://music.example.com": no path, no slash. Null until one is chosen. */
    var server: String?
        get() = prefs.getString("server", null)
        set(value) = prefs.edit { putString("server", value) }

    var askedToNotify: Boolean
        get() = prefs.getBoolean("askedToNotify", false)
        set(value) = prefs.edit { putBoolean("askedToNotify", value) }
}

val Context.app get() = applicationContext as App

/** Scheme, host and port, without the port the scheme implies. */
fun originOf(uri: Uri): String {
    val scheme = uri.scheme?.lowercase()
    val port = uri.port.takeUnless { it == -1 || it == (if (scheme == "https") 443 else 80) }
    return "$scheme://${uri.host?.lowercase()}" + (port?.let { ":$it" } ?: "")
}
