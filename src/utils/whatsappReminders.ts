// Clean 1-Click WhatsApp Reminder Helpers + Automatic Google Sheet Backup Logger
import { getAppsScriptUrl } from './busTrackingService';
import { dualSyncWriteToSheet } from './sheetDirectSync';
import { getLocalDateYMD } from './localTime';
import { getParentGreeting, getSchoolConfig } from '../config/schoolConfig';

export interface WhatsappAlertLog {
  id: string;
  date: string;
  time: string;
  alertType: 'Absent Alert' | 'Fee Due Reminder' | 'Fee Promise Reminder' | 'Staff Salary Slip' | 'WhatsApp Alert';
  recipientType: 'Parent' | 'Staff';
  recipientId: string;
  recipientName: string;
  classOrRole: string;
  mobile: string;
  amount: number;
  summary: string;
  sentBy: string;
}

const WA_LOG_STORAGE_KEY = 'evs_whatsapp_alert_logs_v1';
export const WHATSAPP_LOGS_UPDATED_EVENT = 'evs-whatsapp-logs-updated';

export const loadLocalWhatsappLogs = (): WhatsappAlertLog[] => {
  try {
    const raw = localStorage.getItem(WA_LOG_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {}
  return [];
};

export const saveLocalWhatsappLogs = (list: WhatsappAlertLog[]) => {
  try {
    localStorage.setItem(WA_LOG_STORAGE_KEY, JSON.stringify(list.slice(0, 300)));
  } catch {}
};

export const fetchWhatsappLogsFromServer = async (forceRefresh = false): Promise<WhatsappAlertLog[]> => {
  try {
    const res = await fetch(`/api/whatsapp-logs${forceRefresh ? '?refresh=1' : ''}`, {
      headers: { 'x-apps-script-url': getAppsScriptUrl() },
      cache: 'no-store',
    });
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data?.logs)) {
        saveLocalWhatsappLogs(data.logs);
        return data.logs;
      }
    }
  } catch {}
  return loadLocalWhatsappLogs();
};

