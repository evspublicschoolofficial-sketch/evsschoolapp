package com.evs.drivertracker

import android.content.Context
import java.util.Calendar
import java.util.TimeZone

data class ScheduleConfig(
    val enabled: Boolean = true,
    val startTime: String = "06:30",
    val stopTime: String = "15:30",
    val skipSunday: Boolean = true,
    val offlineAlertMinutes: Int = 2,
    val lockDriverStop: Boolean = false,
    val seasonLabel: String = "सामान्य समय"
)

data class ScheduleEvalResult(
    val isWithinWindow: Boolean,
    val isSunday: Boolean,
    val startHour: Int,
    val startMinute: Int,
    val stopHour: Int,
    val stopMinute: Int
)

object Prefs {
    private const val PREF_NAME = "evs_driver_tracker_prefs"
    const val DEFAULT_SERVER_URL = "https://evsschoolapp.vercel.app"

    private const val KEY_SERVER_URL = "server_url"
    private const val KEY_BUS_ID = "bus_id"
    private const val KEY_DRIVER_NAME = "driver_name"
    private const val KEY_DRIVER_PHONE = "driver_phone"
    private const val KEY_IS_TRACKING = "is_tracking"
    private const val KEY_MANUAL_OVERRIDE = "manual_override_active"

    private const val KEY_SCHED_ENABLED = "sched_enabled"
    private const val KEY_SCHED_START = "sched_start"
    private const val KEY_SCHED_STOP = "sched_stop"
    private const val KEY_SCHED_SUNDAY = "sched_skip_sunday"
    private const val KEY_SCHED_OFFLINE_MIN = "sched_offline_min"
    private const val KEY_SCHED_LOCK_STOP = "sched_lock_stop"
    private const val KEY_SCHED_SEASON = "sched_season"

    private fun sp(ctx: Context) = ctx.getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE)

    private fun isDeadPreviewUrl(url: String): Boolean {
        val lower = url.lowercase()
        return lower.isEmpty() || lower.contains("ais-pre-") || lower.contains("ais-dev-")
    }

    fun getServerUrl(ctx: Context): String {
        val raw = (sp(ctx).getString(KEY_SERVER_URL, DEFAULT_SERVER_URL) ?: DEFAULT_SERVER_URL)
            .trim()
            .trimEnd('/')
        if (isDeadPreviewUrl(raw)) {
            sp(ctx).edit().putString(KEY_SERVER_URL, DEFAULT_SERVER_URL).apply()
            return DEFAULT_SERVER_URL
        }
        return raw
    }

    fun getBusId(ctx: Context): String =
        (sp(ctx).getString(KEY_BUS_ID, "121212") ?: "121212").trim().ifEmpty { "121212" }

    fun getDriverName(ctx: Context): String =
        (sp(ctx).getString(KEY_DRIVER_NAME, "Amjad") ?: "Amjad").trim().ifEmpty { "Driver" }

    fun getDriverPhone(ctx: Context): String =
        (sp(ctx).getString(KEY_DRIVER_PHONE, "9761081818") ?: "").trim()

    fun saveDriverConfig(ctx: Context, serverUrl: String, busId: String, name: String, phone: String) {
        val cleanedUrl = serverUrl.trim().trimEnd('/')
        val finalUrl = if (isDeadPreviewUrl(cleanedUrl)) DEFAULT_SERVER_URL else cleanedUrl
        sp(ctx).edit()
            .putString(KEY_SERVER_URL, finalUrl)
            .putString(KEY_BUS_ID, busId.trim().ifEmpty { "121212" })
            .putString(KEY_DRIVER_NAME, name.trim().ifEmpty { "Driver" })
            .putString(KEY_DRIVER_PHONE, phone.trim())
            .apply()
    }

    fun isTracking(ctx: Context): Boolean = sp(ctx).getBoolean(KEY_IS_TRACKING, false)

    fun setTracking(ctx: Context, running: Boolean) {
        sp(ctx).edit().putBoolean(KEY_IS_TRACKING, running).apply()
    }

    fun isManualOverride(ctx: Context): Boolean = sp(ctx).getBoolean(KEY_MANUAL_OVERRIDE, false)

    fun setManualOverride(ctx: Context, active: Boolean) {
        sp(ctx).edit().putBoolean(KEY_MANUAL_OVERRIDE, active).apply()
    }

    fun saveSchedule(ctx: Context, s: ScheduleConfig) {
        sp(ctx).edit()
            .putBoolean(KEY_SCHED_ENABLED, s.enabled)
            .putString(KEY_SCHED_START, s.startTime)
            .putString(KEY_SCHED_STOP, s.stopTime)
            .putBoolean(KEY_SCHED_SUNDAY, s.skipSunday)
            .putInt(KEY_SCHED_OFFLINE_MIN, s.offlineAlertMinutes)
            .putBoolean(KEY_SCHED_LOCK_STOP, s.lockDriverStop)
            .putString(KEY_SCHED_SEASON, s.seasonLabel)
            .apply()
    }

    fun getSchedule(ctx: Context): ScheduleConfig {
        val prefs = sp(ctx)
        return ScheduleConfig(
            enabled = prefs.getBoolean(KEY_SCHED_ENABLED, true),
            startTime = prefs.getString(KEY_SCHED_START, "06:30") ?: "06:30",
            stopTime = prefs.getString(KEY_SCHED_STOP, "15:30") ?: "15:30",
            skipSunday = prefs.getBoolean(KEY_SCHED_SUNDAY, true),
            offlineAlertMinutes = prefs.getInt(KEY_SCHED_OFFLINE_MIN, 2),
            lockDriverStop = prefs.getBoolean(KEY_SCHED_LOCK_STOP, false),
            seasonLabel = prefs.getString(KEY_SCHED_SEASON, "सामान्य समय") ?: "सामान्य समय"
        )
    }

    private fun parseHHMM(raw: String, fallbackH: Int, fallbackM: Int): Pair<Int, Int> {
        val parts = raw.trim().split(":")
        if (parts.size == 2) {
            val h = parts[0].toIntOrNull()
            val m = parts[1].toIntOrNull()
            if (h != null && m != null && h in 0..23 && m in 0..59) {
                return Pair(h, m)
            }
        }
        return Pair(fallbackH, fallbackM)
    }

    fun evaluateScheduleIST(s: ScheduleConfig): ScheduleEvalResult {
        val cal = Calendar.getInstance(TimeZone.getTimeZone("Asia/Kolkata"))
        val isSunday = cal.get(Calendar.DAY_OF_WEEK) == Calendar.SUNDAY
        val nowMin = cal.get(Calendar.HOUR_OF_DAY) * 60 + cal.get(Calendar.MINUTE)
        val (sh, sm) = parseHHMM(s.startTime, 6, 30)
        val (eh, em) = parseHHMM(s.stopTime, 15, 30)
        val startMin = sh * 60 + sm
        val stopMin = eh * 60 + em

        val within = if (!s.enabled || (s.skipSunday && isSunday)) {
            false
        } else if (startMin <= stopMin) {
            nowMin in startMin..stopMin
        } else {
            nowMin >= startMin || nowMin <= stopMin
        }

        return ScheduleEvalResult(within, isSunday, sh, sm, eh, em)
    }

    fun format12Hr(hhmm: String): String {
        val (h24, m) = parseHHMM(hhmm, 6, 30)
        val ampm = if (h24 >= 12) "PM" else "AM"
        val h12 = if (h24 % 12 == 0) 12 else h24 % 12
        return String.format("%02d:%02d %s", h12, m, ampm)
    }
}
