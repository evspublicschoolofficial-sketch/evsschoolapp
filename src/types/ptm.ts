export type PtmRsvpStatus = 'pending' | 'going' | 'unavailable';
export type PtmAttendanceStatus = 'pending' | 'attended' | 'absent';
export type PtmAttendeeType = '' | 'Father' | 'Mother' | 'Guardian' | 'Other';

export interface PtmSession {
  id: string;
  title: string;
  date: string; // YYYY-MM-DD
  startTime: string; // HH:MM
  endTime: string; // HH:MM
  venue: string;
  targetClass: string; // 'All' or specific class name
  showDues: boolean;
  slotMinutes: number; // 0 = no slots, else 15/20/30
  notes: string;
  status: 'upcoming' | 'completed' | 'cancelled';
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface PtmRecord {
  key: string; // `${sessionId}__${studentId}`
  sessionId: string;
  studentId: string;
  studentName: string;
  className: string;
  parentMobile?: string;
  rsvpStatus: PtmRsvpStatus;
  preferredSlot: string;
  attendanceStatus: PtmAttendanceStatus;
  attendee: PtmAttendeeType;
  note: string;
  followUpDate: string; // YYYY-MM-DD or ''
  updatedBy: string;
  updatedAt: string;
}

export interface ProspectusRulesConfig {
  summerTiming: string;
  winterTiming: string;
  feeDueDay: string;
  tcNoticeDays: string;
  transportNoticeDays: string;
  minAttendancePct: string;
  customNotesHi: string;
  customNotesEn: string;
  updatedBy?: string;
  updatedAt?: string;
}

export const DEFAULT_PROSPECTUS_RULES: ProspectusRulesConfig = {
  summerTiming: '08:00 AM – 01:30 PM',
  winterTiming: '09:00 AM – 02:30 PM',
  feeDueDay: '10',
  tcNoticeDays: '15',
  transportNoticeDays: '30',
  minAttendancePct: '75',
  customNotesHi: '',
  customNotesEn: '',
};

export const PTM_QUICK_REMARKS: Array<{ hi: string; en: string }> = [
  { hi: 'पढ़ाई व व्यवहार संतोषजनक है।', en: 'Academics and behavior are satisfactory.' },
  { hi: 'गणित में अतिरिक्त अभ्यास की आवश्यकता है।', en: 'Needs extra practice in Mathematics.' },
  { hi: 'लिखावट व साफ़-सफ़ाई पर ध्यान दें।', en: 'Needs improvement in handwriting and neatness.' },
  { hi: 'प्रतिदिन गृहकार्य समय पर पूरा करवाएँ।', en: 'Please ensure daily homework is completed on time.' },
  { hi: 'नियमित उपस्थिति बनाए रखें।', en: 'Please maintain regular school attendance.' },
  { hi: 'पढ़ने (Reading) का रोज़ 15 मिनट अभ्यास करवाएँ।', en: 'Practice reading for 15 minutes daily at home.' },
];

export function generatePtmTimeSlots(
  startTime: string,
  endTime: string,
  slotMinutes: number
): string[] {
  if (!slotMinutes || slotMinutes < 10) return [];
  const parse = (t: string) => {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(t || '').trim());
    if (!m) return -1;
    return Number(m[1]) * 60 + Number(m[2]);
  };
  const fmt = (mins: number) => {
    const h24 = Math.floor(mins / 60) % 24;
    const mm = mins % 60;
    const ampm = h24 >= 12 ? 'PM' : 'AM';
    const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
    return `${h12}:${String(mm).padStart(2, '0')} ${ampm}`;
  };
  const s = parse(startTime);
  const e = parse(endTime);
  if (s < 0 || e <= s || e - s > 12 * 60) return [];
  const slots: string[] = [];
  for (let t = s; t + slotMinutes <= e && slots.length < 24; t += slotMinutes) {
    slots.push(`${fmt(t)} – ${fmt(t + slotMinutes)}`);
  }
  return slots;
}

