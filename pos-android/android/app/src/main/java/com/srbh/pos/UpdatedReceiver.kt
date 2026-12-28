package com.srbh.pos

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** After an update: opens the new app by itself. Android 10+ does not allow that; there the installer's "Open" button does it. */
class UpdatedReceiver : BroadcastReceiver() {
    override fun onReceive(c: Context, i: Intent) {
        if (i.action != Intent.ACTION_MY_PACKAGE_REPLACED) return
        try { c.startActivity(Intent(c, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) } catch (_: Exception) {}
    }
}
