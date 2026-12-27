package io.github.coldvisionzz.niche

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.Uri
import android.os.Build
import android.system.ErrnoException
import android.system.OsConstants
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingWorkPolicy
import androidx.work.ForegroundInfo
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.OutOfQuotaPolicy
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit

/**
 * The songs kept on this device, and the list of those still to fetch. The page decides what is on
 * it (frontend/src/lib/offline.ts); the files and the work are here, so both outlive the page.
 */
class Downloads(private val context: Context) {
    class Song(val file: File, val type: String)
    class Wanted(val id: String, val title: String, val url: String, val covers: List<String>)
    enum class Why { REFUSED, NETWORK, FULL }

    /** Hears how it goes, on any thread. The page, while there is one. */
    var listener: ((JSONObject) -> Unit)? = null

    private val songs = File(context.filesDir, "songs").apply { mkdirs() }
    private val covers = File(context.filesDir, "covers").apply { mkdirs() }
    private val saved = File(context.filesDir, "queue.json")

    // A file is named by the song's id and its type, so the folder is the list.
    private val index = ConcurrentHashMap<String, Song>()

    @Volatile var queue: List<Wanted> = emptyList()
        private set

    init {
        for (f in songs.listFiles().orEmpty()) {
            val (id, type) = f.name.split('~').takeIf { it.size == 2 } ?: continue // a .part left by a crash is written over
            index[Uri.decode(id)] = Song(f, Uri.decode(type))
        }
        queue = runCatching {
            val a = JSONArray(saved.readText())
            List(a.length()) { read(a.getJSONObject(it)) }
        }.getOrDefault(emptyList())
    }

    private fun read(o: JSONObject) = Wanted(o.getString("id"), o.optString("title"), o.getString("url"), o.optJSONArray("covers").strings())

    fun song(id: String): Song? = index[id]?.takeIf { it.file.exists() }

    /** A kept cover at this size; with `any`, at another when this one isn't here. */
    fun cover(id: String, size: String?, any: Boolean): File? {
        val exact = File(covers, coverName(id, size))
        if (exact.exists()) return exact
        return if (any) covers.listFiles()?.firstOrNull { it.name.startsWith(Uri.encode(id) + "~") } else null
    }

    fun sizes() = JSONObject().apply { for ((id, s) in index) put(id, s.file.length()) }

    /** Replaces the list; what is being fetched goes on if it is still on it. */
    @Synchronized fun fetch(list: JSONArray) {
        val all = List(list.length()) { read(list.getJSONObject(it)) }
        for (w in all) song(w.id)?.let { done(w.id, it.file.length()) }
        save(all.filter { song(it.id) == null })
        if (queue.isNotEmpty()) start() else WorkManager.getInstance(context).cancelUniqueWork(WORK)
    }

    private fun save(list: List<Wanted>) {
        queue = list
        val a = JSONArray(list.map { JSONObject().put("id", it.id).put("title", it.title).put("url", it.url).put("covers", JSONArray(it.covers)) })
        val temp = File(context.filesDir, "queue.json.new")
        temp.writeText(a.toString())
        temp.renameTo(saved)
    }

    private fun start() {
        val work = OneTimeWorkRequestBuilder<DownloadWorker>()
            .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
            .setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST)
            .build()
        // One at work reads the new list by itself, but may be about to stop: another follows it, and finds
        // nothing to do or the rest. One that waits to try again needn't wait any longer.
        val policy = if (DownloadWorker.running) ExistingWorkPolicy.APPEND_OR_REPLACE else ExistingWorkPolicy.REPLACE
        WorkManager.getInstance(context).enqueueUniqueWork(WORK, policy, work)
    }

    @Synchronized fun drop(ids: Collection<String>) {
        for (id in ids) index.remove(id)?.file?.delete()
    }

    @Synchronized fun prune(keep: Set<String>, keepCovers: Set<String>) {
        drop(index.keys - keep)
        for (f in covers.listFiles().orEmpty()) if (Uri.decode(f.name.substringBefore('~')) !in keepCovers) f.delete()
    }

    @Synchronized fun clear() {
        save(emptyList())
        WorkManager.getInstance(context).cancelUniqueWork(WORK)
        drop(index.keys.toList())
        songs.listFiles()?.forEach { it.delete() }
        covers.listFiles()?.forEach { it.delete() }
    }

    fun wants(id: String) = queue.any { it.id == id }

    /** Fetches one song. Blocks; `onPart` may throw to stop it. */
    fun get(w: Wanted, server: String, onPart: (Double) -> Unit) {
        val part = File(songs, Uri.encode(w.id) + ".part")
        try {
            val c = Server.open(server + w.url)
            try {
                val status = c.responseCode
                val type = c.contentType.orEmpty().substringBefore(';').trim().ifEmpty { "audio/mpeg" }
                if (status == 429 || status >= 500 || status == 408) throw IOException("the server said $status")
                // An error of the Subsonic API comes with status 200.
                if (status != 200 || Regex("json|xml|html").containsMatchIn(type)) throw Refused()
                val size = c.contentLengthLong
                if (size > 0 && songs.usableSpace < size + SPARE) throw Full()
                var got = 0L
                c.inputStream.use { from ->
                    part.outputStream().use { to ->
                        val buffer = ByteArray(64 * 1024)
                        var told = 0L
                        while (true) {
                            val n = from.read(buffer)
                            if (n < 0) break
                            to.write(buffer, 0, n)
                            got += n
                            if (size > 0 && got - told > size / 20) onPart((got.also { told = it }).toDouble() / size)
                        }
                        to.fd.sync()
                    }
                }
                if (got == 0L || (size > 0 && got != size)) throw IOException("$got of $size bytes")
                onPart(1.0)
                keep(w.id, part, type)
            } finally {
                c.disconnect()
            }
        } catch (e: IOException) {
            throw if ((e.cause as? ErrnoException)?.errno == OsConstants.ENOSPC) Full() else e
        } finally {
            part.delete()
        }
        for (url in w.covers) runCatching { getCover(url, server) }.onFailure { Log.i("niche", "no cover: $it") }
    }

    /** Under the lock, so a sign-out in the same moment doesn't leave the song behind. */
    @Synchronized private fun keep(id: String, part: File, type: String) {
        if (!wants(id)) throw NotWanted()
        val file = File(songs, Uri.encode(id) + "~" + Uri.encode(type))
        if (!part.renameTo(file)) throw IOException("couldn't keep the file")
        index[id] = Song(file, type)
    }

    private fun getCover(url: String, server: String) {
        val uri = Uri.parse(server + url)
        val file = File(covers, coverName(uri.getQueryParameter("id") ?: return, uri.getQueryParameter("size")))
        if (file.exists()) return
        val c = Server.open(server + url)
        try {
            if (c.responseCode != 200 || !c.contentType.orEmpty().startsWith("image/")) return
            val part = File(context.cacheDir, "cover.part")
            c.inputStream.use { from -> part.outputStream().use { from.copyTo(it) } }
            part.renameTo(file)
        } finally {
            c.disconnect()
        }
    }

    private fun coverName(id: String, size: String?) = Uri.encode(id) + "~" + Uri.encode(size ?: "0")

    @Synchronized fun finished(w: Wanted) {
        save(queue.filter { it.id != w.id })
        song(w.id)?.let { done(w.id, it.file.length()) }
    }

    /** One the server refuses is off the list; the page won't ask for it again this session. */
    @Synchronized fun failed(w: Wanted, why: Why) {
        if (why == Why.REFUSED) save(queue.filter { it.id != w.id })
        listener?.invoke(JSONObject().put("t", "failed").put("id", w.id).put("why", why.name.lowercase()))
    }

    private fun done(id: String, bytes: Long) = listener?.invoke(JSONObject().put("t", "done").put("id", id).put("bytes", bytes))
    fun progress(id: String, part: Double) = listener?.invoke(JSONObject().put("t", "progress").put("id", id).put("part", part))

    /** Taken off the list while it came in. Not an IOException, which would count as a failure. */
    class NotWanted : RuntimeException()
    class Refused : IOException("refused")
    class Full : IOException("no room")

    companion object {
        private const val WORK = "downloads"
        /** Room left for everything else on the device. */
        private const val SPARE = 100L * 1024 * 1024
    }
}

