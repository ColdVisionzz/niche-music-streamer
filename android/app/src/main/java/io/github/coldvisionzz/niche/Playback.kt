package io.github.coldvisionzz.niche

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.AudioManager
import android.net.Uri
import android.net.wifi.WifiManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.support.v4.media.MediaMetadataCompat
import android.support.v4.media.session.MediaSessionCompat
import android.support.v4.media.session.PlaybackStateCompat
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import androidx.media.app.NotificationCompat.MediaStyle
import org.json.JSONObject
import java.util.concurrent.Executors

/**
 * What the page plays, as the system sees it: the lock screen, headset buttons, and a service that
 * keeps the process alive with the screen off. The sound itself is the page's.
 */
class Playback(private val context: Context) {
    /** Sends a control to the page: "play", "nexttrack", "seekto", … */
    var control: (action: String, seekTime: Double?) -> Unit = { _, _ -> }

    var title: String? = null
        private set
    var artist = ""
        private set
    var playing = false
        private set
    var art: Bitmap? = null
        private set
    private var album = ""
    private var artwork: String? = null
    private var duration = 0.0
    private var position = 0.0
    private var positionAt = 0L
    private var rate = 1.0

    private val main = Handler(Looper.getMainLooper())
    private val loader = Executors.newSingleThreadExecutor()

    val session = MediaSessionCompat(context, "niche").apply {
        setCallback(object : MediaSessionCompat.Callback() {
            override fun onPlay() = control("play", null)
            override fun onPause() = control("pause", null)
            override fun onStop() = control("pause", null)
            override fun onSkipToNext() = control("nexttrack", null)
            override fun onSkipToPrevious() = control("previoustrack", null)
            override fun onFastForward() = control("seekforward", null)
            override fun onRewind() = control("seekbackward", null)
            override fun onSeekTo(pos: Long) = control("seekto", pos / 1000.0)
        })
        setSessionActivity(PendingIntent.getActivity(context, 0, Intent(context, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE))
    }

    fun metadata(m: JSONObject) {
        title = m.optString("title").ifEmpty { null }
        artist = m.optString("artist")
        album = m.optString("album")
        val picture = m.optString("artwork").ifEmpty { null }
        if (picture?.substringBefore('#') != artwork?.substringBefore('#')) art = null
        artwork = picture
        if (art == null && picture != null) load(picture)
        publish()
    }

    fun state(state: String) {
        // The clock below stops or starts here.
        position = now()
        positionAt = SystemClock.elapsedRealtime()
        playing = state == "playing"
        if (state == "none") title = null
        publish()
    }

    fun position(m: JSONObject) {
        duration = m.optDouble("duration", 0.0)
        position = m.optDouble("position", 0.0)
        rate = m.optDouble("rate", 1.0)
        positionAt = SystemClock.elapsedRealtime()
        publish()
    }

    /** The page is gone. */
    fun stop() {
        title = null
        playing = false
        artwork = null
        art = null
        publish()
    }

    private fun now() = if (playing) position + (SystemClock.elapsedRealtime() - positionAt) / 1000.0 * rate else position

    private fun load(url: String) = loader.execute {
        val bitmap = runCatching {
            val uri = Uri.parse(url)
            val kept = uri.getQueryParameter("id")?.let { context.app.downloads.cover(it, uri.getQueryParameter("size"), any = true) }
            val bytes = kept?.readBytes() ?: uri.path?.let { context.app.web.open(it) }?.use { it.readBytes() } ?: Server.open(url.substringBefore('#')).let { c ->
                try {
                    c.inputStream.use { it.readBytes() }
                } finally {
                    c.disconnect()
                }
            }
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
        }.onFailure { Log.i("niche", "no picture for the lock screen: $it") }.getOrNull() ?: return@execute
        main.post {
            if (artwork?.substringBefore('#') != url.substringBefore('#')) return@post
            art = bitmap
            publish()
        }
    }

    private fun publish() {
        session.setMetadata(
            MediaMetadataCompat.Builder()
                .putString(MediaMetadataCompat.METADATA_KEY_TITLE, title)
                .putString(MediaMetadataCompat.METADATA_KEY_ARTIST, artist)
                .putString(MediaMetadataCompat.METADATA_KEY_ALBUM, album)
                .putLong(MediaMetadataCompat.METADATA_KEY_DURATION, (duration * 1000).toLong())
                .putBitmap(MediaMetadataCompat.METADATA_KEY_ALBUM_ART, art)
                .build(),
        )
        val state = when {
            title == null -> PlaybackStateCompat.STATE_NONE
            playing -> PlaybackStateCompat.STATE_PLAYING
            else -> PlaybackStateCompat.STATE_PAUSED
        }
        session.setPlaybackState(
            PlaybackStateCompat.Builder()
                .setActions(
                    PlaybackStateCompat.ACTION_PLAY or PlaybackStateCompat.ACTION_PAUSE or PlaybackStateCompat.ACTION_PLAY_PAUSE or
                        PlaybackStateCompat.ACTION_SKIP_TO_NEXT or PlaybackStateCompat.ACTION_SKIP_TO_PREVIOUS or PlaybackStateCompat.ACTION_SEEK_TO or
                        PlaybackStateCompat.ACTION_FAST_FORWARD or PlaybackStateCompat.ACTION_REWIND or PlaybackStateCompat.ACTION_STOP,
                )
                .setState(state, (position * 1000).toLong(), if (playing) rate.toFloat() else 0f, positionAt)
                .build(),
        )
        session.isActive = title != null
        val service = PlaybackService.current
        when {
            service != null -> service.show()
            playing && title != null ->
                try {
                    ContextCompat.startForegroundService(context, Intent(context, PlaybackService::class.java))
                } catch (e: IllegalStateException) {
                    Log.w("niche", "plays without a notification: $e") // began in the background, unasked
                }
        }
    }
}

/** In the foreground while something plays, and for a while after a pause so play works from the lock screen. */
class PlaybackService : Service() {
    private val playback get() = app.playback
    private val main = Handler(Looper.getMainLooper())
    private val giveUp = Runnable { stopSelf() }
    private var waiting = false
    private lateinit var wake: PowerManager.WakeLock
    private lateinit var wifi: WifiManager.WifiLock

