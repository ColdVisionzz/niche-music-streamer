package io.github.coldvisionzz.niche

import android.Manifest
import android.annotation.SuppressLint
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.ConnectivityManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.util.Base64
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.webkit.RenderProcessGoneDetail
import android.webkit.ServiceWorkerClient
import android.webkit.ServiceWorkerController
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.addCallback
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.core.content.getSystemService
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.updatePadding
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONObject
import java.io.File
import kotlin.concurrent.thread

/** Where the page runs before there is a server: it then asks for one. Must match SETUP_HOST in frontend/src/lib/native.ts. */
private const val SETUP = "https://niche.invalid"

/** One WebView with the frontend in it, and the other end of frontend/src/lib/native.ts. */
class MainActivity : ComponentActivity() {
    private lateinit var root: FrameLayout
    private lateinit var web: WebView
    private lateinit var local: Local
    private var page: JavaScriptReplyProxy? = null
    private var keyboard = false
    @Volatile private var origin = SETUP

    private var chosen: ValueCallback<Array<Uri>>? = null
    private val chooseFiles = registerForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { answerFiles(it) }
    private val chooseFile = registerForActivityResult(ActivityResultContracts.OpenDocument()) { answerFiles(listOfNotNull(it)) }
    private val askToNotify = registerForActivityResult(ActivityResultContracts.RequestPermission()) {}

    private fun answerFiles(files: List<Uri>) {
        chosen?.onReceiveValue(files.toTypedArray())
        chosen = null
    }

