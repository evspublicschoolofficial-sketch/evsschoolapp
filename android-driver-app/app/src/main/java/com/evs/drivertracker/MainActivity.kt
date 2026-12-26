package com.evs.drivertracker

import android.Manifest
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings
import android.widget.Button
import android.widget.EditText
import android.widget.TextView
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import java.util.Locale
import java.util.concurrent.Executors

class MainActivity : AppCompatActivity() {

    private lateinit var tvStatusBadge: TextView
    private lateinit var tvScheduleSummary: TextView
    private lateinit var tvGpsInfo: TextView
    private lateinit var tvLastSync: TextView
    private lateinit var etServerUrl: EditText
    private lateinit var etBusId: EditText
    private lateinit var etDriverName: EditText
    private lateinit var etDriverPhone: EditText
    private lateinit var btnSaveConfig: Button
    private lateinit var btnToggleTracking: Button
    private lateinit var btnPermissions: Button
    private lateinit var btnBatteryOpt: Button

    private val ioExecutor = Executors.newSingleThreadExecutor()

    private val fgPermLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { _ ->
        requestBackgroundOrNotifPermissions()
        refreshUi()
    }

    private val bgPermLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { _ ->
        refreshUi()
    }

    private val statusReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            if (intent.action != LocationTrackingService.ACTION_STATUS_BROADCAST) return
            val running = intent.getBooleanExtra(LocationTrackingService.EXTRA_RUNNING, false)
            val lat = intent.getDoubleExtra(LocationTrackingService.EXTRA_LAT, 0.0)
            val lng = intent.getDoubleExtra(LocationTrackingService.EXTRA_LNG, 0.0)
            val acc = intent.getFloatExtra(LocationTrackingService.EXTRA_ACC, 0f)
            val spd = intent.getIntExtra(LocationTrackingService.EXTRA_SPEED, 0)
            val sync = intent.getStringExtra(LocationTrackingService.EXTRA_LAST_SYNC) ?: "-"
            runOnUiThread {
                updateTrackingStatusViews(running, lat, lng, acc, spd, sync)
            }
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        tvStatusBadge = findViewById(R.id.tvStatusBadge)
        tvScheduleSummary = findViewById(R.id.tvScheduleSummary)
        tvGpsInfo = findViewById(R.id.tvGpsInfo)
        tvLastSync = findViewById(R.id.tvLastSync)
        etServerUrl = findViewById(R.id.etServerUrl)
        etBusId = findViewById(R.id.etBusId)
        etDriverName = findViewById(R.id.etDriverName)
        etDriverPhone = findViewById(R.id.etDriverPhone)
        btnSaveConfig = findViewById(R.id.btnSaveConfig)
        btnToggleTracking = findViewById(R.id.btnToggleTracking)
        btnPermissions = findViewById(R.id.btnPermissions)
        btnBatteryOpt = findViewById(R.id.btnBatteryOpt)

        etServerUrl.setText(Prefs.getServerUrl(this))
        etBusId.setText(Prefs.getBusId(this))
        etDriverName.setText(Prefs.getDriverName(this))
        etDriverPhone.setText(Prefs.getDriverPhone(this))

        btnSaveConfig.setOnClickListener {
            Prefs.saveDriverConfig(
                this,
                etServerUrl.text.toString(),
                etBusId.text.toString(),
                etDriverName.text.toString(),
                etDriverPhone.text.toString()
            )
            syncScheduleAndApply(showToast = true)
        }

        btnToggleTracking.setOnClickListener {
            val running = Prefs.isTracking(this)
            val sched = Prefs.getSchedule(this)
            val eval = Prefs.evaluateScheduleIST(sched)

            if (running) {
                if (sched.enabled && eval.isWithinWindow && sched.lockDriverStop) {
                    Toast.makeText(
                        this,
                        "स्कूल समय (${Prefs.format12Hr(sched.startTime)} – ${Prefs.format12Hr(sched.stopTime)}) में Stop लॉक है! छुट्टी पर अपने-आप बंद होगा।",
                        Toast.LENGTH_LONG
                    ).show()
                    return@setOnClickListener
                }
                ScheduleManager.stopTrackingService(this, clearManualOverride = true)
                refreshUi()
            } else {
                if (!ScheduleManager.hasLocationPermission(this)) {
                    requestLocationPermissions()
                    return@setOnClickListener
                }
                val started = ScheduleManager.startTrackingService(this, manual = true)
                if (!started) {
                    Toast.makeText(
                        this,
                        "GPS सेवा शुरू नहीं हो सकी — Location अनुमति जांचें",
                        Toast.LENGTH_LONG
                    ).show()
                }
                refreshUi()
            }
        }

        btnPermissions.setOnClickListener {
            requestLocationPermissions()
        }

        btnBatteryOpt.setOnClickListener {
            requestIgnoreBatteryOptimizations()
        }

