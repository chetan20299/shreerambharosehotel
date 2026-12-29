package com.srbh.pos

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.ContentValues
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.provider.Settings
import android.provider.MediaStore
import android.bluetooth.BluetoothAdapter
import android.util.Base64
import android.view.KeyEvent
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.widget.Toast
import androidx.core.content.FileProvider
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewClientCompat
import org.json.JSONObject
import java.io.File
import java.io.FileNotFoundException

/**
 * Ram Bharose POS: the web app (pos-android/web, bundled in the APK) in a full-screen web view.
 * - Printing: direct to the POS built-in printer / a Bluetooth printer (Printers.kt), RawBT app as fallback; real results go back.
 * - Update: downloads the new APK (Drive link) and opens the installer (Updater.kt).
 * - PDF share / download: through the SRBHAndroid bridge (a web view cannot share files or download blobs by itself).
 * - Data, login, orders: exactly the same Firebase backend as the website.
 */
class MainActivity : Activity() {
    private lateinit var web: WebView
    private lateinit var printers: Printers
    private lateinit var updater: Updater
    private var onBtPermission: ((Boolean, Boolean) -> Unit)? = null
    private var onBtEnable: ((Boolean) -> Unit)? = null

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        // First start after an update: before the web view exists, delete every file it kept from the old version
        // (page cache, compiled scripts, service workers, the open page). Login, unsent orders and the printer stay.
        val prefs = getSharedPreferences("app", MODE_PRIVATE)
        val installed = packageManager.getPackageInfo(packageName, 0).lastUpdateTime
        val updated = prefs.getLong("installed", 0L) != installed
        if (updated) forgetOldVersion()
        printers = Printers(this).apply { bind() }
        updater = Updater(this)
        web = WebView(this).apply { setBackgroundColor(0xFFFBF6EE.toInt()) } // cream while the page loads (no white flash)
        setContentView(web)
        val loader = WebViewAssetLoader.Builder().setDomain(HOST).addPathHandler("/", AppFiles()).build()
        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            // The web app checks for "SRBHPOS" to print through RawBT and use the bridge.
            userAgentString = "$userAgentString SRBHPOS/${BuildConfig.VERSION_NAME}"
        }
        web.addJavascriptInterface(Bridge(), "SRBHAndroid")
        web.webChromeClient = WebChromeClient()
        web.webViewClient = object : WebViewClientCompat() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
                loader.shouldInterceptRequest(request.url)
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean = openOutside(request.url.toString())
        }
        if (updated) { web.clearCache(true); prefs.edit().putLong("installed", installed).apply() }
        if (state == null || updated) web.loadUrl("https://$HOST/") else web.restoreState(state)
    }

    private fun forgetOldVersion() {
        cacheDir.listFiles()?.forEach { it.deleteRecursively() }
        val data = File(dataDir, "app_webview")
        for (dir in listOf(data, File(data, "Default"))) for (n in OLD_FILES) File(dir, n).deleteRecursively()
    }

    override fun onSaveInstanceState(out: Bundle) { super.onSaveInstanceState(out); web.saveState(out) }

    override fun onDestroy() { printers.unbind(); printers.closeBt(); super.onDestroy() }
    override fun onResume() { super.onResume(); printers.warmUp() } // back in the app: have the Bluetooth printer link ready

    /** Async bridge reply: window.srbhNative.done(reqId, payload) on the UI thread. */
    fun done(reqId: String, payload: JSONObject) = runOnUiThread {
        if (!isDestroyed) web.evaluateJavascript("window.srbhNative && window.srbhNative.done(${JSONObject.quote(reqId)}, $payload)", null)
    }

    /** Asks for Bluetooth "Nearby devices" (Android 12+). cb(granted, permanentlyDenied). */
    fun askBluetooth(cb: (Boolean, Boolean) -> Unit) {
        if (printers.hasBtPermission()) return cb(true, false)
        onBtPermission?.invoke(false, false) // an older request never answered
        onBtPermission = cb
        requestPermissions(arrayOf(Manifest.permission.BLUETOOTH_CONNECT), RC_BT)
    }

    override fun onRequestPermissionsResult(code: Int, perms: Array<out String>, results: IntArray) {
        super.onRequestPermissionsResult(code, perms, results)
        if (code != RC_BT) return
        val ok = results.isNotEmpty() && results[0] == PackageManager.PERMISSION_GRANTED
        val permanent = !ok && Build.VERSION.SDK_INT >= 31 && !shouldShowRequestPermissionRationale(Manifest.permission.BLUETOOTH_CONNECT)
        onBtPermission?.also { onBtPermission = null }?.invoke(ok, permanent)
    }

    /** Asks Android to turn Bluetooth on. cb(turnedOn). */
    fun askBluetoothOn(cb: (Boolean) -> Unit) {
        onBtEnable = cb
        try { startActivityForResult(Intent(BluetoothAdapter.ACTION_REQUEST_ENABLE), RC_BT_ON) }
        catch (e: Exception) { onBtEnable = null; cb(false) }
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(code: Int, result: Int, data: Intent?) {
        super.onActivityResult(code, result, data)
        if (code == RC_BT_ON) onBtEnable?.also { onBtEnable = null }?.invoke(result == RESULT_OK)
    }

    /** Opens a settings screen / other app; never crashes. */
    fun open(i: Intent) = runOnUiThread {
        try { startActivity(i) } catch (e: Exception) { Toast.makeText(this, "Could not open settings", Toast.LENGTH_LONG).show() }
    }

    /** Android Back = the app's own Back (closes a dialog / previous page); on the first page it closes the app. */
    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        if (event.keyCode == KeyEvent.KEYCODE_BACK) { // handled here: the web view would swallow it
            if (event.action == KeyEvent.ACTION_UP) handleBack()
            return true
        }
        return super.dispatchKeyEvent(event)
    }

    /** Back gesture (edge swipe) on phones that deliver it without a key event. */
    @Deprecated("Same as the Back key")
    override fun onBackPressed() = handleBack()

    /** The web app closes a popup / menu or runs the page's own back first; otherwise previous page, or close the app. */
    private fun handleBack() {
        web.evaluateJavascript("(window.srbhBack && window.srbhBack()) ? 1 : 0") { handled ->
            if (handled != "1") { if (web.canGoBack()) web.goBack() else finish() }
        }
    }

    /** App pages stay inside; intent: links, WhatsApp, phone calls, Play Store and other sites open in their apps. */
    private fun openOutside(url: String): Boolean {
        val uri = Uri.parse(url)
        if (uri.host == HOST) return false
        try {
            if (url.startsWith("intent:")) {
                val i = Intent.parseUri(url, Intent.URI_INTENT_SCHEME).apply { addCategory(Intent.CATEGORY_BROWSABLE); component = null; selector = null }
                try { startActivity(i) } catch (e: ActivityNotFoundException) { // app not installed → its fallback page / Play Store
                    val pkg = i.`package`
                    val fallback = i.getStringExtra("browser_fallback_url") ?: if (pkg != null) "market://details?id=$pkg" else null
                    if (fallback != null) startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(fallback))) else throw e
                }
            } else startActivity(Intent(Intent.ACTION_VIEW, uri))
        } catch (e: Exception) {
            Toast.makeText(this, "No app found to open this", Toast.LENGTH_LONG).show()
        }
        return true
    }

    /** Serves the bundled web app; any unknown path without a file extension is an app page → index.html. */
    private inner class AppFiles : WebViewAssetLoader.PathHandler {
        override fun handle(path: String): WebResourceResponse? {
            val p = path.trimStart('/').ifEmpty { "index.html" }
            return try { file(p) } catch (e: FileNotFoundException) {
                if (p.substringAfterLast('/').contains('.')) null else try { file("index.html") } catch (e: FileNotFoundException) { null }
            }
        }
        private fun file(p: String) = WebResourceResponse(mime(p), if (mime(p).startsWith("text/") || p.endsWith(".js") || p.endsWith(".json")) "utf-8" else null, assets.open("www/$p")).apply {
            responseHeaders = mapOf("Cache-Control" to "no-store") // always read from the installed app
        }
        private fun mime(p: String) = when (p.substringAfterLast('.').lowercase()) {
            "html" -> "text/html"; "js", "mjs" -> "text/javascript"; "css" -> "text/css"; "json" -> "application/json"
            "webmanifest" -> "application/manifest+json"; "svg" -> "image/svg+xml"; "png" -> "image/png"; "jpg", "jpeg" -> "image/jpeg"
            "ico" -> "image/x-icon"; "woff2" -> "font/woff2"; "woff" -> "font/woff"; "txt" -> "text/plain"; else -> "application/octet-stream"
        }
    }

    /** window.SRBHAndroid in the web app. */
    inner class Bridge {
        /** Saves a file (PDF report / backup) to Downloads. */
        @JavascriptInterface
        fun saveFile(name: String, mime: String, base64: String): String = try {
            val bytes = Base64.decode(base64, Base64.DEFAULT)
            val safe = name.replace(Regex("[\\\\/:*?\"<>|]"), "_")
            if (Build.VERSION.SDK_INT >= 29) {
                val values = ContentValues().apply {
                    put(MediaStore.Downloads.DISPLAY_NAME, safe); put(MediaStore.Downloads.MIME_TYPE, mime)
                    put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
                }
                val uri = contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values) ?: error("no Downloads")
                contentResolver.openOutputStream(uri)!!.use { it.write(bytes) }
            } else File(getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS), safe).writeBytes(bytes)
            toast("Saved in Downloads: $safe"); "saved"
        } catch (e: Exception) { toast("Could not save: ${e.message}"); "error" }

        /** Opens the Android share sheet (WhatsApp etc.) with the file. */
        @JavascriptInterface
        fun shareFile(name: String, mime: String, base64: String, title: String): String = try {
            val dir = File(cacheDir, "share").apply { mkdirs() }
            val f = File(dir, name.replace(Regex("[\\\\/:*?\"<>|]"), "_")).apply { writeBytes(Base64.decode(base64, Base64.DEFAULT)) }
            val uri = FileProvider.getUriForFile(this@MainActivity, "$packageName.files", f)
            val send = Intent(Intent.ACTION_SEND).setType(mime).putExtra(Intent.EXTRA_STREAM, uri).putExtra(Intent.EXTRA_TEXT, title)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            runOnUiThread { startActivity(Intent.createChooser(send, title)) }
            "shared"
        } catch (e: Exception) { toast("Could not share: ${e.message}"); "error" }

        /** App + printer facts for the web app. */
        @JavascriptInterface
        fun info(): String = JSONObject()
            .put("versionCode", BuildConfig.VERSION_CODE).put("versionName", BuildConfig.VERSION_NAME)
            .put("builtin", printers.builtin).put("bluetooth", printers.btState())
            .put("canInstall", updater.canInstall()).toString()

        @JavascriptInterface
        fun printers(): String = printers.list().toString()

        @JavascriptInterface
        fun selected(): String = printers.selected()?.toString() ?: "null"

        @JavascriptInterface
        fun choosePrinter(reqId: String) = runOnUiThread { printers.choose(reqId) }

        @JavascriptInterface
        fun forgetPrinter() = printers.forget()

        /** Prints ready ESC/POS bytes on the chosen printer; result via srbhNative.done. */
        @JavascriptInterface
        fun print(reqId: String, base64: String) {
            val bytes = try { Base64.decode(base64, Base64.DEFAULT) } catch (e: Exception) { return done(reqId, Printers.fail("unknown", "Bad print data")) }
            runOnUiThread { printers.print(reqId, bytes) }
        }

        @JavascriptInterface
        fun requestBluetooth(reqId: String) = runOnUiThread {
            askBluetooth { ok, permanent -> done(reqId, JSONObject().put("ok", ok).put("permanent", permanent)) }
        }

        @JavascriptInterface
        fun openAppSettings() = open(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName")))

        @JavascriptInterface
        fun openInstallSettings() {
            if (Build.VERSION.SDK_INT >= 26) open(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:$packageName")))
            else openAppSettings()
        }

        /** Starts downloading the new APK (Google Drive link or any https link). Returns "ok" or an error text. */
        @JavascriptInterface
        fun downloadUpdate(url: String): String = updater.start(url)

        /** The Android installer was closed without installing: open it again (no new download). */
        @JavascriptInterface
        fun installUpdate() = updater.openAgain()

        @JavascriptInterface
        fun updateStatus(): String = updater.status().toString()

        private fun toast(msg: String) = runOnUiThread { Toast.makeText(this@MainActivity, msg, Toast.LENGTH_LONG).show() }
    }

    companion object {
        const val HOST = "appassets.androidplatform.net"
        /** Web view folders tied to one app version. NOT here: Local Storage + IndexedDB (login, unsent orders, language, printer). */
        private val OLD_FILES = listOf("Cache", "Code Cache", "GPUCache", "Service Worker", "CacheStorage", "Application Cache", "Session Storage", "blob_storage")
        private const val RC_BT = 41
        private const val RC_BT_ON = 42
    }
}
