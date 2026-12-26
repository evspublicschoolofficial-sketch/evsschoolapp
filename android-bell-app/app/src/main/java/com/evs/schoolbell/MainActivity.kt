package com.evs.schoolbell

import android.Manifest
import android.annotation.SuppressLint
import android.app.AlarmManager
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings
import android.view.View
import android.widget.AdapterView
import android.widget.ArrayAdapter
import android.widget.Button
import android.widget.EditText
import android.widget.Spinner
import android.widget.TextView
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import com.google.android.material.switchmaterial.SwitchMaterial
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

class MainActivity : AppCompatActivity() {

    private lateinit var tvStatus: TextView
    private lateinit var tvNextBell: TextView
    private lateinit var tvScheduleList: TextView
    private lateinit var etServerUrl: EditText
    private lateinit var spPeriodSet: Spinner
    private lateinit var switchLocalEnabled: SwitchMaterial
    private var currentPeriodSets: List<PeriodSetOption> = emptyList()
    private var suppressSpinnerCallback = false

    private val notifPermLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        tvStatus = findViewById(R.id.tvStatus)
        tvNextBell = findViewById(R.id.tvNextBell)
        tvScheduleList = findViewById(R.id.tvScheduleList)
        etServerUrl = findViewById(R.id.etServerUrl)
        spPeriodSet = findViewById(R.id.spPeriodSet)
        switchLocalEnabled = findViewById(R.id.switchLocalEnabled)

        spPeriodSet.onItemSelectedListener = object : AdapterView.OnItemSelectedListener {
            override fun onItemSelected(parent: AdapterView<*>?, view: View?, position: Int, id: Long) {
                if (suppressSpinnerCallback) return
                val chosen = currentPeriodSets.getOrNull(position) ?: return
                if (chosen.id != BellScheduler.getSelectedPeriodSetId(this@MainActivity)) {
                    BellScheduler.saveSelectedPeriodSetId(this@MainActivity, chosen.id)
                    val result = BellScheduler.rescheduleFromCache(this@MainActivity)
                    renderSyncResult(result)
                    Toast.makeText(this@MainActivity, "शिफ्ट बदली गई: ${chosen.name}", Toast.LENGTH_SHORT).show()
                }
            }

            override fun onNothingSelected(parent: AdapterView<*>?) {}
        }

        etServerUrl.setText(BellScheduler.getServerUrl(this))
        switchLocalEnabled.isChecked = BellScheduler.isLocalEnabled(this)

        requestNotificationPermissionIfNeeded()
        schedulePeriodicSyncWorker()

        switchLocalEnabled.setOnCheckedChangeListener { _, isChecked ->
            BellScheduler.setLocalEnabled(this, isChecked)
            val result = BellScheduler.rescheduleFromCache(this)
            renderSyncResult(result)
            Toast.makeText(
                this,
                if (isChecked) "ऑटो बेल चालू हो गई!" else "इस फ़ोन पर ऑटो बेल बंद हो गई।",
                Toast.LENGTH_SHORT
            ).show()
        }

        findViewById<Button>(R.id.btnSyncNow).setOnClickListener {
            val url = etServerUrl.text.toString().trim()
            if (url.isNotBlank()) {
                BellScheduler.saveServerUrl(this, url)
            }
            tvStatus.text = "⏳ सर्वर से टाइमटेबल व बेल सिंक हो रहे हैं..."
            thread {
                val res = BellScheduler.syncFromServerAndSchedule(this)
                runOnUiThread {
                    renderSyncResult(res)
                    Toast.makeText(this, res.message, Toast.LENGTH_SHORT).show()
                }
            }
        }

        findViewById<Button>(R.id.btnBatteryOptimize).setOnClickListener {
            openBatteryOptimizationSettings()
        }

        findViewById<Button>(R.id.btnExactAlarm).setOnClickListener {
            openExactAlarmSettings()
        }

        findViewById<Button>(R.id.btnTestP1).setOnClickListener {
            runTestBell("start", 1, "अब पहला पीरियड शुरू हो गया है।")
        }
        findViewById<Button>(R.id.btnTestP3).setOnClickListener {
            runTestBell("start", 3, "अब तीसरा पीरियड शुरू हो गया है।")
        }
        findViewById<Button>(R.id.btnTestPrayer).setOnClickListener {
            runTestBell("prayer_start", 11, "ध्यान दें! प्रार्थना सभा का समय हो गया है। कृपया सभी मैदान में पहुँचें।")
        }
        findViewById<Button>(R.id.btnTestDismissal).setOnClickListener {
            runTestBell("dismissal", 15, "ध्यान दें! आज की पूरी छुट्टी हो गई है। सभी छात्र सुरक्षित घर जाएँ।")
        }
        findViewById<Button>(R.id.btnStopBell).setOnClickListener {
            BellAudioEngine.stop()
            val stopIntent = Intent(this, BellRingingService::class.java).apply {
                action = BellRingingService.ACTION_STOP
            }
            startService(stopIntent)
        }

