package com.srbh.pos

import android.Manifest
import android.annotation.SuppressLint
import android.app.AlertDialog
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothSocket
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.ServiceConnection
import android.content.pm.PackageManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.provider.Settings
import net.nyx.printerservice.print.IPrinterService
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.util.UUID
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.concurrent.thread

/**
 * Direct printing: POS built-in printer (vendor NYX printer service over AIDL) or a Bluetooth thermal printer (classic SPP).
 * The web app sends ready ESC/POS bytes; we report the real result back. The Bluetooth link stays open between slips
 * (no reconnect per bill) and is reopened by itself once when it dropped.
 */
@SuppressLint("MissingPermission") // every Bluetooth call is behind hasBtPermission()
class Printers(private val a: MainActivity) {
    private val prefs = a.getSharedPreferences("printer", Context.MODE_PRIVATE)
    private val main = Handler(Looper.getMainLooper())
    private val worker = Executors.newSingleThreadExecutor()
    private val busy = AtomicBoolean(false)
    @Volatile private var nyx: IPrinterService? = null
    private var bound = false
    private var prefix = nyxPrefix()

    // ---------- built-in printer service ----------
    private val conn = object : ServiceConnection {
        override fun onServiceConnected(name: ComponentName, service: IBinder) { nyx = IPrinterService.Stub.asInterface(service) }
        override fun onServiceDisconnected(name: ComponentName) { nyx = null; main.postDelayed({ unbind(); bind() }, 2000) }
    }

    fun bind() {
        if (bound) return
        bound = tryBind(prefix) || tryBind(other(prefix)).also { if (it) prefix = other(prefix) }
    }

    fun unbind() {
        if (bound) try { a.unbindService(conn) } catch (_: Exception) {}
        bound = false; nyx = null
    }

    private fun tryBind(p: String) = try {
        a.bindService(Intent().setPackage("$p.printerservice").setAction("$p.printerservice.IPrinterService"), conn, Context.BIND_AUTO_CREATE)
            .also { if (!it) a.unbindService(conn) } // a failed bind still registers the connection
    } catch (_: Exception) { false }

    private fun other(p: String) = if (p == "com.incar") "net.nyx" else "com.incar"

    private fun nyxPrefix(): String {
        val soc = try { Class.forName("android.os.SystemProperties").getMethod("get", String::class.java).invoke(null, "ro.soc.model") as? String } catch (_: Exception) { null }
        return if (Build.VERSION.SDK_INT == 33 && soc == "SC9863A") "com.incar" else "net.nyx"
    }

    val builtin get() = nyx != null

    // ---------- Bluetooth / RawBT state ----------
    private val adapter: BluetoothAdapter? get() = (a.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager)?.adapter

    fun hasBtPermission() = Build.VERSION.SDK_INT < 31 ||
        a.checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED

    fun btState(): String = when {
        adapter == null -> "none"
        !hasBtPermission() -> "noPermission"
        adapter?.isEnabled != true -> "off"
        else -> "ok"
    }

    fun list(): JSONArray {
        val out = JSONArray()
        if (builtin) out.put(printer("builtin", "Built-in printer", "builtin"))
        if (btState() == "ok") try {
            adapter?.bondedDevices?.forEach { d -> out.put(printer("bt:${d.address}", d.name?.takeIf { it.isNotBlank() } ?: d.address, "bt")) }
        } catch (_: Exception) {}
        return out
    }

    private fun printer(id: String, name: String, kind: String) = JSONObject().put("id", id).put("name", name).put("kind", kind)

    /** The chosen printer; the first time, the built-in printer is chosen automatically when present. */
    fun selected(): JSONObject? {
        prefs.getString("selected", null)?.let { return try { JSONObject(it) } catch (_: Exception) { null } }
        if (builtin) return printer("builtin", "Built-in printer", "builtin").also { save(it) }
        return null
    }

    private fun save(p: JSONObject) { prefs.edit().putString("selected", p.toString()).apply(); warmUp() }
    fun forget() { prefs.edit().remove("selected").apply(); worker.execute { closeBt() } }

    /** Opens the Bluetooth link in the background (app start / back to the app / printer chosen), so the first bill prints at once. */
    fun warmUp() {
        val p = prefs.getString("selected", null)?.let { try { JSONObject(it) } catch (_: Exception) { null } } ?: return
        if (p.optString("kind") != "bt" || btState() != "ok") return
        worker.execute { if (!busy.get()) try { link(p.optString("id").removePrefix("bt:")) } catch (_: Exception) {} }
    }

    // ---------- choose dialog ----------
    fun choose(reqId: String) {
        if (!hasBtPermission() && adapter != null) {
            a.askBluetooth { ok, _ -> showChooser(reqId, denied = !ok) }
        } else showChooser(reqId, denied = false)
    }

    private fun showChooser(reqId: String, denied: Boolean) {
        val items = list()
        if (denied && items.length() == 0) return a.done(reqId, fail("denied"))
        val names = (0 until items.length()).map { items.getJSONObject(it).getString("name") }.toMutableList()
        val btOff = adapter != null && hasBtPermission() && adapter?.isEnabled != true
        if (btOff) names += "Turn on Bluetooth"
        val hint = items.length() == 0 && !btOff
        if (hint) names += "No printer found. Pair the printer in Android Bluetooth settings first."
        AlertDialog.Builder(a)
            .setTitle("Choose printer")
            .setItems(names.toTypedArray()) { _, i ->
                when {
                    i < items.length() -> { val p = items.getJSONObject(i); save(p); a.done(reqId, JSONObject().put("ok", true).put("printer", p)) }
                    btOff && i == items.length() -> a.askBluetoothOn { on -> if (on) showChooser(reqId, false) else a.done(reqId, fail("btOff")) }
                    else -> { a.open(Intent(Settings.ACTION_BLUETOOTH_SETTINGS)); a.done(reqId, fail("none")) }
                }
            }
            .setNegativeButton("Cancel") { d, _ -> d.cancel() }
            .setOnCancelListener { a.done(reqId, fail("cancelled")) }
            .show()
    }

