package com.evs.drivertracker

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.location.Location
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import com.google.android.gms.location.FusedLocationProviderClient
import com.google.android.gms.location.LocationCallback
import com.google.android.gms.location.LocationRequest
import com.google.android.gms.location.LocationResult
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.Priority
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.Executors
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.roundToInt
import kotlin.math.sin
import kotlin.math.sqrt

class LocationTrackingService : Service() {

    companion object {
        const val ACTION_START = "com.evs.drivertracker.SERVICE_START"
        const val ACTION_STOP = "com.evs.drivertracker.SERVICE_STOP"
        const val ACTION_STATUS_BROADCAST = "com.evs.drivertracker.STATUS_UPDATE"
        const val EXTRA_RUNNING = "extra_running"
        const val EXTRA_LAT = "extra_lat"
        const val EXTRA_LNG = "extra_lng"
        const val EXTRA_ACC = "extra_acc"
        const val EXTRA_SPEED = "extra_speed"
        const val EXTRA_LAST_SYNC = "extra_last_sync"
        const val EXTRA_MANUAL_START = "extra_manual_start"
        private const val CHANNEL_ID = "evs_driver_gps_channel"
        private const val NOTIF_ID = 4041
    }

    private lateinit var fusedClient: FusedLocationProviderClient
    private val ioExecutor = Executors.newSingleThreadExecutor()
    private val handler = Handler(Looper.getMainLooper())
    private var wakeLock: PowerManager.WakeLock? = null

    private var hasTrueFix = false
    private var lastLat = 0.0
    private var lastLng = 0.0
    private var lastAcc = 999f
    private var lastTimeMs = 0L

    private val locationCallback = object : LocationCallback() {
        override fun onLocationResult(result: LocationResult) {
            val loc = result.lastLocation ?: return
            handleRawLocation(loc)
        }
    }

    private val scheduleLoop = object : Runnable {
        override fun run() {
            ioExecutor.execute {
                val sched = ApiClient.fetchAndSaveSchedule(applicationContext)
                ScheduleManager.scheduleDailyAlarms(applicationContext, sched)
                val eval = Prefs.evaluateScheduleIST(sched)
                if (eval.isWithinWindow) {
                    // Once inside a scheduled window, hand back control to the normal auto-stop schedule
                    Prefs.setManualOverride(applicationContext, false)
                } else if (sched.enabled && !Prefs.isManualOverride(applicationContext)) {
                    if (lastLat != 0.0 && lastLng != 0.0) {
                        ApiClient.postTelemetry(applicationContext, lastLat, lastLng, lastAcc, 0, 0, "stopped")
                    }
                    handler.post { stopSelfCleanly() }
                }
            }
            handler.postDelayed(this, 30_000L)
        }
    }

    override fun onCreate() {
        super.onCreate()
        fusedClient = LocationServices.getFusedLocationProviderClient(this)
        createNotificationChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            ioExecutor.execute {
                if (lastLat != 0.0 && lastLng != 0.0) {
                    ApiClient.postTelemetry(applicationContext, lastLat, lastLng, lastAcc, 0, 0, "stopped")
                }
            }
            stopSelfCleanly()
            return START_NOT_STICKY
        }

        if (!ScheduleManager.hasLocationPermission(this)) {
            Prefs.setTracking(this, false)
            stopSelf()
            return START_NOT_STICKY
        }

