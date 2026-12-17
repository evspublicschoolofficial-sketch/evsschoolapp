package com.evs.drivertracker

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action == Intent.ACTION_BOOT_COMPLETED || intent.action == Intent.ACTION_MY_PACKAGE_REPLACED) {
            val pendingResult = goAsync()
            Thread {
                try {
                    ApiClient.fetchAndSaveSchedule(context)
                    ScheduleManager.applyScheduleNow(context)
                } finally {
                    pendingResult.finish()
                }
            }.start()
        }
    }
}
