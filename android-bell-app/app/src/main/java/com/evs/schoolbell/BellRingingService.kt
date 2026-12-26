package com.evs.schoolbell

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.NotificationCompat

class BellRingingService : Service() {

    companion object {
        const val CHANNEL_ID = "evs_school_bell_alarm_ch"
        const val NOTIF_ID = 4091
        const val ACTION_STOP = "com.evs.schoolbell.ACTION_STOP_BELL"
    }

    private var wakeLock: PowerManager.WakeLock? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            BellAudioEngine.stop()
            releaseWakeLock()
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
            return START_NOT_STICKY
        }

        val kind = intent?.getStringExtra("kind") ?: "start"
        val title = intent?.getStringExtra("title") ?: "स्कूल बेल बज रही है"
        val subtitle = intent?.getStringExtra("subtitle") ?: "पीरियड बदल गया है"
        val announcementText = intent?.getStringExtra("announcementText") ?: ""
        val strikes = intent?.getIntExtra("strikes", 2) ?: 2
        val tone = intent?.getStringExtra("tone") ?: "brass_bell"
        val volume = intent?.getFloatExtra("volume", 1.0f) ?: 1.0f
        val vibrate = intent?.getBooleanExtra("vibrate", true) ?: true
        val voiceEnabled = intent?.getBooleanExtra("voiceEnabled", true) ?: true
        val voiceLang = intent?.getStringExtra("voiceLang") ?: "hi"
        val timeLabel = intent?.getStringExtra("timeLabel") ?: ""

        ensureChannel()
        acquireWakeLock()

        val notification = buildAlarmNotification(title, subtitle, timeLabel, kind, strikes)
        startForeground(NOTIF_ID, notification)

        // Launch full-screen lock-screen alert UI too
        try {
            val alertIntent = Intent(this, BellAlertActivity::class.java).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
                putExtra("title", title)
                putExtra("subtitle", subtitle)
                putExtra("detail", if (timeLabel.isNotBlank()) "$timeLabel · $strikes टन" else "$strikes टन")
            }
            startActivity(alertIntent)
        } catch (_: Exception) {
        }

        BellAudioEngine.playAlert(
            context = this,
            kind = kind,
            tone = tone,
            strikes = strikes,
            volume = volume,
            vibrate = vibrate,
            voiceEnabled = voiceEnabled,
            voiceLang = voiceLang,
            announcementText = announcementText,
            onFinished = {
                releaseWakeLock()
                stopForeground(STOP_FOREGROUND_REMOVE)
                stopSelf()
            }
        )

        return START_NOT_STICKY
    }

    override fun onDestroy() {
        BellAudioEngine.stop()
        releaseWakeLock()
        super.onDestroy()
    }

    private fun acquireWakeLock() {
        try {
            val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
            if (wakeLock?.isHeld != true) {
                wakeLock = pm.newWakeLock(
                    PowerManager.PARTIAL_WAKE_LOCK,
                    "EVSSchoolBell::AlarmWakeLock"
                ).apply {
                    acquire(45_000L)
                }
            }
        } catch (_: Exception) {
        }
    }

    private fun releaseWakeLock() {
        try {
            if (wakeLock?.isHeld == true) {
                wakeLock?.release()
            }
        } catch (_: Exception) {
        }
        wakeLock = null
    }

    private fun ensureChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = getSystemService(NotificationManager::class.java)
            if (nm.getNotificationChannel(CHANNEL_ID) == null) {
                val ch = NotificationChannel(
                    CHANNEL_ID,
                    "School Period Bell Alarms",
                    NotificationManager.IMPORTANCE_HIGH
                ).apply {
                    description = "Loud exact alarms for school periods, prayer, lunch and dismissal."
                    lockscreenVisibility = Notification.VISIBILITY_PUBLIC
                    setSound(null, null) // Audio played loudly by BellAudioEngine on USAGE_ALARM
                    enableVibration(false)
                }
                nm.createNotificationChannel(ch)
            }
        }
    }

    private fun buildAlarmNotification(
        title: String,
        subtitle: String,
        timeLabel: String,
        kind: String,
        strikes: Int
    ): Notification {
        val stopIntent = Intent(this, BellRingingService::class.java).apply { action = ACTION_STOP }
        val stopPi = PendingIntent.getService(
            this,
            9001,
            stopIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val fullIntent = Intent(this, BellAlertActivity::class.java).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            putExtra("title", title)
            putExtra("subtitle", subtitle)
            putExtra("detail", if (timeLabel.isNotBlank()) "$timeLabel · $strikes टन" else "$strikes टन")
        }
        val fullPi = PendingIntent.getActivity(
            this,
            9002,
            fullIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val bodyText = if (timeLabel.isNotBlank()) "$subtitle ($timeLabel)" else subtitle
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_bell_launcher)
            .setContentTitle(title)
            .setContentText(bodyText)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOngoing(true)
            .setAutoCancel(false)
            .setFullScreenIntent(fullPi, true)
            .setContentIntent(fullPi)
            .addAction(0, "बंद करें (Stop)", stopPi)
            .build()
    }
}
