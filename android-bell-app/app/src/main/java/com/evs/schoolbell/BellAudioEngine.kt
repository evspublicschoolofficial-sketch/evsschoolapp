package com.evs.schoolbell

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioTrack
import android.os.Build
import android.os.Bundle
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.speech.tts.TextToSpeech
import java.util.Locale
import kotlin.concurrent.thread
import kotlin.math.PI
import kotlin.math.exp
import kotlin.math.min
import kotlin.math.sin
import kotlin.random.Random

/**
 * Pure PCM synthesized loud hanging Indian school brass bell ("टंनन!")
 * played strictly on AudioAttributes.USAGE_ALARM so it rings loudly even when
 * the phone's media volume is muted or screen is locked.
 */
object BellAudioEngine {

    private const val SAMPLE_RATE = 44100

    @Volatile
    private var stopRequested = false

    @Volatile
    private var activeTrack: AudioTrack? = null

    @Volatile
    private var activeTts: TextToSpeech? = null

    fun stop() {
        stopRequested = true
        try {
            activeTrack?.pause()
            activeTrack?.flush()
            activeTrack?.stop()
            activeTrack?.release()
        } catch (_: Exception) {
        } finally {
            activeTrack = null
        }
        try {
            activeTts?.stop()
            activeTts?.shutdown()
        } catch (_: Exception) {
        } finally {
            activeTts = null
        }
    }