        // Load cached schedule immediately and refresh silently in background
        renderSyncResult(BellScheduler.rescheduleFromCache(this))
        thread {
            val res = BellScheduler.syncFromServerAndSchedule(this)
            runOnUiThread {
                renderSyncResult(res)
            }
        }
    }

    private fun renderSyncResult(res: SyncResult) {
        val lastSync = BellScheduler.getLastSyncLabel(this)
        tvStatus.text = "${if (res.ok) "✅" else "⚠️"} ${res.message} (सिंक: $lastSync)"

        if (res.periodSets.isNotEmpty()) {
            currentPeriodSets = res.periodSets
            val labels = res.periodSets.map { it.name }
            val selectedIdx = res.periodSets.indexOfFirst { it.id == res.selectedPeriodSetId }.coerceAtLeast(0)
            suppressSpinnerCallback = true
            val adapter = ArrayAdapter(this, android.R.layout.simple_spinner_item, labels).apply {
                setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item)
            }
            spPeriodSet.adapter = adapter
            spPeriodSet.setSelection(selectedIdx, false)
            suppressSpinnerCallback = false
        }

        val next = res.nextEvent
        tvNextBell.text = if (next != null) {
            "अगली घंटी: ${next.title} — ${next.timeLabel}"
        } else {
            "अगली घंटी: अभी कोई आगामी घंटी सेट नहीं है"
        }

        if (res.todayEvents.isEmpty()) {
            tvScheduleList.text = "आज कोई घंटी शेड्यूल नहीं है (रविवार/अवकाश या अभी सिंक बाकी है)।"
        } else {
            val sb = StringBuilder()
            for (ev in res.todayEvents) {
                val icon = when (ev.kind) {
                    "prayer_start", "prayer_end" -> "🙏"
                    "break", "break_end" -> "☕"
                    "dismissal" -> "🏫"
                    "warning" -> "⏳"
                    else -> "🔔"
                }
                sb.append("$icon ${ev.timeLabel} — ${ev.title}\n")
            }
            tvScheduleList.text = sb.toString().trim()
        }
    }

    private fun runTestBell(kind: String, strikes: Int, speech: String) {
        BellAudioEngine.playAlert(
            context = this,
            kind = kind,
            tone = "brass_bell",
            strikes = strikes,
            volume = 1.0f,
            vibrate = true,
            voiceEnabled = true,
            voiceLang = "hi",
            announcementText = speech
        )
    }

    private fun schedulePeriodicSyncWorker() {
        val req = PeriodicWorkRequestBuilder<BellSyncWorker>(6, TimeUnit.HOURS).build()
        WorkManager.getInstance(this).enqueueUniquePeriodicWork(
            "evs_school_bell_periodic_sync",
            ExistingPeriodicWorkPolicy.KEEP,
            req
        )
    }

    private fun requestNotificationPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED
            ) {
                notifPermLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
            }
        }
    }

    @SuppressLint("BatteryLife")
    private fun openBatteryOptimizationSettings() {
        try {
            val pm = getSystemService(PowerManager::class.java)
            if (pm != null && !pm.isIgnoringBatteryOptimizations(packageName)) {
                val intent = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).apply {
                    data = Uri.parse("package:$packageName")
                }
                startActivity(intent)
            } else {
                startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
            }
        } catch (_: Exception) {
            Toast.makeText(this, "फ़ोन Settings → Apps → EVS School Bell → Battery → Unrestricted चुनें", Toast.LENGTH_LONG).show()
        }
    }

    private fun openExactAlarmSettings() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            try {
                val am = getSystemService(AlarmManager::class.java)
                if (am != null && am.canScheduleExactAlarms()) {
                    Toast.makeText(this, "✅ सटीक अलार्म अनुमति पहले से चालू है!", Toast.LENGTH_SHORT).show()
                    return
                }
                val intent = Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM).apply {
                    data = Uri.parse("package:$packageName")
                }
                startActivity(intent)
            } catch (_: Exception) {
                Toast.makeText(this, "Settings → Apps → Special Access → Alarms & Reminders में चालू करें", Toast.LENGTH_LONG).show()
            }
        } else {
            Toast.makeText(this, "✅ आपके Android वर्ज़न में सटीक अलार्म पहले से चालू है!", Toast.LENGTH_SHORT).show()
        }
    }
}
