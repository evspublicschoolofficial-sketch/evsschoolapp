package com.evs.schoolbell

import android.content.Context
import androidx.work.Worker
import androidx.work.WorkerParameters

class BellSyncWorker(
    context: Context,
    params: WorkerParameters
) : Worker(context, params) {

    override fun doWork(): Result {
        return try {
            BellScheduler.syncFromServerAndSchedule(applicationContext)
            Result.success()
        } catch (_: Exception) {
            Result.retry()
        }
    }
}