    /** Headphones pulled out: don't go on through the speaker. */
    private val unplugged = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            if (playback.playing) playback.control("pause", null)
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        current = this
        getSystemService(NotificationManager::class.java).createNotificationChannel(NotificationChannel(CHANNEL, "playback", NotificationManager.IMPORTANCE_LOW))
        wake = getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "niche:playback").apply { setReferenceCounted(false) }
        @Suppress("DEPRECATION") // its successor only works with the screen on
        wifi = applicationContext.getSystemService(WifiManager::class.java).createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "niche:playback").apply { setReferenceCounted(false) }
        ContextCompat.registerReceiver(this, unplugged, IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY), ContextCompat.RECEIVER_NOT_EXPORTED)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        // Always, even when it has stopped again since: a service started this way must show itself.
        ServiceCompat.startForeground(this, 1, notification(), if (Build.VERSION.SDK_INT >= 29) ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK else 0)
        intent?.action?.let { playback.control(it, null) }
        show()
        return START_NOT_STICKY
    }

    @android.annotation.SuppressLint("WakelockTimeout") // released on pause and in onDestroy
    fun show() {
        if (playback.title == null) return stopSelf()
        if (playback.playing) {
            main.removeCallbacks(giveUp)
            waiting = false
            wake.acquire()
            wifi.acquire()
        } else {
            wake.release()
            wifi.release()
            if (!waiting) main.postDelayed(giveUp, AFTER_PAUSE)
            waiting = true
        }
        getSystemService(NotificationManager::class.java).notify(1, notification())
    }

    private fun notification(): Notification {
        fun button(icon: Int, name: String, action: String) = NotificationCompat.Action(
            icon,
            name,
            PendingIntent.getService(this, 0, Intent(this, PlaybackService::class.java).setAction(action), PendingIntent.FLAG_IMMUTABLE),
        )
        return NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_note)
            .setContentTitle(playback.title)
            .setContentText(playback.artist)
            .setLargeIcon(playback.art)
            .setContentIntent(playback.session.controller.sessionActivity)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .addAction(button(R.drawable.ic_previous, "previous", "previoustrack"))
            .addAction(if (playback.playing) button(R.drawable.ic_pause, "pause", "pause") else button(R.drawable.ic_play, "play", "play"))
            .addAction(button(R.drawable.ic_next, "next", "nexttrack"))
            .setStyle(MediaStyle().setMediaSession(playback.session.sessionToken).setShowActionsInCompactView(0, 1, 2))
            .build()
    }

    override fun onDestroy() {
        current = null
        main.removeCallbacks(giveUp)
        unregisterReceiver(unplugged)
        wake.release()
        wifi.release()
    }

    companion object {
        private const val CHANNEL = "playback"
        private const val AFTER_PAUSE = 30 * 60_000L
        var current: PlaybackService? = null
            private set
    }
}