    // ---------- print ----------
    fun print(reqId: String, bytes: ByteArray) {
        val p = selected() ?: return a.done(reqId, fail("notConnected", "No printer chosen"))
        val kind = p.optString("kind")
        if (!busy.compareAndSet(false, true)) return a.done(reqId, fail("busy", "Another slip is printing"))
        worker.execute {
            val r = try {
                when (kind) {
                    "builtin" -> printBuiltin(bytes)
                    "bt" -> printBt(p.optString("id").removePrefix("bt:"), bytes)
                    else -> fail("notConnected", "No printer chosen")
                }
            } catch (e: Exception) { fail("unknown", e.message ?: e.javaClass.simpleName) }
            finally { busy.set(false) }
            a.done(reqId, r)
        }
    }

    private fun printBuiltin(bytes: ByteArray): JSONObject {
        if (nyx == null) { main.post { unbind(); bind() }; Thread.sleep(1500) } // service restarted: bind again once and wait
        val s = nyx ?: return fail("notConnected", "Built-in printer service not available")
        return try {
            val st = s.printerStatus // only real stoppers block; unknown status values (other models) still try to print
            if (st == -1201 || st == -1203 || st == -1204 || st == -1206) return nyxError(st)
            val r = s.printEscposData(bytes)
            if (r != 0) nyxError(r) else JSONObject().put("ok", true)
        } catch (e: android.os.RemoteException) { fail("notConnected", "Built-in printer service stopped") }
    }

    private fun nyxError(code: Int): JSONObject = when (code) {
        -1201 -> fail("coverOpen", "Printer cover is open")
        -1203 -> fail("paperOut", "Printer is out of paper")
        -1204 -> fail("overheat", "Printer is too hot")
        -1206 -> fail("busy", "Printer is busy")
        -1003 -> fail("timeout", "Printer did not answer")
        -1098, -1100, -1101, -1103, -1105, -1106 -> fail("notConnected", "Built-in printer not connected ($code)")
        else -> fail("unknown", "Printer error $code")
    }

    private fun printBt(mac: String, bytes: ByteArray): JSONObject {
        val ad = adapter ?: return fail("notConnected", "This phone has no Bluetooth")
        if (!hasBtPermission()) return fail("denied", "Bluetooth permission is off")
        if (!ad.isEnabled) { closeBt(); return fail("btOff", "Bluetooth is off") }
        // Use the open link; if writing fails (printer was switched off / walked out of range), reopen once and resend.
        for (attempt in 0..1) {
            val sock = link(mac) ?: return lastConnect
            try {
                val out = sock.outputStream
                var i = 0
                while (i < bytes.size) { val n = minOf(512, bytes.size - i); out.write(bytes, i, n); out.flush(); i += n; Thread.sleep(20) }
                Thread.sleep(150)
                return JSONObject().put("ok", true)
            } catch (e: IOException) { closeBt(); if (attempt == 1) return fail("lost", "Connection dropped while printing") }
        }
        return fail("lost", "Connection dropped while printing")
    }

    private var btSock: BluetoothSocket? = null
    private var btMac: String? = null

    /** The open link to this printer, or a new one (null = could not connect; reason in lastConnect). Worker thread only. */
    private fun link(mac: String): BluetoothSocket? {
        btSock?.let { if (btMac == mac && it.isConnected) return it }
        closeBt()
        val ad = adapter ?: return null
        val dev = try { ad.getRemoteDevice(mac) } catch (_: Exception) { lastConnect = fail("notConnected", "Printer not found"); return null }
        try { ad.cancelDiscovery() } catch (_: Exception) {} // needs BLUETOOTH_SCAN on 12+; not running then anyway
        val s = connect { dev.createRfcommSocketToServiceRecord(SPP) } ?: connect { dev.createInsecureRfcommSocketToServiceRecord(SPP) } ?: return null
        btSock = s; btMac = mac
        return s
    }

    fun closeBt() { try { btSock?.close() } catch (_: IOException) {}; btSock = null; btMac = null }

    private var lastConnect = fail("notConnected", "Printer is off or out of range")

    /** Connects within 8 s; null on failure (reason in lastConnect). */
    private fun connect(make: () -> BluetoothSocket): BluetoothSocket? {
        val s = try { make() } catch (_: Exception) { lastConnect = fail("notConnected", "Printer is off or out of range"); return null }
        var ok = false
        val t = thread { ok = try { s.connect(); true } catch (_: Exception) { false } }
        t.join(8000)
        if (t.isAlive || !ok) {
            lastConnect = if (t.isAlive) fail("timeout", "Printer did not answer") else fail("notConnected", "Printer is off or out of range")
            try { s.close() } catch (_: IOException) {}
            return null
        }
        return s
    }

    companion object {
        private val SPP: UUID = UUID.fromString("00001101-0000-1000-8000-00805F9B34FB")
        fun fail(error: String, detail: String? = null): JSONObject = JSONObject().put("ok", false).put("error", error).apply { if (detail != null) put("detail", detail) }
    }
}
