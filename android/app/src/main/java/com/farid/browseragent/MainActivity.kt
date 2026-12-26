package com.farid.browseragent

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Canvas
import android.net.Uri
import android.os.Bundle
import android.util.Base64
import android.view.View
import android.view.inputmethod.EditorInfo
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.WebViewAssetLoader
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream

class MainActivity : AppCompatActivity() {

    private lateinit var store: SecureStore
    private lateinit var panelWebView: WebView
    private lateinit var browserWebView: WebView
    private lateinit var btnTabPanel: Button
    private lateinit var btnTabBrowser: Button
    private lateinit var browserToolbar: LinearLayout
    private lateinit var urlInput: EditText
    private lateinit var btnGoUrl: Button
    private lateinit var takeoverBanner: LinearLayout
    private lateinit var takeoverText: TextView
    private lateinit var btnResumeAgent: Button

    private var showingBrowser = false
    private var fileUploadCallback: ValueCallback<Array<Uri>>? = null
    private var pendingMicRequest: PermissionRequest? = null

    private var leaseOwner: String? = null
    private var leaseTabId: Any? = null
    private var leaseExpiresAt: Long = 0L
    private var takeoverPaused: Boolean = false

    private val workTabId = 1
    private var currentBrowserUrl: String = "https://www.google.com"
    private var currentBrowserTitle: String = "Google"

    private val assetLoader by lazy {
        WebViewAssetLoader.Builder()
            .addPathHandler("/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()
    }

    private val fileChooserLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val cb = fileUploadCallback
        fileUploadCallback = null
        if (cb == null) return@registerForActivityResult
        if (result.resultCode != Activity.RESULT_OK || result.data == null) {
            cb.onReceiveValue(null)
            return@registerForActivityResult
        }
        val data = result.data!!
        val uris = mutableListOf<Uri>()
        val clip = data.clipData
        if (clip != null) {
            for (i in 0 until clip.itemCount) {
                clip.getItemAt(i).uri?.let { uris.add(it) }
            }
        } else {
            data.data?.let { uris.add(it) }
        }
        cb.onReceiveValue(if (uris.isEmpty()) null else uris.toTypedArray())
    }

    private val micPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        val req = pendingMicRequest
        pendingMicRequest = null
        if (granted && req != null) {
            req.grant(req.resources)
        } else {
            req?.deny()
            if (!granted) {
                Toast.makeText(this, R.string.mic_denied, Toast.LENGTH_LONG).show()
            }
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        val root = findViewById<View>(R.id.rootContainer)
        ViewCompat.setOnApplyWindowInsetsListener(root) { v, insets ->
            val bars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.ime()
            )
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            insets
        }

        store = SecureStore(this)
        panelWebView = findViewById(R.id.panelWebView)
        browserWebView = findViewById(R.id.browserWebView)
        btnTabPanel = findViewById(R.id.btnTabPanel)
        btnTabBrowser = findViewById(R.id.btnTabBrowser)
        browserToolbar = findViewById(R.id.browserToolbar)
        urlInput = findViewById(R.id.urlInput)
        btnGoUrl = findViewById(R.id.btnGoUrl)
        takeoverBanner = findViewById(R.id.takeoverBanner)
        takeoverText = findViewById(R.id.takeoverText)
        btnResumeAgent = findViewById(R.id.btnResumeAgent)

        setupPanelWebView()
        setupBrowserWebView()
        setupControls()
        setupBackNavigation()

