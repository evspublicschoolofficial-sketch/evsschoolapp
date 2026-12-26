package com.evs.schoolbell

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.net.HttpURLConnection
import java.net.URL
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Locale

data class ScheduledBellEvent(
    val id: Int,
    val triggerAtMillis: Long,
    val dayYmd: String,
    val minutesOfDay: Int,
    val kind: String,
    val title: String,
    val subtitle: String,
    val announcementText: String,
    val strikes: Int,
    val tone: String,
    val volume: Float,
    val vibrate: Boolean,
    val voiceEnabled: Boolean,
    val voiceLang: String,
    val timeLabel: String
)

data class PeriodSetOption(
    val id: String,
    val name: String,
    val isActiveDefault: Boolean
)

data class SyncResult(
    val ok: Boolean,
    val message: String,
    val todayEvents: List<ScheduledBellEvent>,
    val nextEvent: ScheduledBellEvent?,
    val periodSets: List<PeriodSetOption> = emptyList(),
    val selectedPeriodSetId: String = ""
)

object BellScheduler {

    const val PREFS_NAME = "evs_school_bell_prefs"
    const val KEY_SERVER_URL = "server_url"
    const val KEY_LOCAL_ENABLED = "local_enabled"
    const val KEY_ACADEMICS_JSON = "cached_academics_json"
    const val KEY_BELL_CFG_JSON = "cached_bell_cfg_json"
    const val KEY_HOLIDAYS_JSON = "cached_holidays_json"
    const val KEY_LAST_SYNC = "last_sync_label"
    const val KEY_SCHEDULED_IDS = "scheduled_request_codes"
    const val KEY_SELECTED_PERIOD_SET = "selected_period_set_id"

    const val DEFAULT_SERVER_URL = "https://evsschoolapp.vercel.app"

    private fun isDeadPreviewUrl(url: String): Boolean {
        val lower = url.lowercase(Locale.US)
        return lower.isBlank() || lower.contains("ais-pre-") || lower.contains("ais-dev-")
    }

    fun getServerUrl(context: Context): String {
        val sp = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val raw = (sp.getString(KEY_SERVER_URL, DEFAULT_SERVER_URL) ?: DEFAULT_SERVER_URL).trim().trimEnd('/')
        if (isDeadPreviewUrl(raw)) {
            sp.edit().putString(KEY_SERVER_URL, DEFAULT_SERVER_URL).apply()
            return DEFAULT_SERVER_URL
        }
        return raw
    }

