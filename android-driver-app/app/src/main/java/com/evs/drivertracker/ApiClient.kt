package com.evs.drivertracker

import android.content.Context
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

data class TelemetrySyncResult(
    val ok: Boolean,
    val statusCode: Int = 0,
    val detail: String = ""
)

object ApiClient {

    fun fetchAndSaveSchedule(ctx: Context): ScheduleConfig {
        val baseUrl = Prefs.getServerUrl(ctx)
        var conn: HttpURLConnection? = null
        return try {
            val url = URL("$baseUrl/api/bus-tracking/schedule?_t=${System.currentTimeMillis()}")
            conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                instanceFollowRedirects = true
                connectTimeout = 8000
                readTimeout = 8000
            }
            if (conn.responseCode in 200..299) {
                val body = BufferedReader(InputStreamReader(conn.inputStream)).use { it.readText() }
                val root = JSONObject(body)
                val sched = root.optJSONObject("schedule")
                if (sched != null) {
                    val cfg = ScheduleConfig(
                        enabled = sched.optBoolean("enabled", true),
                        startTime = sched.optString("startTime", "06:30"),
                        stopTime = sched.optString("stopTime", "15:30"),
                        skipSunday = sched.optBoolean("skipSunday", true),
                        offlineAlertMinutes = sched.optInt("offlineAlertMinutes", 2),
                        lockDriverStop = sched.optBoolean("lockDriverStop", false),
                        seasonLabel = sched.optString("seasonLabel", "सामान्य समय")
                    )
                    Prefs.saveSchedule(ctx, cfg)
                    return cfg
                }
            }
            Prefs.getSchedule(ctx)
        } catch (_: Exception) {
            Prefs.getSchedule(ctx)
        } finally {
            conn?.disconnect()
        }
    }

    fun postTelemetry(
        ctx: Context,
        lat: Double,
        lng: Double,
        accuracy: Float,
        speedKmh: Int,
        headingDeg: Int,
        status: String
    ): TelemetrySyncResult {
        if (!lat.isFinite() || !lng.isFinite() || (lat == 0.0 && lng == 0.0)) {
            return TelemetrySyncResult(false, 0, "GPS सिग्नल प्रतीक्षा (0,0)")
        }
        val baseUrl = Prefs.getServerUrl(ctx)
        var conn: HttpURLConnection? = null
        return try {
            val fmt = SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.US).apply {
                timeZone = TimeZone.getTimeZone("Asia/Kolkata")
            }
            val nowIst = fmt.format(Date())
            val payload = JSONObject().apply {
                put("busId", Prefs.getBusId(ctx))
                put("driverName", Prefs.getDriverName(ctx))
                put("driverPhone", Prefs.getDriverPhone(ctx))
                put("latitude", lat)
                put("longitude", lng)
                put("accuracy", accuracy.toInt())
                put("speed", speedKmh)
                put("heading", headingDeg)
                put("status", status)
                put("currentLocationStr", String.format(Locale.US, "%.6f, %.6f", lat, lng))
                put("lastUpdated", nowIst)
                put("lastTelemetryEpochMs", System.currentTimeMillis())
            }
            val url = URL("$baseUrl/api/bus-tracking")
            conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                doOutput = true
                instanceFollowRedirects = true
                connectTimeout = 10000
                readTimeout = 10000
                setRequestProperty("Content-Type", "application/json; charset=UTF-8")
                setRequestProperty("X-Requested-With", "EVSDriverApp")
            }
            OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use {
                it.write(payload.toString())
                it.flush()
            }
            val code = conn.responseCode
            if (code in 200..299) {
                TelemetrySyncResult(true, code, "OK")
            } else {
                TelemetrySyncResult(false, code, "सर्वर एरर (HTTP $code) — URL जांचें")
            }
        } catch (e: Exception) {
            val msg = e.localizedMessage?.take(48) ?: "कनेक्शन त्रुटि"
            TelemetrySyncResult(false, 0, "भेज नहीं पाया: $msg")
        } finally {
            conn?.disconnect()
        }
    }
}