export function formatPtmDateDisplay(dateStr: string, lang: 'en' | 'hi' = 'hi'): string {
  if (!dateStr) return '-';
  const d = new Date(`${dateStr}T00:00:00`);
  if (Number.isNaN(d.getTime())) return dateStr;
  return d.toLocaleDateString(lang === 'en' ? 'en-IN' : 'hi-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

export function formatTime12h(hhmm: string): string {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || '').trim());
  if (!m) return hhmm || '-';
  const h = Number(m[1]);
  const ampm = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${m[2]} ${ampm}`;
}

export function cleanIndianPhone(raw?: string): string {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length === 10) return `91${digits}`;
  if (digits.length === 12 && digits.startsWith('91')) return digits;
  return digits.length >= 10 ? `91${digits.slice(-10)}` : '';
}

export function buildPtmInviteWhatsAppUrl(
  schoolName: string,
  session: PtmSession,
  parentPhone?: string
): string {
  const classLabel = session.targetClass === 'All' ? 'सभी कक्षाएँ' : session.targetClass;
  const text =
    `*${schoolName} — PTM आमंत्रण*\n\n` +
    `आदरणीय अभिभावक,\n` +
    `आपसे निवेदन है कि बच्चे की पढ़ाई और प्रगति पर चर्चा के लिए *${session.title}* में अवश्य पधारें:\n\n` +
    `📅 तारीख़: ${formatPtmDateDisplay(session.date, 'hi')}\n` +
    `⏰ समय: ${formatTime12h(session.startTime)} से ${formatTime12h(session.endTime)}\n` +
    `🏫 कक्षा: ${classLabel}\n` +
    (session.venue ? `📍 स्थान: ${session.venue}\n` : '') +
    (session.notes ? `📝 विशेष: ${session.notes}\n` : '') +
    `\nकृपया स्कूल ऐप में लॉगिन कर अपनी उपस्थिति (RSVP) दर्ज करें। धन्यवाद!`;
  const phone = cleanIndianPhone(parentPhone);
  return phone
    ? `https://wa.me/${phone}?text=${encodeURIComponent(text)}`
    : `https://wa.me/?text=${encodeURIComponent(text)}`;
}

export function buildPtmAbsentFollowUpUrl(
  schoolName: string,
  session: PtmSession,
  studentName: string,
  className: string,
  parentPhone?: string
): string {
  const text =
    `*${schoolName} — PTM फॉलो-अप*\n\n` +
    `आदरणीय अभिभावक,\n` +
    `${formatPtmDateDisplay(session.date, 'hi')} को आयोजित *${session.title}* में *${studentName}* (${className}) के संबंध में आपकी उपस्थिति दर्ज नहीं हो पाई।\n\n` +
    `कृपया अपनी सुविधानुसार किसी कार्यदिवस में विद्यालय ऑफिस या कक्षा अध्यापक से मिलकर बच्चे की प्रगति पर चर्चा करें। धन्यवाद!`;
  const phone = cleanIndianPhone(parentPhone);
  return phone
    ? `https://wa.me/${phone}?text=${encodeURIComponent(text)}`
    : `https://wa.me/?text=${encodeURIComponent(text)}`;
}

export function exportPtmCsvWithBom(
  session: PtmSession,
  rows: Array<{
    studentId: string;
    studentName: string;
    className: string;
    parentMobile: string;
    rsvpStatus: string;
    preferredSlot: string;
    attendanceStatus: string;
    attendee: string;
    note: string;
    followUpDate: string;
  }>
): void {
  const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const headers = [
    'Student ID',
    'Student Name',
    'Class',
    'Parent Mobile',
    'RSVP',
    'Time Slot',
    'PTM Attendance',
    'Attendee',
    'Teacher Note',
    'Follow-up Date',
  ];
  const lines = [
    headers.map(esc).join(','),
    ...rows.map((r) =>
      [
        r.studentId,
        r.studentName,
        r.className,
        r.parentMobile,
        r.rsvpStatus,
        r.preferredSlot,
        r.attendanceStatus,
        r.attendee,
        r.note,
        r.followUpDate,
      ]
        .map(esc)
        .join(',')
    ),
  ];
  const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `PTM_Register_${session.date}_${(session.targetClass || 'All').replace(/\s+/g, '_')}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
