package com.evs.schoolbell

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.content.ContextCompat

class BellAlarmReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val serviceIntent = Intent(context, BellRingingService::class.java).apply {
            putExtras(intent)
        }
        try {
            ContextCompat.startForegroundService(context, serviceIntent)
        } catch (_: Exception) {
        }

        // Immediately ensure upcoming bells (including tomorrow) remain scheduled
        try {
            BellScheduler.rescheduleFromCache(context)
        } catch (_: Exception) {
        }
    }
}