    fun playAlert(
        context: Context,
        kind: String,
        tone: String,
        strikes: Int,
        volume: Float,
        vibrate: Boolean,
        voiceEnabled: Boolean,
        voiceLang: String,
        announcementText: String,
        onFinished: () -> Unit = {}
    ) {
        stop()
        stopRequested = false

        val safeVol = volume.coerceIn(0.2f, 1.0f)
        val safeStrikes = strikes.coerceIn(1, 18)

        if (vibrate) {
            triggerVibration(context, kind, safeStrikes)
        }

        thread(name = "EVSBellAudioThread") {
            try {
                val pcm = synthesizeBellPcm(kind, tone, safeStrikes, safeVol)
                if (!stopRequested && pcm.isNotEmpty()) {
                    val attrs = AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_ALARM)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                        .build()

                    val format = AudioFormat.Builder()
                        .setSampleRate(SAMPLE_RATE)
                        .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                        .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                        .build()

                    val track = AudioTrack.Builder()
                        .setAudioAttributes(attrs)
                        .setAudioFormat(format)
                        .setTransferMode(AudioTrack.MODE_STREAM)
                        .setBufferSizeInBytes(min(pcm.size * 2, SAMPLE_RATE * 2))
                        .build()

                    activeTrack = track
                    track.play()

                    var offset = 0
                    val chunkSize = 4096
                    while (offset < pcm.size && !stopRequested) {
                        val toWrite = min(chunkSize, pcm.size - offset)
                        track.write(pcm, offset, toWrite)
                        offset += toWrite
                    }

                    if (!stopRequested) {
                        // Let tail finish cleanly
                        Thread.sleep(250)
                    }

                    try {
                        track.stop()
                        track.release()
                    } catch (_: Exception) {
                    }
                    activeTrack = null
                }

                if (!stopRequested && voiceEnabled && announcementText.isNotBlank()) {
                    speakAnnouncement(context.applicationContext, announcementText, voiceLang, safeVol, onFinished)
                } else {
                    onFinished()
                }
            } catch (_: Exception) {
                onFinished()
            }
        }
    }

    private fun synthesizeBellPcm(kind: String, tone: String, strikes: Int, volume: Float): ShortArray {
        val isContinuousLong = kind == "prayer_start" ||
            kind == "prayer_end" ||
            kind == "break" ||
            kind == "break_end" ||
            kind == "dismissal"

        val basePitch = when (tone) {
            "temple_gong" -> 311.13
            "soft_chime" -> 659.25
            else -> 739.99 // Bright F#5 brass school bell cuts through classroom noise
        }

        val gapSec = if (isContinuousLong) 0.28 else if (strikes <= 3) 0.68 else 0.56
        val decayBase = if (isContinuousLong) 0.95 else 1.50
        val totalSec = (strikes - 1) * gapSec + decayBase + 0.6
        val totalSamples = (totalSec * SAMPLE_RATE).toInt()
        val mix = DoubleArray(totalSamples)

        val partials = when (tone) {
            "temple_gong" -> listOf(
                Triple(0.5, 0.72, 1.25),
                Triple(1.0, 1.0, 1.0),
                Triple(1.503, 0.50, 0.80),
                Triple(2.012, 0.58, 0.65),
                Triple(2.76, 0.36, 0.50)
            )
            "soft_chime" -> listOf(
                Triple(1.0, 0.90, 0.85),
                Triple(1.5, 0.50, 0.70),
                Triple(2.0, 0.38, 0.55)
            )
            else -> listOf(
                Triple(1.0, 1.0, 1.0),
                Triple(1.005, 0.48, 0.92),
                Triple(2.0, 0.82, 0.72),
                Triple(2.756, 0.68, 0.55),
                Triple(4.07, 0.44, 0.36),
                Triple(5.404, 0.28, 0.24)
            )
        }

        for (i in 0 until strikes) {
            val startIdx = (i * gapSec * SAMPLE_RATE).toInt()
            val isLast = i == strikes - 1
            val pitchShift = if (isContinuousLong) (if (i % 2 == 0) 1.0 else 1.03) else 1.0
            val amp = if (kind == "warning") 0.82 else if (isLast) 1.1 else 1.0
            val decaySec = if (isLast) decayBase + 0.55 else decayBase
            val fund = basePitch * pitchShift
            val strikeLen = min(totalSamples - startIdx, ((decaySec + 0.15) * SAMPLE_RATE).toInt())

            for (s in 0 until strikeLen) {
                val t = s.toDouble() / SAMPLE_RATE
                val attack = if (t < 0.004) t / 0.004 else 1.0
                var sample = 0.0

                for ((ratio, pAmp, pDecay) in partials) {
                    val dur = decaySec * pDecay
                    val env = exp(-t * 5.2 / dur)
                    sample += sin(2.0 * PI * fund * ratio * t) * pAmp * env
                }

                // Crisp metallic hammer burst
                if (tone != "soft_chime" && t < 0.032) {
                    val hammerEnv = exp(-t / 0.006)
                    sample += (Random.nextDouble(-1.0, 1.0)) * hammerEnv * 0.45
                }

                mix[startIdx + s] += sample * attack * amp * 0.32
            }
        }

        val out = ShortArray(totalSamples)
        val gain = (volume * 1.45).toDouble()
        for (i in 0 until totalSamples) {
            // Soft tanh-like saturation keeps it loud without harsh clipping
            val v = mix[i] * gain
            val limited = when {
                v > 1.0 -> 1.0
                v < -1.0 -> -1.0
                else -> v
            }
            out[i] = (limited * Short.MAX_VALUE).toInt().toShort()
        }
        return out
    }

    private fun speakAnnouncement(
        context: Context,
        text: String,
        voiceLang: String,
        volume: Float,
        onFinished: () -> Unit
    ) {
        try {
            var ttsRef: TextToSpeech? = null
            ttsRef = TextToSpeech(context) { status ->
                if (status != TextToSpeech.SUCCESS || stopRequested) {
                    try { ttsRef?.shutdown() } catch (_: Exception) {}
                    onFinished()
                    return@TextToSpeech
                }
                val tts = ttsRef ?: return@TextToSpeech
                activeTts = tts
                val attrs = AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_ALARM)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                    .build()
                tts.setAudioAttributes(attrs)
                val useEn = voiceLang == "en"
                val locale = if (useEn) Locale("en", "IN") else Locale("hi", "IN")
                val res = tts.setLanguage(locale)
                if (res == TextToSpeech.LANG_MISSING_DATA || res == TextToSpeech.LANG_NOT_SUPPORTED) {
                    tts.setLanguage(Locale("en", "IN"))
                }
                tts.setSpeechRate(if (useEn) 0.98f else 0.92f)
                val params = Bundle().apply {
                    putFloat(TextToSpeech.Engine.KEY_PARAM_VOLUME, volume)
                }
                tts.speak(text, TextToSpeech.QUEUE_FLUSH, params, "evs_bell_tts")

                thread(name = "EVSTtsWaitThread") {
                    try {
                        var waited = 0
                        Thread.sleep(500)
                        while (tts.isSpeaking && !stopRequested && waited < 12000) {
                            Thread.sleep(300)
                            waited += 300
                        }
                    } catch (_: Exception) {
                    } finally {
                        try { tts.shutdown() } catch (_: Exception) {}
                        if (activeTts === tts) activeTts = null
                        onFinished()
                    }
                }
            }
        } catch (_: Exception) {
            onFinished()
        }
    }

    private fun triggerVibration(context: Context, kind: String, strikes: Int) {
        try {
            val vibrator = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                val vm = context.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager
                vm?.defaultVibrator
            } else {
                @Suppress("DEPRECATION")
                context.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
            } ?: return

            val pattern = if (kind == "warning") {
                longArrayOf(0, 180)
            } else if (
                kind == "prayer_start" || kind == "prayer_end" ||
                kind == "break" || kind == "break_end" || kind == "dismissal"
            ) {
                longArrayOf(0, 320, 120, 320, 120, 320, 120, 480)
            } else {
                val list = mutableListOf(0L)
                val n = strikes.coerceIn(1, 6)
                for (i in 0 until n) {
                    list.add(280L)
                    if (i < n - 1) list.add(140L)
                }
                list.toLongArray()
            }

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                vibrator.vibrate(VibrationEffect.createWaveform(pattern, -1))
            } else {
                @Suppress("DEPRECATION")
                vibrator.vibrate(pattern, -1)
            }
        } catch (_: Exception) {
        }
    }
}