export const logWhatsappAlertBackup = async (
  meta: Partial<WhatsappAlertLog> & { mobile?: string; summary?: string }
): Promise<{ sheetSynced: boolean; sheetError?: string }> => {
  const now = new Date();
  const entry: WhatsappAlertLog = {
    id: `WA-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    date: getLocalDateYMD(now),
    time: now.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true }),
    alertType: meta.alertType || 'WhatsApp Alert',
    recipientType: meta.recipientType || 'Parent',
    recipientId: String(meta.recipientId || '').trim(),
    recipientName: String(meta.recipientName || '').trim(),
    classOrRole: String(meta.classOrRole || '').trim(),
    mobile: normalizeWhatsappDigits(meta.mobile || '') || String(meta.mobile || '').trim(),
    amount: Number(meta.amount || 0),
    summary: String(meta.summary || '').trim().slice(0, 350),
    sentBy: String(meta.sentBy || 'Manager').trim(),
  };

  const prev = loadLocalWhatsappLogs();
  saveLocalWhatsappLogs([entry, ...prev]);
  try {
    window.dispatchEvent(new Event(WHATSAPP_LOGS_UPDATED_EVENT));
  } catch {}

  const syncRes = await dualSyncWriteToSheet({
    apiPath: '/api/whatsapp-logs',
    apiBody: { log: entry },
    directPayload: {
      action: 'logWhatsappAlert',
      log: entry,
    },
  });

  return { sheetSynced: syncRes.sheetSynced, sheetError: syncRes.sheetError };
};

export const normalizeWhatsappDigits = (rawPhone?: string | number | null): string => {
  const digits = String(rawPhone || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length === 10) return `91${digits}`;
  if (digits.length === 11 && digits.startsWith('0')) return `91${digits.slice(1)}`;
  if (digits.length >= 12) return digits;
  return `91${digits.slice(-10)}`;
};

export const buildWhatsappUrl = (rawPhone: string | number | undefined | null, message: string): string => {
  const cleanPhone = normalizeWhatsappDigits(rawPhone);
  const encoded = encodeURIComponent(message);
  return cleanPhone.length >= 12
    ? `https://wa.me/${cleanPhone}?text=${encoded}`
    : `https://wa.me/?text=${encoded}`;
};

export const openWhatsappAlert = (
  rawPhone: string | number | undefined | null,
  message: string,
  backupMeta?: Partial<WhatsappAlertLog>
) => {
  const url = buildWhatsappUrl(rawPhone, message);
  window.open(url, '_blank', 'noopener,noreferrer');

  if (backupMeta) {
    logWhatsappAlertBackup({
      ...backupMeta,
      mobile: String(rawPhone || backupMeta.mobile || ''),
      summary: backupMeta.summary || message.replace(/\*/g, '').slice(0, 350),
    }).catch(() => {});
  }
};

export const buildAbsentAlertMessage = (params: {
  studentName: string;
  className?: string;
  rollNumber?: string | number;
  dateStr: string;
  remark?: string;
  isExamDay?: boolean;
  examLabel?: string;
  todayPaper?: string | null;
  nextPaperText?: string | null;
  consecutiveAbsentDays?: number;
  absentDateLabels?: string[];
}): string => {
  const {
    studentName,
    rollNumber,
    dateStr,
    remark,
    isExamDay,
    examLabel,
    todayPaper,
    nextPaperText,
    consecutiveAbsentDays = 1,
    absentDateLabels = [],
  } = params;
  const rollText = rollNumber ? ` (Roll No: ${rollNumber})` : '';
  const remarkTrimmed = remark ? remark.trim() : '';
  const isGenericAbsentRemark =
    !remarkTrimmed ||
    remarkTrimmed.toUpperCase() === 'OK' ||
    /^student is absent today\.?$/i.test(remarkTrimmed) ||
    /^आज छात्र विद्यालय में अनुपस्थित रहा।?$/i.test(remarkTrimmed);
  const remarkLine = !isGenericAbsentRemark ? `\n📝 *Note:* ${remarkTrimmed}` : '';
  const missedDatesText =
    absentDateLabels.length > 1 ? ` (${absentDateLabels.join(', ')})` : '';
  const streakDays = Math.max(1, Math.floor(Number(consecutiveAbsentDays) || 1));

  if (isExamDay) {
    const examText = examLabel && examLabel.trim() ? ` (*${examLabel.trim()}*)` : '';
    const todayPaperLine =
      todayPaper && todayPaper.trim() ? `\n📘 *Missed Paper Today:* *${todayPaper.trim()}*` : '';
    const nextPaperLine =
      nextPaperText && nextPaperText.trim()
        ? `\n📅 *Next Scheduled Paper:* *${nextPaperText.trim()}*`
        : '';
    const streakLine =
      streakDays >= 2
        ? `\n🚨 *Continuous Absence:* *${streakDays} school days*${missedDatesText}`
        : '';
    const followUpLine =
      nextPaperText && nextPaperText.trim()
        ? `and kindly ensure timely preparation and attendance for the upcoming paper.`
        : `and kindly ensure timely attendance for all remaining examinations as per the Date Sheet.`;

    const cfg = getSchoolConfig();
    return (
      `*${cfg.schoolName} — Examination Absence Notice*\n` +
      `━━━━━━━━━━━━━━━━━━━━━━\n` +
      `*${getParentGreeting()},*\n\n` +
      `Please be informed that your ward *${studentName}*${rollText} was marked *Absent* during today's examination${examText} on *${dateStr}*.${streakLine}${todayPaperLine}${nextPaperLine}${remarkLine}\n\n` +
      `⚠️ *Important:* Absence during examinations directly affects academic assessment. If there is an urgent reason, kindly inform the School Office / Exam Coordinator immediately ${followUpLine}\n\n` +
      `_(परीक्षा में अनुपस्थिति से बच्चे के परिणाम पर प्रभाव पड़ सकता है। किसी विशेष कारण की सूचना कृपया तुरंत विद्यालय कार्यालय को दें।)_\n` +
      `━━━━━━━━━━━━━━━━━━━━━━\n` +
      `_Warm Regards,_\n` +
      `*Examination Department — ${cfg.schoolDisplayName}*`
    );
  }

  const cfg = getSchoolConfig();

  // Special Principal/Manager Notice for 4+ consecutive school days absent
  if (streakDays >= 4) {
    return (
      `*${cfg.schoolName} — URGENT: Prolonged Absence Notice*\n` +
      `━━━━━━━━━━━━━━━━━━━━━━\n` +
      `*${getParentGreeting()},*\n\n` +
      `🚨 This is an *urgent and special notice* from the Principal / Management Office. Your ward *${studentName}*${rollText} has been *continuously Absent for ${streakDays} school days*${missedDatesText}, including today (*${dateStr}*).${remarkLine}\n\n` +
      `Such prolonged absence without prior leave seriously affects your child's studies and attendance record. Kindly *contact the School Office or meet the Principal immediately* to share the reason and confirm when the student will resume classes.\n\n` +
      `_(गंभीर सूचना: आपका बच्चा पिछले लगातार *${streakDays} स्कूल दिवसों* से विद्यालय में अनुपस्थित है। कृपया तुरंत विद्यालय कार्यालय / प्रधानाचार्य जी से संपर्क करें या मिलकर कारण स्पष्ट करें ताकि बच्चे की पढ़ाई और उपस्थिति प्रभावित न हो।)_\n` +
      `━━━━━━━━━━━━━━━━━━━━━━\n` +
      `_Regards,_\n` +
      `*Principal & Management Office — ${cfg.schoolDisplayName}*`
    );
  }

  // Continuous Absence Reminder for 2–3 consecutive school days absent
  if (streakDays >= 2) {
    return (
      `*${cfg.schoolName} — Continuous Absence Notice (${streakDays} Days)*\n` +
      `━━━━━━━━━━━━━━━━━━━━━━\n` +
      `*${getParentGreeting()},*\n\n` +
      `⚠️ Please note that your ward *${studentName}*${rollText} has been *continuously Absent for ${streakDays} school days*${missedDatesText}, including today (*${dateStr}*).${remarkLine}\n\n` +
      `Kindly inform the School Office about the reason for continuous absence and ensure your child returns to school regularly so classwork does not fall behind.\n\n` +
      `_(विशेष ध्यान दें: आपका बच्चा पिछले लगातार *${streakDays} स्कूल दिवसों* से अनुपस्थित है। कृपया विद्यालय को कारण की सूचना अवश्य दें और नियमित उपस्थिति सुनिश्चित करें।)_\n` +
      `━━━━━━━━━━━━━━━━━━━━━━\n` +
      `_Warm Regards,_\n` +
      `*Administration Office — ${cfg.schoolDisplayName}*`
    );
  }

  return (
    `*${cfg.schoolName} — Daily Attendance Notice*\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n` +
    `*${getParentGreeting()},*\n\n` +
    `Please be informed that your ward *${studentName}*${rollText} has been marked *Absent* today (*${dateStr}*).${remarkLine}\n\n` +
    `Regular attendance is essential for steady academic progress. Kindly inform the School Office in case of any urgent reason or leave, and help your child revise today's classwork and homework at home.\n\n` +
    `_(बच्चे की नियमित उपस्थिति पढ़ाई के लिए अत्यंत आवश्यक है। किसी कारणवश अनुपस्थिति होने पर कृपया विद्यालय को अवश्य सूचित करें।)_\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n` +
    `_Warm Regards,_\n` +
    `*Administration Office — ${cfg.schoolDisplayName}*`
  );
};

export const buildFeeDueReminderMessage = (params: {
  studentName: string;
  className?: string;
  studentId?: string;
  fatherName?: string;
  pendingAmount: number;
}): string => {
  const { studentName, studentId, fatherName, pendingAmount } = params;
  const formattedAmt = Number(pendingAmount || 0).toLocaleString('en-IN');
  const fatherLine = fatherName ? ` (Father: Mr. ${fatherName})` : '';
  const idLine = studentId ? `\n🆔 *Student ID:* ${studentId}` : '';

  const cfg = getSchoolConfig();
  return (
    `*${cfg.schoolName} — Fee Due Reminder*\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n` +
    `*${getParentGreeting()},*\n\n` +
    `This is a gentle and polite reminder regarding the pending school fee for your ward:\n\n` +
    `👤 *Student:* *${studentName}*${fatherLine}${idLine}\n` +
    `⚠️ *Total Pending Due:* *₹${formattedAmt}*\n\n` +
    `We kindly request you to clear the above dues at your earliest convenience at the School Office or online via *Parent Portal → School Fees (UPI QR)*.\n\n` +
    `_(कृपया यदि आपने हाल ही में शुल्क जमा कर दिया है, तो इस संदेश को अनदेखा करें। किसी भी सहायता के लिए कार्यालय से संपर्क करें।)_\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n` +
    `_Warm Regards,_\n` +
    `*Accounts Department — ${cfg.schoolDisplayName}*`
  );
};

export const buildFeePromiseReminderMessage = (params: {
  studentName: string;
  className?: string;
  studentId?: string;
  fatherName?: string;
  promisedAmount: number;
  promisedDate: string;
  pendingAmount: number;
  isOverdue?: boolean;
}): string => {
  const {
    studentName,
    studentId,
    fatherName,
    promisedAmount,
    promisedDate,
    pendingAmount,
    isOverdue,
  } = params;
  const fmtPromised = Number(promisedAmount || 0).toLocaleString('en-IN');
  const fmtDue = Number(pendingAmount || 0).toLocaleString('en-IN');
  const fatherLine = fatherName ? ` (Father: Mr. ${fatherName})` : '';
  const idLine = studentId ? `\n🆔 *Student ID:* ${studentId}` : '';

  const formattedDate = (() => {
    const p = String(promisedDate || '').split('-');
    return p.length === 3 ? `${p[2]}/${p[1]}/${p[0]}` : promisedDate;
  })();

  const cfg = getSchoolConfig();
  return (
    `*${cfg.schoolName} — Fee Commitment Reminder*\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n` +
    `*${getParentGreeting()},*\n\n` +
    `This is a polite reminder regarding your committed fee payment date for your ward:\n\n` +
    `👤 *Student:* *${studentName}*${fatherLine}${idLine}\n` +
    `📅 *Committed Date:* *${formattedDate}* ${isOverdue ? '_(Overdue)_' : '_(Due Today)_'}\n` +
    `🤝 *Committed Amount:* *₹${fmtPromised}*\n` +
    `💰 *Total Pending Balance:* *₹${fmtDue}*\n\n` +
    `Kindly submit the committed amount today at the School Office or online via *Parent Portal → School Fees (UPI QR)*.\n\n` +
    `_(यदि आपने भुगतान कर दिया है, तो कृपया इस संदेश को अनदेखा करें। सहयोग के लिए धन्यवाद।)_\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n` +
    `_Warm Regards,_\n` +
    `*Accounts Department — ${cfg.schoolDisplayName}*`
  );
};

export const buildTeacherTaskWhatsappMessage = (params: {
  teacherName: string;
  taskTitle: string;
  dueLabel?: string;
  instructions?: string;
  isRevision?: boolean;
  revisionNote?: string;
  senderName?: string;
}): string => {
  const { teacherName, taskTitle, dueLabel, instructions, isRevision, revisionNote, senderName } = params;
  const dueLine = dueLabel ? `⏰ *अंतिम समय:* ${dueLabel}\n` : '';
  const instrLine = instructions ? `📋 *निर्देश:* ${instructions}\n` : '';
  const revLine =
    isRevision && revisionNote
      ? `⚠️ *सुधार हेतु टिप्पणी:* ${revisionNote}\n`
      : '';

  return (
    `*${getSchoolConfig().schoolName} — स्टाफ कार्य स्मरण (Reminder)*\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n` +
    `आदरणीय *${teacherName}*,\n\n` +
    `${
      isRevision
        ? 'आपके भेजे गए कार्य में सुधार के लिए पुनः भेजा गया है:'
        : 'स्कूल पोर्टल पर आपका यह कार्य अभी *लंबित (Pending)* है:'
    }\n\n` +
    `📌 *कार्य:* *${taskTitle}*\n` +
    dueLine +
    instrLine +
    revLine +
    `\nकृपया *Teacher Portal* खोलकर इसे आज ही पूरा करके *Submit* करें ताकि स्कूल का रिकॉर्ड व टाइमटेबल समय पर पूरा हो सके।\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n` +
    `_${senderName || 'प्रबंधक'} — ${getSchoolConfig().schoolDisplayName}_`
  );
};

export const buildStaffGroupPendingWhatsappMessage = (params: {
  taskTitle: string;
  dueLabel?: string;
  pendingTeacherNames: string[];
  senderName?: string;
}): string => {
  const { taskTitle, dueLabel, pendingTeacherNames, senderName } = params;
  const listLines = pendingTeacherNames
    .map((name, idx) => `${idx + 1}. *${name}*`)
    .join('\n');

  return (
    `*${getSchoolConfig().schoolName.toUpperCase()} — आवश्यक स्टाफ सूचना*\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n` +
    `सभी आदरणीय शिक्षक एवं स्टाफ ध्यान दें:\n\n` +
    `📌 *लंबित कार्य:* *${taskTitle}*\n` +
    (dueLabel ? `⏰ *अंतिम समय:* ${dueLabel}\n` : '') +
    `\n⏳ *निम्नलिखित स्टाफ का सबमिशन अभी बाकी है (${pendingTeacherNames.length}):*\n` +
    `${listLines}\n\n` +
    `कृपया *Teacher Portal* में लॉगिन करके इसे तुरंत पूरा कर दें।\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n` +
    `_${senderName || 'प्रबंधक'} — ${getSchoolConfig().schoolDisplayName}_`
  );
};