fun JSONArray?.strings(): List<String> = if (this == null) emptyList() else List(length()) { getString(it) }

/** Works through the list, one song at a time. WorkManager runs it when there is a connection, and again after a restart. */
class DownloadWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    private val downloads = context.app.downloads

    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        val server = applicationContext.app.server ?: return@withContext Result.success()
        running = true
        var current: Downloads.Wanted? = null
        try {
            var done = 0
            val failed = mutableSetOf<String>()
            var inARow = 0
            while (true) {
                val queue = downloads.queue
                val w = queue.firstOrNull { it.id !in failed } ?: break
                current = w
                show(done, done + queue.size, w.title)
                try {
                    downloads.get(w, server) { part ->
                        ensureActive()
                        if (!downloads.wants(w.id)) throw Downloads.NotWanted()
                        downloads.progress(w.id, part)
                    }
                    downloads.finished(w)
                    done++
                    inARow = 0
                } catch (_: Downloads.NotWanted) {
                } catch (_: Downloads.Refused) {
                    downloads.failed(w, Downloads.Why.REFUSED)
                } catch (_: Downloads.Full) {
                    downloads.failed(w, Downloads.Why.FULL)
                    return@withContext Result.failure()
                } catch (e: IOException) {
                    Log.i("niche", "a download broke off: $e")
                    failed += w.id
                    downloads.failed(w, Downloads.Why.NETWORK)
                    if (++inARow > 1) return@withContext Result.retry() // the connection, not the song
                }
                current = null
            }
            if (downloads.queue.isEmpty()) Result.success() else Result.retry()
        } catch (e: CancellationException) {
            // Stopped by the system: whoever waits for this song should know.
            current?.let { if (downloads.wants(it.id)) downloads.failed(it, Downloads.Why.NETWORK) }
            throw e
        } finally {
            running = false
        }
    }

    private var foreground = true
    private suspend fun show(done: Int, total: Int, title: String) {
        if (!foreground) return
        try {
            setForeground(info(done, total, title))
        } catch (e: IllegalStateException) {
            foreground = false // started in the background, where that isn't allowed: it works on without
        }
    }

    override suspend fun getForegroundInfo() = info(0, downloads.queue.size, downloads.queue.firstOrNull()?.title ?: "")

    private fun info(done: Int, total: Int, title: String): ForegroundInfo {
        val manager = applicationContext.getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(NotificationChannel(CHANNEL, "downloads", NotificationManager.IMPORTANCE_LOW))
        val open = Intent(applicationContext, MainActivity::class.java).putExtra("route", "#/offline")
        val notification = NotificationCompat.Builder(applicationContext, CHANNEL)
            .setSmallIcon(android.R.drawable.stat_sys_download)
            .setContentTitle("keeping music on this device")
            .setContentText("${done + 1} of $total · $title")
            .setProgress(total, done, false)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setContentIntent(PendingIntent.getActivity(applicationContext, 1, open, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
            .build()
        return if (Build.VERSION.SDK_INT >= 29) ForegroundInfo(2, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC) else ForegroundInfo(2, notification)
    }

    companion object {
        private const val CHANNEL = "downloads"
        @Volatile var running = false
    }
}
