package com.srbh.pos

import android.app.Activity
import android.app.DownloadManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Environment
import androidx.core.content.FileProvider
import org.json.JSONObject
import java.io.File

/** APK self-update: download (Google Drive links work) with DownloadManager, then open the Android installer. Progress is polled. */
class Updater(private val a: Activity) {
    private val prefs = a.getSharedPreferences("update", Context.MODE_PRIVATE)
    private val dm get() = a.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
    private val file get() = File(a.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS), "update.apk")

    fun canInstall() = Build.VERSION.SDK_INT < 26 || a.packageManager.canRequestPackageInstalls()

    /** Starts the download; returns "ok" or an error text. */
    fun start(url: String): String = try {
        val link = directLink(url.trim()) ?: error("Only https links work")
        prefs.getLong("id", -1L).takeIf { it >= 0 }?.let { dm.remove(it) }
        file.delete()
        val req = DownloadManager.Request(Uri.parse(link))
            .setTitle("Ram Bharose POS update")
            .setMimeType("application/vnd.android.package-archive")
            .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
            .setDestinationInExternalFilesDir(a, Environment.DIRECTORY_DOWNLOADS, "update.apk")
        prefs.edit().putLong("id", dm.enqueue(req)).putBoolean("launched", false).putInt("from", BuildConfig.VERSION_CODE).apply()
        "ok"
    } catch (e: Exception) { e.message ?: "error" }

    /** The next status() call opens the installer again. */
    fun openAgain() = prefs.edit().putBoolean("launched", false).apply()

    fun status(): JSONObject {
        val id = prefs.getLong("id", -1L)
        // Nothing started, or the update already installed (the app restarted on a newer version).
        if (id < 0 || prefs.getInt("from", 0) != BuildConfig.VERSION_CODE) { if (id >= 0) file.delete(); prefs.edit().clear().apply(); return state("idle") }
        try {
            dm.query(DownloadManager.Query().setFilterById(id)).use { c ->
                if (!c.moveToFirst()) return state("idle")
                val st = c.getInt(c.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS))
                val done = c.getLong(c.getColumnIndexOrThrow(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR))
                val total = c.getLong(c.getColumnIndexOrThrow(DownloadManager.COLUMN_TOTAL_SIZE_BYTES))
                return when (st) {
                    DownloadManager.STATUS_SUCCESSFUL -> install()
                    DownloadManager.STATUS_FAILED -> state("failed", 0,
                        "Download failed (${c.getInt(c.getColumnIndexOrThrow(DownloadManager.COLUMN_REASON))}). Check the internet and the link.")
                    else -> state("downloading", if (total > 0) (done * 100 / total).toInt().coerceIn(0, 100) else 0)
                }
            }
        } catch (e: Exception) { return state("failed", 0, e.message ?: "error") }
    }

    private fun install(): JSONObject {
        val f = file
        val head = try { f.inputStream().use { s -> ByteArray(2).also { s.read(it) } } } catch (_: Exception) { ByteArray(2) }
        if (head[0] != 'P'.code.toByte() || head[1] != 'K'.code.toByte())
            return state("failed", 100, "The link did not give an APK file. Share the Drive file as 'Anyone with the link'.")
        // The link holds the version this phone already has (or an older one): nothing to install.
        @Suppress("DEPRECATION")
        val code = a.packageManager.getPackageArchiveInfo(f.path, 0)?.versionCode
            ?: return state("failed", 100, "The downloaded APK is damaged. Try again.")
        if (code <= BuildConfig.VERSION_CODE) return state("latest", 100)
        if (!canInstall()) return state("failed", 100, "allowInstall")
        if (!prefs.getBoolean("launched", false)) {
            val uri = FileProvider.getUriForFile(a, "${a.packageName}.files", f)
            val i = Intent(Intent.ACTION_VIEW).setDataAndType(uri, "application/vnd.android.package-archive")
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
            a.runOnUiThread { try { a.startActivity(i) } catch (_: Exception) {} }
            prefs.edit().putBoolean("launched", true).apply()
        }
        return state("installing", 100)
    }

    private fun state(s: String, progress: Int = 0, error: String? = null) =
        JSONObject().put("state", s).put("progress", progress).put("error", error ?: JSONObject.NULL)

    companion object {
        /** Google Drive share/open links → direct download link; other https links unchanged; anything else null. */
        fun directLink(url: String): String? {
            val u = Uri.parse(url)
            if (u.scheme != "https") return null
            if (u.host == "drive.google.com") {
                val id = Regex("/file/d/([\\w-]+)").find(u.path ?: "")?.groupValues?.get(1) ?: u.getQueryParameter("id")
                if (!id.isNullOrBlank()) return "https://drive.usercontent.google.com/download?id=$id&export=download&confirm=t"
            }
            return url
        }
    }
}