    override fun onCreate(saved: Bundle?) {
        // Dark until the page says otherwise; its first theme is.
        val dark = SystemBarStyle.dark(Color.TRANSPARENT)
        enableEdgeToEdge(dark, dark)
        super.onCreate(saved)
        root = FrameLayout(this)
        setContentView(root)
        // The page ends where the system's bars and the keyboard begin; the root behind it has the page's colour.
        ViewCompat.setOnApplyWindowInsetsListener(root) { v, insets ->
            val i = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime())
            v.updatePadding(i.left, i.top, i.right, i.bottom)
            val typing = insets.isVisible(WindowInsetsCompat.Type.ime())
            if (typing != keyboard) {
                keyboard = typing
                tell(JSONObject().put("t", "keyboard").put("open", typing))
            }
            WindowInsetsCompat.CONSUMED
        }
        if (WebViewCompat.getCurrentWebViewPackage(this) == null || !WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            root.addView(TextView(this).apply {
                setText("niche needs a newer Android System WebView. Update it in the Play Store, then open niche again.")
                setPadding(64, 64, 64, 64)
            })
            return
        }
        if (BuildConfig.DEBUG) WebView.setWebContentsDebuggingEnabled(true) // otherwise the default: off, but for a system built for testing
        val network = getSystemService<ConnectivityManager>()!!
        local = Local(app) { network.activeNetwork != null }
        val worker = ServiceWorkerController.getInstance()
        worker.setServiceWorkerClient(object : ServiceWorkerClient() {
            override fun shouldInterceptRequest(request: WebResourceRequest) = local.answer(request, origin)
        })
        addWebView()
        app.downloads.listener = { m -> runOnUiThread { tell(m) } }
        app.updates.listener = { tellUpdate() }
        app.playback.control = { action, at -> runOnUiThread { tell(JSONObject().put("t", "action").put("action", action).put("seekTime", at)) } }
        // The page has a history entry per page and per open sheet. At its start, back leaves the music playing.
        onBackPressedDispatcher.addCallback(this) { if (web.canGoBack()) web.goBack() else moveTaskToBack(true) }
        open(route(intent) ?: saved?.getString("route"))
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun addWebView() {
        web = WebView(this)
        web.setBackgroundColor(Color.TRANSPARENT)
        web.isVerticalScrollBarEnabled = false
        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            // Play from the lock screen isn't a tap on the page.
            mediaPlaybackRequiresUserGesture = false
            // The page has its own type scale; the system's comes on top, as in a browser it would not.
            textZoom = 100
        }
        // Or the system may kill the page's process while it plays in the background.
        web.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false)
        web.webViewClient = Client()
        web.webChromeClient = Chrome()
        root.addView(web, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
    }

    /** Opens the page of the chosen server, or the question for one. */
    private fun open(route: String? = null) {
        origin = app.server ?: SETUP
        page = null
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) runCatching { WebViewCompat.removeWebMessageListener(web, "NicheNative") }
        // Only the server's own page may talk to the app.
        WebViewCompat.addWebMessageListener(web, "NicheNative", setOf(origin)) { _, message, _, isMainFrame, reply ->
            if (isMainFrame) {
                page = reply
                hear(JSONObject(message.data ?: return@addWebMessageListener))
            }
        }
        web.loadUrl("$origin/${route.orEmpty()}")
        app.server?.let { server -> thread { app.web.update(server) } }
    }

    /** "#/offline", from a shortcut or a notification. Other apps can send one too, so only a plain route passes. */
    private fun route(intent: Intent?) = intent?.getStringExtra("route")?.takeIf { Regex("^#/[A-Za-z0-9/?=&_%.-]*$").matches(it) }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        val route = route(intent) ?: return
        if (app.server != null && ::web.isInitialized) web.evaluateJavascript("location.hash = ${JSONObject.quote(route)}", null)
    }

    override fun onSaveInstanceState(out: Bundle) {
        super.onSaveInstanceState(out)
        if (::web.isInitialized) web.url?.let { Uri.parse(it).encodedFragment }?.let { out.putString("route", "#$it") }
    }

    override fun onStart() {
        super.onStart()
        app.updates.look()
    }

    override fun onDestroy() {
        super.onDestroy()
        if (!::web.isInitialized) return
        app.downloads.listener = null
        app.updates.listener = null
        app.playback.control = { _, _ -> }
        app.playback.stop()
        web.destroy()
    }

    // --- the bridge ---

    private fun tell(m: JSONObject) = page?.postMessage(m.toString())
    private fun reply(m: JSONObject, value: Any?) = runOnUiThread { tell(JSONObject().put("t", "reply").put("id", m.getInt("id")).put("value", value ?: JSONObject.NULL)) }

    private fun tellUpdate() {
        app.updates.newer?.let { tell(JSONObject().put("t", "update").put("kind", "app").put("version", it)) }
    }

    private fun hear(m: JSONObject) {
        val downloads = app.downloads
        when (m.getString("t")) {
            "bars" -> bars(m.getString("color"), m.getBoolean("light"))
            "metadata" -> app.playback.metadata(m)
            "playback" -> app.playback.state(m.getString("state"))
            "position" -> app.playback.position(m)
            "downloads" -> background { reply(m, downloads.sizes()) }
            "fetch" -> {
                val songs = m.getJSONArray("songs")
                if (songs.length() > 0) askToNotify()
                background { downloads.fetch(songs) }
            }
            "drop" -> background {
                downloads.drop(m.getJSONArray("ids").strings())
                reply(m, null)
            }
            "prune" -> background { downloads.prune(m.getJSONArray("songs").strings().toSet(), m.getJSONArray("covers").strings().toSet()) }
            "clear" -> background { downloads.clear() }
            "copy" -> getSystemService<ClipboardManager>()!!.setPrimaryClip(ClipData.newPlainText("niche", m.getString("text")))
            "share" -> share(m)
            "updates" -> tellUpdate() // it has just begun, and listens now
            "update" -> app.updates.newer?.let { browse(Uri.parse(Updates.apk(it))) }
            "connect" -> thread {
                try {
                    val found = Server.find(m.getString("address"))
                    runOnUiThread {
                        app.server = found
                        startOver()
                    }
                } catch (e: Exception) {
                    runOnUiThread { tell(JSONObject().put("t", "reply").put("id", m.getInt("id")).put("error", (e as? Server.NotFound)?.message ?: "that didn’t work: ${e.message}")) }
                }
            }
            "changeServer" -> {
                background { downloads.clear() }
                app.server = null
                startOver()
            }
        }
    }

    /** One thread, so a drop and the fetch after it stay in order. */
    private val files = java.util.concurrent.Executors.newSingleThreadExecutor()
    private fun background(work: () -> Unit) = files.execute(work)

    /** A new WebView: the old one's history leads to the other server. */
    private fun startOver() {
        app.playback.stop()
        root.removeView(web)
        web.destroy()
        addWebView()
        open()
    }

    private fun bars(color: String, light: Boolean) {
        root.setBackgroundColor(runCatching { Color.parseColor(color) }.getOrNull() ?: return)
        WindowCompat.getInsetsController(window, root).apply {
            isAppearanceLightStatusBars = light
            isAppearanceLightNavigationBars = light
        }
    }

    /** Once, when the first song is to be kept: its progress is a notification. */
    private fun askToNotify() {
        if (Build.VERSION.SDK_INT < 33 || app.askedToNotify) return
        app.askedToNotify = true
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) askToNotify.launch(Manifest.permission.POST_NOTIFICATIONS)
    }

    private fun browse(url: Uri) {
        try {
            startActivity(Intent(Intent.ACTION_VIEW, url).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        } catch (_: ActivityNotFoundException) {
        }
    }

    private fun share(m: JSONObject) {
        val folder = File(cacheDir, "share").apply { mkdirs() }
        val file = File(folder, m.getString("name").replace(Regex("[^A-Za-z0-9._-]"), "_"))
        file.writeBytes(Base64.decode(m.getString("data"), Base64.DEFAULT))
        val uri = FileProvider.getUriForFile(this, "$packageName.files", file)
        val send = Intent(Intent.ACTION_SEND).setType(m.getString("type")).putExtra(Intent.EXTRA_STREAM, uri).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        send.clipData = ClipData.newRawUri(null, uri) // for the picture in the share sheet
        startActivity(Intent.createChooser(send, null))
    }

    // --- the WebView ---

    private inner class Client : WebViewClient() {
        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? = local.answer(request, origin)

        /** Last.fm, MusicBrainz and the like open in the browser. */
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            if (originOf(request.url) == origin) return false
            if (request.url.scheme in listOf("http", "https", "mailto")) browse(request.url)
            return true
        }

        /** The page's process crashed or was killed: open it again where it was. */
        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            recreate()
            return true
        }
    }

    private inner class Chrome : WebChromeClient() {
        override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
            answerFiles(emptyList())
            chosen = callback
            // Any type: exports are .jsonl and .csv, which few file managers know. The page looks inside.
            val any = arrayOf("*/*")
            try {
                if (params.mode == FileChooserParams.MODE_OPEN_MULTIPLE) chooseFiles.launch(any) else chooseFile.launch(any)
            } catch (_: ActivityNotFoundException) {
                answerFiles(emptyList())
            }
            return true
        }
    }
}
