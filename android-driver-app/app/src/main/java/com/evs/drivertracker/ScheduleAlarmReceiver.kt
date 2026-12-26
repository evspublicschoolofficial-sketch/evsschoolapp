package com.evs.drivertracker

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

class ScheduleAlarmReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val pendingResult = goAsync()
        Thread {
            try {
                val sched = ApiClient.fetchAndSaveSchedule(context)
                ScheduleManager.scheduleDailyAlarms(context, sched)
                val eval = Prefs.evaluateScheduleIST(sched)
                when (intent.action) {
                    ScheduleManager.ACTION_START_BY_SCHEDULE -> {
                        if (sched.enabled && eval.isWithinWindow) {
                            Prefs.setManualOverride(context, false)
                            ScheduleManager.startTrackingService(context, manual = false)
                        }
                    }
                    ScheduleManager.ACTION_STOP_BY_SCHEDULE -> {
                        if (sched.enabled && !eval.isWithinWindow && !Prefs.isManualOverride(context)) {
                            ScheduleManager.stopTrackingService(context, clearManualOverride = true)
                        }
                    }
                }
            } finally {
                pendingResult.finish()
            }
        }.start()
    }
}
