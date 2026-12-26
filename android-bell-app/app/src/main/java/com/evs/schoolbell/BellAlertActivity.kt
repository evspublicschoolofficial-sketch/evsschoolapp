package com.evs.schoolbell

import android.app.KeyguardManager
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.view.WindowManager
import android.widget.Button
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity

class BellAlertActivity : AppCompatActivity() {

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        wakeUpLockScreen()
        setContentView(R.layout.activity_bell_alert)

        findViewById<TextView>(R.id.tvAlertTitle).text =
            intent.getStringExtra("title") ?: "स्कूल बेल बज रही है"
        findViewById<TextView>(R.id.tvAlertSubtitle).text =
            intent.getStringExtra("subtitle") ?: "पीरियड बदल गया है"
        findViewById<TextView>(R.id.tvAlertDetail).text =
            intent.getStringExtra("detail") ?: ""

        findViewById<Button>(R.id.btnDismissAlert).setOnClickListener {
            val stopIntent = Intent(this, BellRingingService::class.java).apply {
                action = BellRingingService.ACTION_STOP
            }
            startService(stopIntent)
            BellAudioEngine.stop()
            finish()
        }
    }

    private fun wakeUpLockScreen() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true)
            setTurnScreenOn(true)
            val km = getSystemService(KeyguardManager::class.java)
            km?.requestDismissKeyguard(this, null)
        } else {
            @Suppress("DEPRECATION")
            window.addFlags(
                WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or
                    WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON or
                    WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
            )
        }
    }
}