        if (!ScheduleManager.hasLocationPermission(this)) {
            requestLocationPermissions()
        }
        syncScheduleAndApply(showToast = false)
    }

    override fun onStart() {
        super.onStart()
        val filter = IntentFilter(LocationTrackingService.ACTION_STATUS_BROADCAST)
        ContextCompat.registerReceiver(this, statusReceiver, filter, ContextCompat.RECEIVER_NOT_EXPORTED)
        refreshUi()
    }

    override fun onStop() {
        try {
            unregisterReceiver(statusReceiver)
        } catch (_: Exception) {
        }
        super.onStop()
    }

    private fun syncScheduleAndApply(showToast: Boolean) {
        ioExecutor.execute {
            val sched = ApiClient.fetchAndSaveSchedule(applicationContext)
            ScheduleManager.applyScheduleNow(applicationContext)
            runOnUiThread {
                refreshUi()
                if (showToast) {
                    Toast.makeText(
                        this,
                        "✅ सेव व सिंक हो गया (${Prefs.format12Hr(sched.startTime)} – ${Prefs.format12Hr(sched.stopTime)})",
                        Toast.LENGTH_SHORT
                    ).show()
                }
            }
        }
    }

    private fun refreshUi() {
        val sched = Prefs.getSchedule(this)
        val eval = Prefs.evaluateScheduleIST(sched)
        val running = Prefs.isTracking(this)
        val windowLabel = "${Prefs.format12Hr(sched.startTime)} – ${Prefs.format12Hr(sched.stopTime)}"
        tvScheduleSummary.text = if (!sched.enabled) {
            "⏰ ऑटो-शेड्यूल: बंद (केवल मैन्युअल)"
        } else if (eval.isSunday && sched.skipSunday) {
            "⏰ आज रविवार है — ऑटो-शेड्यूल बंद ($windowLabel)"
        } else if (eval.isWithinWindow) {
            "⏰ स्कूल समय सक्रिय: $windowLabel (${sched.seasonLabel})"
        } else {
            "⏰ अगला स्कूल समय: $windowLabel (${sched.seasonLabel})"
        }

        updateTrackingStatusViews(running, 0.0, 0.0, 0f, 0, null)
    }

    private fun updateTrackingStatusViews(
        running: Boolean,
        lat: Double,
        lng: Double,
        acc: Float,
        spd: Int,
        syncMsg: String?
    ) {
        val sched = Prefs.getSchedule(this)
        val eval = Prefs.evaluateScheduleIST(sched)

        if (running) {
            tvStatusBadge.text = "🟢 लाइव GPS चालू (स्कूल सर्वर से जुड़ा है)"
            tvStatusBadge.setBackgroundColor(Color.parseColor("#065F46"))
            if (sched.enabled && eval.isWithinWindow && sched.lockDriverStop) {
                btnToggleTracking.text = "🔒 स्कूल समय में लॉक (स्वतः बंद होगा)"
                btnToggleTracking.setBackgroundColor(Color.parseColor("#475569"))
            } else {
                btnToggleTracking.text = "⏹ ट्रैकिंग बंद करें"
                btnToggleTracking.setBackgroundColor(Color.parseColor("#DC2626"))
            }
        } else {
            tvStatusBadge.text = "⚪ अभी बंद है (शेड्यूल के समय अपने-आप चलेगा)"
            tvStatusBadge.setBackgroundColor(Color.parseColor("#334155"))
            btnToggleTracking.text = "▶ अभी GPS शुरू करें"
            btnToggleTracking.setBackgroundColor(Color.parseColor("#059669"))
        }

        if (lat != 0.0 && lng != 0.0) {
            tvGpsInfo.text = String.format(
                Locale.US,
                "📍 %.5f, %.5f • सटीकता ±%.0fm • गति %d km/h",
                lat, lng, acc, spd
            )
        }
        if (syncMsg != null) {
            tvLastSync.text = syncMsg
        }
    }

    private fun requestLocationPermissions() {
        val perms = mutableListOf(
            Manifest.permission.ACCESS_FINE_LOCATION,
            Manifest.permission.ACCESS_COARSE_LOCATION
        )
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            perms.add(Manifest.permission.POST_NOTIFICATIONS)
        }
        fgPermLauncher.launch(perms.toTypedArray())
    }

    private fun requestBackgroundOrNotifPermissions() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val hasBg = ContextCompat.checkSelfPermission(
                this,
                Manifest.permission.ACCESS_BACKGROUND_LOCATION
            ) == PackageManager.PERMISSION_GRANTED
            if (!hasBg) {
                Toast.makeText(
                    this,
                    "कृपया 'Allow all the time' चुनें ताकि स्क्रीन बंद होने पर भी GPS चले",
                    Toast.LENGTH_LONG
                ).show()
                bgPermLauncher.launch(Manifest.permission.ACCESS_BACKGROUND_LOCATION)
            }
        }
    }

    private fun requestIgnoreBatteryOptimizations() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            val pm = getSystemService(PowerManager::class.java)
            if (pm != null && !pm.isIgnoringBatteryOptimizations(packageName)) {
                try {
                    val intent = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).apply {
                        data = Uri.parse("package:$packageName")
                    }
                    startActivity(intent)
                } catch (_: Exception) {
                }
            } else {
                Toast.makeText(this, "✅ Battery Optimization पहले से बंद है!", Toast.LENGTH_SHORT).show()
            }
        }
    }

    override fun onDestroy() {
        ioExecutor.shutdownNow()
        super.onDestroy()
    }
}
