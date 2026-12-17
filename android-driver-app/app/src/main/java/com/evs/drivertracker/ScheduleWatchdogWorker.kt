package com.evs.drivertracker

import android.content.Context
import androidx.work.Worker
import androidx.work.WorkerParameters

class ScheduleWatchdogWorker(
    appContext: Context,
    workerParams: WorkerParameters
) : Worker(appContext, workerParams) {

    override fun doWork(): Result {
        ApiClient.fetchAndSaveSchedule(applicationContext)
        ScheduleManager.applyScheduleNow(applicationContext)
        return Result.success()
    }
}