    fun saveServerUrl(context: Context, url: String) {
        val clean = url.trim().trimEnd('/')
        val finalUrl = if (isDeadPreviewUrl(clean)) DEFAULT_SERVER_URL else clean
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_SERVER_URL, finalUrl)
            .apply()
    }

    fun isLocalEnabled(context: Context): Boolean {
        return context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .getBoolean(KEY_LOCAL_ENABLED, true)
    }

    fun setLocalEnabled(context: Context, enabled: Boolean) {
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putBoolean(KEY_LOCAL_ENABLED, enabled)
            .apply()
    }

    fun getLastSyncLabel(context: Context): String {
        return context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .getString(KEY_LAST_SYNC, "अभी तक सिंक नहीं हुआ") ?: "अभी तक सिंक नहीं हुआ"
    }

    fun getSelectedPeriodSetId(context: Context): String {
        return context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .getString(KEY_SELECTED_PERIOD_SET, "") ?: ""
    }

    fun saveSelectedPeriodSetId(context: Context, setId: String) {
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_SELECTED_PERIOD_SET, setId.trim())
            .apply()
    }

    fun syncFromServerAndSchedule(context: Context): SyncResult {
        val baseUrl = getServerUrl(context)
        if (!baseUrl.startsWith("https://") && !baseUrl.startsWith("http://")) {
            return SyncResult(false, "सही HTTPS स्कूल सर्वर URL डालें।", emptyList(), null)
        }

        val sp = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        var fetchedAny = false
        try {
            val academicsRaw = httpGet("$baseUrl/api/academics-config?_t=${System.currentTimeMillis()}")
            if (!academicsRaw.isNullOrBlank()) {
                sp.edit().putString(KEY_ACADEMICS_JSON, academicsRaw).apply()
                fetchedAny = true
            }
            val bellRaw = httpGet("$baseUrl/api/period-bell-config?refresh=1&_t=${System.currentTimeMillis()}")
            if (!bellRaw.isNullOrBlank()) {
                sp.edit().putString(KEY_BELL_CFG_JSON, bellRaw).apply()
                fetchedAny = true
            }
            val holidaysRaw = httpGet("$baseUrl/api/school-holidays?_t=${System.currentTimeMillis()}")
            if (!holidaysRaw.isNullOrBlank()) {
                sp.edit().putString(KEY_HOLIDAYS_JSON, holidaysRaw).apply()
            }
        } catch (e: Exception) {
            // Fall back to cached JSON if offline
            val scheduled = rescheduleFromCache(context)
            return SyncResult(
                false,
                "इंटरनेट समस्या — पुराने सिंक किए गए टाइमटेबल से अलार्म लगे हैं।",
                scheduled.todayEvents,
                scheduled.nextEvent,
                scheduled.periodSets,
                scheduled.selectedPeriodSetId
            )
        }

        if (fetchedAny) {
            val stamp = SimpleDateFormat("dd MMM, hh:mm a", Locale.getDefault()).format(Calendar.getInstance().time)
            sp.edit().putString(KEY_LAST_SYNC, stamp).apply()
        }

        val result = rescheduleFromCache(context)
        return if (fetchedAny) {
            SyncResult(
                true,
                "सिंक सफल! (${result.todayEvents.size} घंटियाँ तैयार)",
                result.todayEvents,
                result.nextEvent,
                result.periodSets,
                result.selectedPeriodSetId
            )
        } else {
            SyncResult(
                false,
                "सर्वर से डेटा नहीं मिला — URL चेक करें।",
                result.todayEvents,
                result.nextEvent,
                result.periodSets,
                result.selectedPeriodSetId
            )
        }
    }

    fun rescheduleFromCache(context: Context): SyncResult {
        cancelAllScheduledAlarms(context)

        if (!isLocalEnabled(context)) {
            return SyncResult(true, "इस फ़ोन पर ऑटो बेल बंद है।", emptyList(), null)
        }

        val sp = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val academicsRaw = sp.getString(KEY_ACADEMICS_JSON, null)
        if (academicsRaw.isNullOrBlank()) {
            return SyncResult(false, "पहले 'अभी टाइमटेबल व बेल सिंक करें' दबाएं।", emptyList(), null)
        }

        val bellCfgObj = parseBellConfig(sp.getString(KEY_BELL_CFG_JSON, null))
        if (!bellCfgObj.optBoolean("masterEnabled", true)) {
            return SyncResult(true, "मैनेजर द्वारा स्कूल बेल बंद रखी गई है।", emptyList(), null)
        }

        val holidaysArr = parseHolidays(sp.getString(KEY_HOLIDAYS_JSON, null))
        val availableSets = parsePeriodSetOptions(academicsRaw)
        val chosenSetId = resolveChosenPeriodSetId(context, availableSets)
        val slots = parseSlotsForPeriodSet(academicsRaw, chosenSetId)
        if (slots.isEmpty()) {
            return SyncResult(false, "टाइमटेबल में अभी पीरियड का समय सेट नहीं है।", emptyList(), null, availableSets, chosenSetId)
        }

        val eventsToday = buildEventsForDay(Calendar.getInstance(), slots, bellCfgObj, holidaysArr)
        val tomorrowCal = Calendar.getInstance().apply { add(Calendar.DAY_OF_YEAR, 1) }
        val eventsTomorrow = buildEventsForDay(tomorrowCal, slots, bellCfgObj, holidaysArr)

        val nowMs = System.currentTimeMillis()
        val futureEvents = (eventsToday + eventsTomorrow)
            .filter { it.triggerAtMillis > nowMs + 1500 }
            .sortedBy { it.triggerAtMillis }
            .take(60)

        val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val registeredIds = mutableSetOf<String>()

        for (ev in futureEvents) {
            val intent = Intent(context, BellAlarmReceiver::class.java).apply {
                putExtra("kind", ev.kind)
                putExtra("title", ev.title)
                putExtra("subtitle", ev.subtitle)
                putExtra("announcementText", ev.announcementText)
                putExtra("strikes", ev.strikes)
                putExtra("tone", ev.tone)
                putExtra("volume", ev.volume)
                putExtra("vibrate", ev.vibrate)
                putExtra("voiceEnabled", ev.voiceEnabled)
                putExtra("voiceLang", ev.voiceLang)
                putExtra("timeLabel", ev.timeLabel)
            }
            val pi = PendingIntent.getBroadcast(
                context,
                ev.id,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            val showIntent = PendingIntent.getActivity(
                context,
                0,
                Intent(context, MainActivity::class.java),
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )

            try {
                // setAlarmClock wakes deep Doze mode and shows alarm icon on Android lock screen!
                val alarmClockInfo = AlarmManager.AlarmClockInfo(ev.triggerAtMillis, showIntent)
                alarmManager.setAlarmClock(alarmClockInfo, pi)
                registeredIds.add(ev.id.toString())
            } catch (_: SecurityException) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, ev.triggerAtMillis, pi)
                    registeredIds.add(ev.id.toString())
                }
            }
        }

        sp.edit().putStringSet(KEY_SCHEDULED_IDS, registeredIds).apply()
        val nextEv = futureEvents.firstOrNull()
        return SyncResult(true, "कुल ${futureEvents.size} अलार्म सेट हैं।", eventsToday, nextEv, availableSets, chosenSetId)
    }

    fun cancelAllScheduledAlarms(context: Context) {
        val sp = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val ids = sp.getStringSet(KEY_SCHEDULED_IDS, emptySet()) ?: emptySet()
        val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        for (idStr in ids) {
            val code = idStr.toIntOrNull() ?: continue
            val pi = PendingIntent.getBroadcast(
                context,
                code,
                Intent(context, BellAlarmReceiver::class.java),
                PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_IMMUTABLE
            )
            if (pi != null) {
                alarmManager.cancel(pi)
                pi.cancel()
            }
        }
        sp.edit().putStringSet(KEY_SCHEDULED_IDS, emptySet()).apply()
    }

    private fun buildEventsForDay(
        dayCal: Calendar,
        slots: List<JSONObject>,
        bellCfg: JSONObject,
        holidays: JSONArray
    ): List<ScheduledBellEvent> {
        val ymd = SimpleDateFormat("yyyy-MM-dd", Locale.US).format(dayCal.time)
        val pauseOnHolidays = bellCfg.optBoolean("pauseOnHolidays", true)
        if (pauseOnHolidays) {
            if (dayCal.get(Calendar.DAY_OF_WEEK) == Calendar.SUNDAY) return emptyList()
            if (isDateInHolidays(ymd, holidays)) return emptyList()
        }

        val tone = bellCfg.optString("tone", "brass_bell").let {
            if (it == "custom_audio") "brass_bell" else it
        }
        val volume = bellCfg.optDouble("volume", 1.0).toFloat().coerceIn(0.2f, 1.0f)
        val vibrate = bellCfg.optBoolean("vibrate", true)
        val voiceEnabled = bellCfg.optBoolean("voiceEnabled", true)
        val voiceLang = bellCfg.optString("voiceLang", "hi")
        val prefixHi = bellCfg.optString("voicePrefixHi", "ध्यान दें!").ifBlank { "ध्यान दें!" }
        val prefixEn = bellCfg.optString("voicePrefixEn", "Attention please!").ifBlank { "Attention please!" }
        val useEn = voiceLang == "en"
        val preAlert2Min = bellCfg.optBoolean("preAlert2Min", true)
        val periodCountStrikes = bellCfg.optBoolean("periodCountStrikes", true)
        val prayerBellEnabled = bellCfg.optBoolean("prayerBellEnabled", true)
        val prayerStartBefore = bellCfg.optInt("prayerStartMinutesBeforeFirst", 30).coerceIn(5, 90)
        val prayerEndBefore = bellCfg.optInt("prayerEndMinutesBeforeFirst", 5).coerceIn(0, 45)

        val nonBreakSlots = slots.filter { !it.optBoolean("isBreak", false) }
        val breakSlots = slots.filter { it.optBoolean("isBreak", false) }

        val firstStartMin = nonBreakSlots
            .map { parseTimeToMinutes(it.optString("startTime")) }
            .filter { it >= 0 }
            .minOrNull() ?: -1
        val lastEndMin = nonBreakSlots
            .map { parseTimeToMinutes(it.optString("endTime")) }
            .filter { it >= 0 }
            .maxOrNull() ?: -1

        val dayBase = dayCal.clone() as Calendar
        val list = mutableListOf<ScheduledBellEvent>()
        val daySeed = (ymd.replace("-", "").toIntOrNull() ?: 0) % 10000

        fun addEvent(
            offsetCode: Int,
            minutesOfDay: Int,
            kind: String,
            title: String,
            subtitle: String,
            announcement: String,
            strikes: Int
        ) {
            if (minutesOfDay < 0 || minutesOfDay >= 1440) return
            val cal = dayBase.clone() as Calendar
            cal.set(Calendar.HOUR_OF_DAY, minutesOfDay / 60)
            cal.set(Calendar.MINUTE, minutesOfDay % 60)
            cal.set(Calendar.SECOND, 0)
            cal.set(Calendar.MILLISECOND, 0)
            val label = SimpleDateFormat("hh:mm a", Locale.US).format(cal.time)
            list.add(
                ScheduledBellEvent(
                    id = daySeed * 100 + (offsetCode % 99),
                    triggerAtMillis = cal.timeInMillis,
                    dayYmd = ymd,
                    minutesOfDay = minutesOfDay,
                    kind = kind,
                    title = title,
                    subtitle = subtitle,
                    announcementText = announcement,
                    strikes = strikes,
                    tone = tone,
                    volume = volume,
                    vibrate = vibrate,
                    voiceEnabled = voiceEnabled,
                    voiceLang = voiceLang,
                    timeLabel = label
                )
            )
        }

        var seq = 1

        // 1. Morning Prayer Start & End
        if (prayerBellEnabled && firstStartMin > 0) {
            val psMin = firstStartMin - prayerStartBefore
            addEvent(
                seq++, psMin, "prayer_start",
                if (useEn) "Morning Prayer Assembly" else "प्रार्थना सभा शुरू",
                if (useEn) "Please gather in assembly ground" else "सभी छात्र व शिक्षक मैदान में पहुँचें",
                if (useEn) "$prefixEn It is morning prayer assembly time."
                else "$prefixHi प्रार्थना सभा का समय हो गया है। कृपया सभी छात्र व शिक्षक मैदान में पहुँचें।",
                11
            )
            if (prayerEndBefore > 0) {
                val peMin = firstStartMin - prayerEndBefore
                addEvent(
                    seq++, peMin, "prayer_end",
                    if (useEn) "Prayer Assembly Over" else "प्रार्थना समाप्त",
                    if (useEn) "Proceed to classes" else "सभी अपनी-अपनी कक्षाओं में चलें",
                    if (useEn) "$prefixEn Prayer assembly is over. Please proceed to your classes."
                    else "$prefixHi प्रार्थना समाप्त हो गई है। कृपया सभी अपनी-अपनी कक्षाओं में चलें।",
                    11
                )
            }
        }

        // 2. Period Start + Optional 2-Min Warning
        nonBreakSlots.forEachIndexed { idx, slot ->
            val startMin = parseTimeToMinutes(slot.optString("startTime"))
            if (startMin < 0) return@forEachIndexed
            val label = slot.optString("label").ifBlank { "Period ${idx + 1}" }
            val pNum = resolveStrikeCount(slot, idx + 1)
            val strikes = if (periodCountStrikes) pNum.coerceIn(1, 10) else 2

            if (preAlert2Min && startMin - 2 >= 0) {
                addEvent(
                    seq++, startMin - 2, "warning",
                    if (useEn) "In 2 min: $label" else "2 मिनट में शुरू: $label",
                    if (useEn) "Upcoming period alert" else "अगला पीरियड शुरू होने वाला है",
                    if (useEn) "$prefixEn In 2 minutes, $label."
                    else "$prefixHi 2 मिनट में $label शुरू होने वाला है।",
                    1
                )
            }

            addEvent(
                seq++, startMin, "start",
                if (useEn) "Now: $label" else "अब शुरू: $label ($strikes टन)",
                if (useEn) "Period change bell" else "सभी कक्षाओं का पीरियड बदल गया है",
                if (useEn) "$prefixEn $label has started."
                else "$prefixHi अब $label शुरू हो गया है।",
                strikes
            )
        }

        // 3. Break / Lunch Start & End (skip break_end if a period starts at the exact same minute)
        val nonBreakStartMins = nonBreakSlots
            .map { parseTimeToMinutes(it.optString("startTime")) }
            .filter { it >= 0 }
            .toSet()

        for (slot in breakSlots) {
            val label = slot.optString("label").ifBlank { "Lunch Break" }
            val bs = parseTimeToMinutes(slot.optString("startTime"))
            val be = parseTimeToMinutes(slot.optString("endTime"))
            if (bs >= 0) {
                addEvent(
                    seq++, bs, "break",
                    if (useEn) "$label Started" else "$label शुरू",
                    if (useEn) "Break / Lunch time" else "लंच / ब्रेक का समय हो गया है",
                    if (useEn) "$prefixEn It is $label time."
                    else "$prefixHi अब $label शुरू हो गया है।",
                    10
                )
            }
            if (be >= 0 && !nonBreakStartMins.contains(be)) {
                addEvent(
                    seq++, be, "break_end",
                    if (useEn) "$label Over" else "$label समाप्त",
                    if (useEn) "Return to classes" else "कृपया सभी अपनी कक्षाओं में लौट आएँ",
                    if (useEn) "$prefixEn $label is over. Please return to your classes."
                    else "$prefixHi $label समाप्त हो गया है। कृपया सभी अपनी कक्षाओं में लौट आएँ।",
                    10
                )
            }
        }

        // 4. Full Dismissal
        if (lastEndMin >= 0) {
            addEvent(
                seq++, lastEndMin, "dismissal",
                if (useEn) "Full School Dismissal" else "पूरी छुट्टी (लंबी घंटी)",
                if (useEn) "All school periods finished" else "आज के सभी पीरियड समाप्त हो गए हैं",
                if (useEn) "$prefixEn School hours are over for today. Have a great day."
                else "$prefixHi आज की पूरी छुट्टी हो गई है। सभी छात्र सुरक्षित घर जाएँ।",
                15
            )
        }

        return list
            .distinctBy { "${it.minutesOfDay}::${it.kind}" }
            .sortedBy { it.triggerAtMillis }
    }

    private fun parseBellConfig(raw: String?): JSONObject {
        if (raw.isNullOrBlank()) return JSONObject()
        return try {
            val root = JSONObject(raw)
            root.optJSONObject("config") ?: root
        } catch (_: Exception) {
            JSONObject()
        }
    }

    private fun parseHolidays(raw: String?): JSONArray {
        if (raw.isNullOrBlank()) return JSONArray()
        return try {
            JSONArray(raw)
        } catch (_: Exception) {
            JSONArray()
        }
    }

    private fun isDateInHolidays(ymd: String, holidays: JSONArray): Boolean {
        for (i in 0 until holidays.length()) {
            val h = holidays.optJSONObject(i) ?: continue
            val start = h.optString("date").trim()
            val end = h.optString("end_date").trim().ifBlank { start }
            if (start.isNotBlank() && ymd >= start && ymd <= end) {
                return true
            }
        }
        return false
    }

    private fun parsePeriodSetOptions(academicsRaw: String): List<PeriodSetOption> {
        val options = mutableListOf<PeriodSetOption>()
        try {
            val root = JSONObject(academicsRaw)
            val cfg = root.optJSONObject("config") ?: root
            val periodSets = cfg.optJSONArray("periodSets") ?: return emptyList()
            for (i in 0 until periodSets.length()) {
                val ps = periodSets.optJSONObject(i) ?: continue
                val id = ps.optString("id").trim()
                if (id.isBlank()) continue
                val rawName = ps.optString("name").ifBlank { id }
                val assigned = ps.optJSONArray("assignedClassKeys")
                val hasAll = (0 until (assigned?.length() ?: 0)).any { idx ->
                    assigned?.optString(idx)?.equals("ALL", ignoreCase = true) == true
                }
                val isActive = hasAll || ((assigned?.length() ?: 0) > 0)
                val slots = ps.optJSONArray("slots")
                var firstStart = ""
                var lastEnd = ""
                if (slots != null) {
                    val starts = mutableListOf<Pair<Int, String>>()
                    val ends = mutableListOf<Pair<Int, String>>()
                    for (j in 0 until slots.length()) {
                        val s = slots.optJSONObject(j) ?: continue
                        val st = s.optString("startTime")
                        val en = s.optString("endTime")
                        val sm = parseTimeToMinutes(st)
                        val em = parseTimeToMinutes(en)
                        if (!s.optBoolean("isBreak", false) && sm >= 0) starts.add(sm to st)
                        if (!s.optBoolean("isBreak", false) && em >= 0) ends.add(em to en)
                    }
                    firstStart = starts.minByOrNull { it.first }?.second ?: ""
                    lastEnd = ends.maxByOrNull { it.first }?.second ?: ""
                }
                val rangeHint = if (firstStart.isNotBlank() && lastEnd.isNotBlank()) " [$firstStart–$lastEnd]" else ""
                val badge = if (isActive) " ✅" else ""
                options.add(PeriodSetOption(id, "$rawName$rangeHint$badge", isActive))
            }
        } catch (_: Exception) {
        }
        return options
    }

    private fun resolveChosenPeriodSetId(context: Context, options: List<PeriodSetOption>): String {
        if (options.isEmpty()) return ""
        val saved = getSelectedPeriodSetId(context)
        if (saved.isNotBlank() && options.any { it.id == saved }) {
            return saved
        }
        val activeDefault = options.firstOrNull { it.isActiveDefault } ?: options.first()
        return activeDefault.id
    }

    private fun parseSlotsForPeriodSet(academicsRaw: String, selectedSetId: String): List<JSONObject> {
        val result = mutableListOf<JSONObject>()
        try {
            val root = JSONObject(academicsRaw)
            val cfg = root.optJSONObject("config") ?: root
            val periodSets = cfg.optJSONArray("periodSets") ?: return emptyList()

            var targetSet: JSONObject? = null
            if (selectedSetId.isNotBlank()) {
                for (i in 0 until periodSets.length()) {
                    val ps = periodSets.optJSONObject(i) ?: continue
                    if (ps.optString("id").trim() == selectedSetId) {
                        targetSet = ps
                        break
                    }
                }
            }
            if (targetSet == null) {
                for (i in 0 until periodSets.length()) {
                    val ps = periodSets.optJSONObject(i) ?: continue
                    val assigned = ps.optJSONArray("assignedClassKeys")
                    if ((assigned?.length() ?: 0) > 0) {
                        targetSet = ps
                        break
                    }
                }
            }
            if (targetSet == null && periodSets.length() > 0) {
                targetSet = periodSets.optJSONObject(0)
            }

            val slots = targetSet?.optJSONArray("slots") ?: return emptyList()
            val seen = mutableSetOf<String>()
            for (j in 0 until slots.length()) {
                val s = slots.optJSONObject(j) ?: continue
                val startKey = "${s.optString("startTime").trim()}::${s.optBoolean("isBreak", false)}"
                if (!seen.contains(startKey)) {
                    seen.add(startKey)
                    result.add(s)
                }
            }
        } catch (_: Exception) {
        }
        return result
    }

    private fun resolveStrikeCount(slot: JSONObject, fallback: Int): Int {
        val pNum = slot.optInt("periodNumber", 0)
        if (pNum >= 1) return pNum
        val m = Regex("(\\d+)").find(slot.optString("label"))
        val parsed = m?.groupValues?.getOrNull(1)?.toIntOrNull()
        return if (parsed != null && parsed >= 1) parsed else fallback
    }

    private fun parseTimeToMinutes(raw: String?): Int {
        if (raw.isNullOrBlank()) return -1
        val upper = raw.trim().uppercase(Locale.US)
        val isPm = upper.contains("PM")
        val isAm = upper.contains("AM")
        val clean = upper.replace("AM", "").replace("PM", "").trim()
        val m = Regex("(\\d{1,2}):(\\d{2})").find(clean) ?: return -1
        var hr = m.groupValues[1].toIntOrNull() ?: return -1
        val min = m.groupValues[2].toIntOrNull() ?: return -1
        if (isPm && hr < 12) hr += 12
        if (isAm && hr == 12) hr = 0
        return hr * 60 + min
    }

    private fun httpGet(urlStr: String): String? {
        val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
            requestMethod = "GET"
            connectTimeout = 10000
            readTimeout = 10000
            setRequestProperty("Accept", "application/json")
        }
        return try {
            val code = conn.responseCode
            if (code in 200..299) {
                BufferedReader(InputStreamReader(conn.inputStream, Charsets.UTF_8)).use { it.readText() }
            } else {
                null
            }
        } finally {
            conn.disconnect()
        }
    }
}