        if (intent?.getBooleanExtra(EXTRA_MANUAL_START, false) == true) {
            Prefs.setManualOverride(this, true)
        }
        Prefs.setTracking(this, true)
        val notif = buildNotification("स्कूल वैन लाइव GPS चालू है")
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(NOTIF_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION)
            } else {
                startForeground(NOTIF_ID, notif)
            }
        } catch (_: Exception) {
            Prefs.setTracking(this, false)
            broadcastStatus(false, lastLat, lastLng, lastAcc, 0, "GPS अनुमति बाकी है — Allow all the time चुनें")
            stopSelf()
            return START_NOT_STICKY
        }

        acquireWakeLock()
        startGpsUpdates()
        handler.removeCallbacks(scheduleLoop)
        handler.postDelayed(scheduleLoop, 5_000L)
        broadcastStatus(true, lastLat, lastLng, lastAcc, 0, "शुरू हो रहा है...")
        return START_STICKY
    }

    private fun acquireWakeLock() {
        try {
            if (wakeLock == null) {
                val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
                wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "EVSDriver::GpsWakeLock")
            }
            if (wakeLock?.isHeld == false) {
                wakeLock?.acquire(12 * 60 * 60 * 1000L)
            }
        } catch (_: Exception) {
        }
    }

    private fun startGpsUpdates() {
        try {
            val req = LocationRequest.Builder(Priority.PRIORITY_HIGH_ACCURACY, 5000L)
                .setMinUpdateIntervalMillis(3000L)
                .setMinUpdateDistanceMeters(0f)
                .build()
            fusedClient.removeLocationUpdates(locationCallback)
            fusedClient.requestLocationUpdates(req, locationCallback, Looper.getMainLooper())
            fusedClient.lastLocation.addOnSuccessListener { loc ->
                if (loc != null && lastTimeMs == 0L) {
                    handleRawLocation(loc)
                }
            }
        } catch (_: SecurityException) {
            stopSelfCleanly()
        }
    }

    private fun handleRawLocation(loc: Location) {
        val rawLat = loc.latitude
        val rawLng = loc.longitude
        if (!rawLat.isFinite() || !rawLng.isFinite() || (rawLat == 0.0 && rawLng == 0.0)) {
            return
        }
        val rawAcc = if (loc.hasAccuracy()) loc.accuracy else 12f
        val nowMs = System.currentTimeMillis()

        if (rawAcc <= 35f) {
            hasTrueFix = true
        }

        // 1. Reject very coarse cell-tower spikes once a true GPS fix exists
        if (hasTrueFix && rawAcc > 100f) {
            return
        }

        var outLat = rawLat
        var outLng = rawLng
        var outAcc = rawAcc
        var speedKmh = if (loc.hasSpeed()) (loc.speed * 3.6f).roundToInt() else 0

        if (lastTimeMs > 0L) {
            val distM = distanceMeters(lastLat, lastLng, rawLat, rawLng)
            val elapsedSec = max(0.5, (nowMs - lastTimeMs) / 1000.0)
            val impliedKmh = (distM / elapsedSec) * 3.6

            // 2. Reject impossible teleport jump
            if (elapsedSec <= 15.0 && distM > max(120.0, elapsedSec * 32.0) && rawAcc > 20f) {
                return
            }

            // 3. Stationary drift lock (<10m movement with weak accuracy or very low implied speed)
            if (distM < 10.0 && (rawAcc >= 15f || impliedKmh < 3.5)) {
                outLat = lastLat
                outLng = lastLng
                outAcc = minOf(lastAcc, rawAcc)
                speedKmh = 0
            } else if (distM in 10.0..120.0) {
                // 4. Smooth gentle road movement
                outLat = rawLat * 0.78 + lastLat * 0.22
                outLng = rawLng * 0.78 + lastLng * 0.22
                if (!loc.hasSpeed() && impliedKmh.isFinite() && impliedKmh <= 100.0) {
                    speedKmh = impliedKmh.roundToInt()
                }
            }
        }

        lastLat = outLat
        lastLng = outLng
        lastAcc = outAcc
        lastTimeMs = nowMs
        val headingDeg = if (loc.hasBearing()) loc.bearing.roundToInt() else 0

        ioExecutor.execute {
            val res = ApiClient.postTelemetry(
                applicationContext,
                outLat,
                outLng,
                outAcc,
                speedKmh,
                headingDeg,
                "running"
            )
            val syncLabel = if (res.ok) {
                "भेजा गया: ${SimpleDateFormat("hh:mm:ss a", Locale.getDefault()).format(Date())}"
            } else {
                res.detail.ifEmpty { "नेटवर्क प्रतीक्षा (पुनः प्रयास होगा)" }
            }
            broadcastStatus(true, outLat, outLng, outAcc, speedKmh, syncLabel)
        }
    }

    private fun distanceMeters(lat1: Double, lng1: Double, lat2: Double, lng2: Double): Double {
        val r = 6371000.0
        val dLat = Math.toRadians(lat2 - lat1)
        val dLng = Math.toRadians(lng2 - lng1)
        val a = sin(dLat / 2) * sin(dLat / 2) +
            cos(Math.toRadians(lat1)) * cos(Math.toRadians(lat2)) *
            sin(dLng / 2) * sin(dLng / 2)
        val c = 2 * atan2(sqrt(a), sqrt(1 - a))
        return r * c
    }

    private fun stopSelfCleanly() {
        Prefs.setTracking(this, false)
        handler.removeCallbacks(scheduleLoop)
        try {
            fusedClient.removeLocationUpdates(locationCallback)
        } catch (_: Exception) {
        }
        try {
            if (wakeLock?.isHeld == true) wakeLock?.release()
        } catch (_: Exception) {
        }
        broadcastStatus(false, lastLat, lastLng, lastAcc, 0, "शेड्यूल/स्टॉप के अनुसार बंद")
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    override fun onDestroy() {
        handler.removeCallbacks(scheduleLoop)
        try {
            fusedClient.removeLocationUpdates(locationCallback)
        } catch (_: Exception) {
        }
        try {
            if (wakeLock?.isHeld == true) wakeLock?.release()
        } catch (_: Exception) {
        }
        ioExecutor.shutdownNow()
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun broadcastStatus(
        running: Boolean,
        lat: Double,
        lng: Double,
        acc: Float,
        speed: Int,
        syncMsg: String
    ) {
        val i = Intent(ACTION_STATUS_BROADCAST).apply {
            setPackage(packageName)
            putExtra(EXTRA_RUNNING, running)
            putExtra(EXTRA_LAT, lat)
            putExtra(EXTRA_LNG, lng)
            putExtra(EXTRA_ACC, acc)
            putExtra(EXTRA_SPEED, speed)
            putExtra(EXTRA_LAST_SYNC, syncMsg)
        }
        sendBroadcast(i)
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = getSystemService(NotificationManager::class.java)
            val ch = NotificationChannel(
                CHANNEL_ID,
                "EVS Driver GPS Tracking",
                NotificationManager.IMPORTANCE_LOW
            )
            nm?.createNotificationChannel(ch)
        }
    }

    private fun buildNotification(text: String): Notification {
        val openIntent = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("EVS ड्राइवर GPS ट्रैकर")
            .setContentText(text)
            .setSmallIcon(R.drawable.ic_van_tracker)
            .setOngoing(true)
            .setContentIntent(openIntent)
            .build()
    }
}
