package com.evs.schoolbell

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import java.util.concurrent.TimeUnit

class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        try {
            BellScheduler.rescheduleFromCache(context)
            val req = PeriodicWorkRequestBuilder<BellSyncWorker>(6, TimeUnit.HOURS).build()
            WorkManager.getInstance(context).enqueueUniquePeriodicWork(
                "evs_school_bell_periodic_sync",
                ExistingPeriodicWorkPolicy.KEEP,
                req
            )
        } catch (_: Exception) {
        }
    }
}