        panelWebView.loadUrl(PANEL_URL)
        browserWebView.loadUrl(currentBrowserUrl)
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun setupPanelWebView() {
        val s = panelWebView.settings
        s.javaScriptEnabled = true
        s.domStorageEnabled = true
        s.databaseEnabled = false
        s.allowFileAccess = false
        s.allowContentAccess = true
        s.mediaPlaybackRequiresUserGesture = false
        s.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
        s.javaScriptCanOpenWindowsAutomatically = false
        s.useWideViewPort = true
        s.loadWithOverviewMode = true

        panelWebView.addJavascriptInterface(PanelBridge(store, this), "__BA_ANDROID_NATIVE__")

        panelWebView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(
                view: WebView,
                request: WebResourceRequest
            ): WebResourceResponse? = assetLoader.shouldInterceptRequest(request.url)

            override fun shouldOverrideUrlLoading(
                view: WebView,
                request: WebResourceRequest
            ): Boolean {
                val url = request.url.toString()
                if (url.startsWith(PANEL_ORIGIN)) return false
                // External links open inside the Browser tab instead of replacing the panel.
                if (url.startsWith("https://") || url.startsWith("http://")) {
                    loadBrowserUrl(url)
                    switchToTab(showBrowser = true)
                    return true
                }
                return true
            }
        }

        panelWebView.webChromeClient = createSharedChromeClient(allowMic = true)
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun setupBrowserWebView() {
        val s = browserWebView.settings
        s.javaScriptEnabled = true
        s.domStorageEnabled = true
        s.allowFileAccess = false
        s.allowContentAccess = true
        s.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
        s.javaScriptCanOpenWindowsAutomatically = false
        s.setSupportMultipleWindows(false)
        s.useWideViewPort = true
        s.loadWithOverviewMode = true

        browserWebView.addJavascriptInterface(ContentBridge(this), "__BA_CONTENT_NATIVE__")

        browserWebView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(
                view: WebView,
                request: WebResourceRequest
            ): Boolean {
                val scheme = request.url.scheme?.lowercase() ?: ""
                return scheme != "https" && scheme != "http"
            }

            override fun onPageStarted(view: WebView, url: String?, favicon: Bitmap?) {
                super.onPageStarted(view, url, favicon)
                if (!url.isNullOrBlank()) {
                    currentBrowserUrl = url
                    urlInput.setText(url)
                }
                emitTabUpdated("loading")
            }

            override fun onPageFinished(view: WebView, url: String?) {
                super.onPageFinished(view, url)
                if (!url.isNullOrBlank()) {
                    currentBrowserUrl = url
                    urlInput.setText(url)
                }
                currentBrowserTitle = view.title ?: ""
                injectExtensionScripts(listOf("logic.js", "content.js"))
                emitTabUpdated("complete")
            }
        }

