package com.evs.drivertracker

import android.Manifest
import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.content.ContextCompat
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import java.util.Calendar
import java.util.TimeZone
import java.util.concurrent.TimeUnit

object ScheduleManager {
    const val ACTION_START_BY_SCHEDULE = "com.evs.drivertracker.ACTION_START_BY_SCHEDULE"
    const val ACTION_STOP_BY_SCHEDULE = "com.evs.drivertracker.ACTION_STOP_BY_SCHEDULE"
    private const val WORK_NAME = "evs_driver_schedule_watchdog"

    fun hasLocationPermission(ctx: Context): Boolean {
        val fine = ContextCompat.checkSelfPermission(ctx, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
        val coarse = ContextCompat.checkSelfPermission(ctx, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED
        return fine || coarse
    }

    fun startTrackingService(ctx: Context, manual: Boolean = false): Boolean {
        if (!hasLocationPermission(ctx)) return false
        if (manual) {
            Prefs.setManualOverride(ctx, true)
        }
        val intent = Intent(ctx, LocationTrackingService::class.java).apply {
            action = LocationTrackingService.ACTION_START
            putExtra(LocationTrackingService.EXTRA_MANUAL_START, manual)
        }
        return try {
            ContextCompat.startForegroundService(ctx, intent)
            true
        } catch (_: Exception) {
            false
        }
    }

    fun stopTrackingService(ctx: Context, clearManualOverride: Boolean = true) {
        if (clearManualOverride) {
            Prefs.setManualOverride(ctx, false)
        }
        val intent = Intent(ctx, LocationTrackingService::class.java).apply {
            action = LocationTrackingService.ACTION_STOP
        }
        try {
            ctx.startService(intent)
        } catch (_: Exception) {
            Prefs.setTracking(ctx, false)
        }
    }

    fun applyScheduleNow(ctx: Context) {
        val sched = Prefs.getSchedule(ctx)
        scheduleDailyAlarms(ctx, sched)
        scheduleWatchdogWorker(ctx)

        if (!sched.enabled) return
        val eval = Prefs.evaluateScheduleIST(sched)
        if (eval.isWithinWindow) {
            Prefs.setManualOverride(ctx, false)
            if (!Prefs.isTracking(ctx)) {
                startTrackingService(ctx, manual = false)
            }
        } else {
            if (Prefs.isTracking(ctx) && !Prefs.isManualOverride(ctx)) {
                stopTrackingService(ctx, clearManualOverride = true)
            }
        }
    }

    fun scheduleDailyAlarms(ctx: Context, sched: ScheduleConfig) {
        val am = ctx.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
        val startIntent = Intent(ctx, ScheduleAlarmReceiver::class.java).apply {
            action = ACTION_START_BY_SCHEDULE
        }
        val stopIntent = Intent(ctx, ScheduleAlarmReceiver::class.java).apply {
            action = ACTION_STOP_BY_SCHEDULE
        }
        val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        val startPi = PendingIntent.getBroadcast(ctx, 1001, startIntent, flags)
        val stopPi = PendingIntent.getBroadcast(ctx, 1002, stopIntent, flags)

        if (!sched.enabled) {
            am.cancel(startPi)
            am.cancel(stopPi)
            return
        }

        val eval = Prefs.evaluateScheduleIST(sched)
        val startTrigger = nextIstTriggerMillis(eval.startHour, eval.startMinute)
        val stopTrigger = nextIstTriggerMillis(eval.stopHour, eval.stopMinute)

        setBestAlarm(am, startTrigger, startPi)
        setBestAlarm(am, stopTrigger, stopPi)
    }

    private fun nextIstTriggerMillis(hour: Int, minute: Int): Long {
        val tz = TimeZone.getTimeZone("Asia/Kolkata")
        val now = Calendar.getInstance(tz)
        val target = Calendar.getInstance(tz).apply {
            set(Calendar.HOUR_OF_DAY, hour)
            set(Calendar.MINUTE, minute)
            set(Calendar.SECOND, 0)
            set(Calendar.MILLISECOND, 0)
            if (timeInMillis <= now.timeInMillis) {
                add(Calendar.DAY_OF_YEAR, 1)
            }
        }
        return target.timeInMillis
    }

    private fun setBestAlarm(am: AlarmManager, triggerAtMillis: Long, pi: PendingIntent) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && !am.canScheduleExactAlarms()) {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMillis, pi)
            } else {
                am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMillis, pi)
            }
        } catch (_: SecurityException) {
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMillis, pi)
        }
    }

    fun scheduleWatchdogWorker(ctx: Context) {
        val req = PeriodicWorkRequestBuilder<ScheduleWatchdogWorker>(15, TimeUnit.MINUTES).build()
        WorkManager.getInstance(ctx).enqueueUniquePeriodicWork(
            WORK_NAME,
            ExistingPeriodicWorkPolicy.KEEP,
            req
        )
    }
}