        browserWebView.webChromeClient = createSharedChromeClient(allowMic = false)
    }

    private fun createSharedChromeClient(allowMic: Boolean): WebChromeClient {
        return object : WebChromeClient() {
            override fun onShowFileChooser(
                webView: WebView?,
                filePathCallback: ValueCallback<Array<Uri>>?,
                fileChooserParams: FileChooserParams?
            ): Boolean {
                fileUploadCallback?.onReceiveValue(null)
                fileUploadCallback = filePathCallback
                val intent = try {
                    fileChooserParams?.createIntent()
                } catch (_: Throwable) {
                    null
                } ?: Intent(Intent.ACTION_GET_CONTENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    type = "*/*"
                }
                return try {
                    fileChooserLauncher.launch(Intent.createChooser(intent, "ফাইল বাছুন"))
                    true
                } catch (_: Throwable) {
                    fileUploadCallback?.onReceiveValue(null)
                    fileUploadCallback = null
                    false
                }
            }

            override fun onPermissionRequest(request: PermissionRequest?) {
                if (request == null) return
                val wantsAudio = request.resources.contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE)
                if (!allowMic || !wantsAudio) {
                    request.deny()
                    return
                }
                val hasMic = ContextCompat.checkSelfPermission(
                    this@MainActivity,
                    Manifest.permission.RECORD_AUDIO
                ) == PackageManager.PERMISSION_GRANTED
                if (hasMic) {
                    request.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE))
                } else {
                    pendingMicRequest = request
                    micPermissionLauncher.launch(Manifest.permission.RECORD_AUDIO)
                }
            }
        }
    }

    private fun setupControls() {
        btnTabPanel.setOnClickListener { switchToTab(showBrowser = false) }
        btnTabBrowser.setOnClickListener { switchToTab(showBrowser = true) }
        btnGoUrl.setOnClickListener { submitUrlInput() }
        urlInput.setOnEditorActionListener { _, actionId, _ ->
            if (actionId == EditorInfo.IME_ACTION_GO || actionId == EditorInfo.IME_ACTION_DONE) {
                submitUrlInput()
                true
            } else {
                false
            }
        }
        btnResumeAgent.setOnClickListener {
            setTakeoverPaused(false, "user-resumed")
        }
    }

    private fun submitUrlInput() {
        val raw = urlInput.text?.toString()?.trim().orEmpty()
        if (raw.isEmpty()) return
        val target = when {
            raw.startsWith("https://") -> raw
            raw.startsWith("http://") -> raw
            else -> "https://$raw"
        }
        loadBrowserUrl(target)
    }

    private fun setupBackNavigation() {
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                when {
                    showingBrowser && browserWebView.canGoBack() -> browserWebView.goBack()
                    showingBrowser -> switchToTab(showBrowser = false)
                    panelWebView.canGoBack() -> panelWebView.goBack()
                    else -> {
                        isEnabled = false
                        onBackPressedDispatcher.onBackPressed()
                    }
                }
            }
        })
    }

    fun switchToTab(showBrowser: Boolean) {
        showingBrowser = showBrowser
        panelWebView.visibility = if (showBrowser) View.GONE else View.VISIBLE
        browserWebView.visibility = if (showBrowser) View.VISIBLE else View.GONE
        browserToolbar.visibility = if (showBrowser) View.VISIBLE else View.GONE
        btnTabPanel.backgroundTintList = ContextCompat.getColorStateList(
            this, if (showBrowser) R.color.ba_surface_alt else R.color.ba_accent
        )
        btnTabBrowser.backgroundTintList = ContextCompat.getColorStateList(
            this, if (showBrowser) R.color.ba_accent else R.color.ba_surface_alt
        )
    }

    private fun loadBrowserUrl(url: String) {
        if (!url.startsWith("https://") && !url.startsWith("http://")) return
        currentBrowserUrl = url
        urlInput.setText(url)
        browserWebView.loadUrl(url)
    }

    private fun buildTabJson(): JSONObject {
        return JSONObject()
            .put("id", workTabId)
            .put("windowId", 1)
            .put("active", showingBrowser)
            .put("url", currentBrowserUrl)
            .put("title", currentBrowserTitle)
            .put("status", "complete")
    }

    fun getSourceTabJson(): String {
        val captured = buildTabJson().put("at", System.currentTimeMillis())
        return JSONObject()
            .put("ok", true)
            .put("captured", captured)
            .put("activatedIds", JSONArray().put(workTabId))
            .toString()
    }

    fun tabsQueryJson(query: JSONObject): String {
        val arr = JSONArray()
        val urlFilter = query.optString("url")
        if (urlFilter == PANEL_URL) {
            arr.put(
                JSONObject()
                    .put("id", 0)
                    .put("windowId", 1)
                    .put("active", !showingBrowser)
                    .put("url", PANEL_URL)
                    .put("title", getString(R.string.app_name))
            )
            return arr.toString()
        }
        arr.put(buildTabJson())
        return arr.toString()
    }

    fun tabGetJson(tabId: Int): String {
        return if (tabId == workTabId) buildTabJson().toString() else "null"
    }

    fun tabCreateJson(opts: JSONObject): String {
        val url = opts.optString("url")
        if (url.startsWith("https://") || url.startsWith("http://")) {
            runOnUiThread {
                loadBrowserUrl(url)
                if (opts.optBoolean("active", true)) {
                    switchToTab(showBrowser = true)
                }
            }
        }
        return buildTabJson().toString()
    }

    fun tabUpdateJson(tabId: Int, props: JSONObject): String {
        if (tabId == 0 && props.optBoolean("active", false)) {
            runOnUiThread { switchToTab(showBrowser = false) }
            return JSONObject().put("id", 0).put("url", PANEL_URL).put("windowId", 1).toString()
        }
        val url = props.optString("url")
        if (url.startsWith("https://") || url.startsWith("http://")) {
            runOnUiThread { loadBrowserUrl(url) }
        }
        if (props.has("active") && props.optBoolean("active")) {
            runOnUiThread { switchToTab(showBrowser = true) }
        }
        return buildTabJson().toString()
    }

    fun tabRemove(tabId: Int) {
        if (tabId == workTabId) {
            runOnUiThread {
                browserWebView.loadUrl("about:blank")
                currentBrowserUrl = "about:blank"
                currentBrowserTitle = ""
                switchToTab(showBrowser = false)
            }
        }
    }

    fun tabGoBack(tabId: Int) {
        if (tabId == workTabId || tabId == -1) {
            runOnUiThread {
                if (browserWebView.canGoBack()) browserWebView.goBack()
            }
        }
    }

    @Synchronized
    fun handleRunLease(type: String, owner: String, tabId: Any?): String {
        val now = System.currentTimeMillis()
        val active = leaseOwner != null && leaseExpiresAt > now
        val mine = active && owner.isNotEmpty() && leaseOwner == owner
        val ttlMs = 45_000L
        var granted = false
        var released = false
        when (type) {
            "run-lease-acquire" -> {
                if (owner.isNotEmpty() && (!active || mine)) {
                    leaseOwner = owner
                    leaseTabId = tabId ?: leaseTabId
                    leaseExpiresAt = now + ttlMs
                    granted = true
                }
            }
            "run-lease-heartbeat" -> {
                if (mine) {
                    leaseExpiresAt = now + ttlMs
                    granted = true
                }
            }
            "run-lease-release" -> {
                if (mine || (leaseOwner == owner && owner.isNotEmpty())) {
                    leaseOwner = null
                    leaseTabId = null
                    leaseExpiresAt = 0L
                    released = true
                }
            }
            "run-lease-status" -> {
                granted = mine
            }
        }
        val leaseNowActive = leaseOwner != null && leaseExpiresAt > now
        val leaseObj = if (leaseNowActive) {
            JSONObject()
                .put("owner", leaseOwner)
                .put("tabId", leaseTabId)
                .put("expiresAt", leaseExpiresAt)
        } else JSONObject.NULL
        return JSONObject()
            .put("ok", true)
            .put("granted", granted)
            .put("active", leaseNowActive)
            .put("mine", leaseNowActive && leaseOwner == owner)
            .put("released", released)
            .put("lease", leaseObj)
            .toString()
    }

    fun captureBrowserSnapshotJson(): String {
        val out = JSONObject()
        val w = browserWebView.width
        val h = browserWebView.height
        if (w <= 0 || h <= 0) {
            return out.put("ok", false).put("error", "no-browser-frame").toString()
        }
        var dataUrl: String? = null
        val latch = java.util.concurrent.CountDownLatch(1)
        runOnUiThread {
            try {
                val scale = (720f / w.toFloat()).coerceAtMost(1f)
                val bw = (w * scale).toInt().coerceAtLeast(1)
                val bh = (h * scale).toInt().coerceAtLeast(1)
                val bmp = Bitmap.createBitmap(bw, bh, Bitmap.Config.ARGB_8888)
                val canvas = Canvas(bmp)
                canvas.scale(scale, scale)
                browserWebView.draw(canvas)
                val baos = ByteArrayOutputStream()
                bmp.compress(Bitmap.CompressFormat.JPEG, 60, baos)
                bmp.recycle()
                dataUrl = "data:image/jpeg;base64," + Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP)
            } catch (_: Throwable) {
                dataUrl = null
            } finally {
                latch.countDown()
            }
        }
        latch.await(2, java.util.concurrent.TimeUnit.SECONDS)
        return if (dataUrl != null) {
            out.put("ok", true).put("dataUrl", dataUrl).toString()
        } else {
            out.put("ok", false).put("error", "capture-failed").toString()
        }
    }

    fun injectExtensionScripts(files: List<String>) {
        runOnUiThread {
            try {
                val bridgeJs = assets.open("content-bridge.js").bufferedReader().use { it.readText() }
                browserWebView.evaluateJavascript(bridgeJs, null)
                for (name in files) {
                    val js = assets.open("ext/$name").bufferedReader().use { it.readText() }
                    browserWebView.evaluateJavascript(js, null)
                }
            } catch (_: Throwable) {
                // Best-effort injection; panel handles retries cleanly.
            }
        }
    }

    fun sendMessageToBrowserTab(reqId: String, tabId: Int, msgJson: String) {
        if (tabId != workTabId) {
            deliverTabError(reqId, "Receiving end does not exist")
            return
        }
        runOnUiThread {
            val reqLit = JSONObject.quote(reqId)
            val msgLit = JSONObject.quote(msgJson)
            val js = "if (globalThis.__BA_CONTENT_DISPATCH__) { globalThis.__BA_CONTENT_DISPATCH__($reqLit, $msgLit); } else if (globalThis.__BA_CONTENT_NATIVE__) { globalThis.__BA_CONTENT_NATIVE__.replyToPanel($reqLit, '{\"ok\":false,\"error\":\"no-content-script\"}'); }"
            browserWebView.evaluateJavascript(js, null)
        }
    }

    fun deliverTabResponse(reqId: String, respJson: String) {
        runOnUiThread {
            val js = "globalThis.__BA_ANDROID_EVENTS__ && globalThis.__BA_ANDROID_EVENTS__.onTabMessageResponse(${JSONObject.quote(reqId)}, ${JSONObject.quote(respJson)});"
            panelWebView.evaluateJavascript(js, null)
        }
    }

    private fun deliverTabError(reqId: String, errMsg: String) {
        runOnUiThread {
            val js = "globalThis.__BA_ANDROID_EVENTS__ && globalThis.__BA_ANDROID_EVENTS__.onTabMessageError(${JSONObject.quote(reqId)}, ${JSONObject.quote(errMsg)});"
            panelWebView.evaluateJavascript(js, null)
        }
    }

    fun relayContentMessageToPanel(msgJson: String) {
        runOnUiThread {
            val sender = JSONObject().put("id", "browser-agent-android").put("tab", buildTabJson()).toString()
            val js = "globalThis.__BA_ANDROID_EVENTS__ && globalThis.__BA_ANDROID_EVENTS__.onContentMessage(${JSONObject.quote(msgJson)}, ${JSONObject.quote(sender)});"
            panelWebView.evaluateJavascript(js, null)
        }
    }

    fun onBrowserUserInteraction(eventType: String) {
        if (!showingBrowser) return
        setTakeoverPaused(true, eventType)
    }

    fun setTakeoverPaused(paused: Boolean, reason: String) {
        takeoverPaused = paused
        runOnUiThread {
            takeoverBanner.visibility = if (paused) View.VISIBLE else View.GONE
            if (paused) {
                takeoverText.text = getString(R.string.takeover_paused)
            }
            val js = "globalThis.__BA_ANDROID_EVENTS__ && globalThis.__BA_ANDROID_EVENTS__.onTakeoverState(${paused}, ${JSONObject.quote(reason)});"
            panelWebView.evaluateJavascript(js, null)
        }
    }

    private fun emitTabUpdated(status: String) {
        val tab = buildTabJson().put("status", status)
        val change = JSONObject().put("status", status).put("url", currentBrowserUrl)
        val js = "globalThis.__BA_ANDROID_EVENTS__ && globalThis.__BA_ANDROID_EVENTS__.onTabUpdated($workTabId, ${JSONObject.quote(change.toString())}, ${JSONObject.quote(tab.toString())});"
        panelWebView.evaluateJavascript(js, null)
    }

    override fun onDestroy() {
        fileUploadCallback?.onReceiveValue(null)
        pendingMicRequest?.deny()
        panelWebView.destroy()
        browserWebView.destroy()
        super.onDestroy()
    }

    companion object {
        private const val PANEL_ORIGIN = "https://appassets.androidplatform.net"
        private const val PANEL_URL = "$PANEL_ORIGIN/ext/panel.html"
    }
}
