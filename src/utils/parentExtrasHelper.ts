// Helpers & types for Parent Portal extras:
// - Student Leave Applications (छुट्टी की अर्ज़ी)
// - Parent Homework Acknowledgements (घर पर पूरा करवा दिया ✓)
// - Student Profile Correction Requests (सुधार अनुरोध)
// - Strictly Manager / School Office Contact Helper (NEVER teacher numbers!)

export type StudentLeaveStatus = 'Pending' | 'Approved' | 'Rejected';

export interface StudentLeaveRequest {
  id: string;
  studentId: string;
  studentName: string;
  className: string;
  parentMobile?: string;
  fromDate: string; // YYYY-MM-DD
  toDate: string;   // YYYY-MM-DD
  reason: string;
  status: StudentLeaveStatus;
  managerNote?: string;
  reviewedBy?: string;
  createdAt: string;
  updatedAt?: string;
}

export interface ParentHomeworkAck {
  key: string; // `${studentId}::${homeworkId}`
  studentId: string;
  homeworkId: string;
  subject?: string;
  acknowledged: boolean;
  acknowledgedAt: string;
}

export type ProfileCorrectionStatus = 'Pending' | 'Resolved' | 'Rejected';

export interface ProfileCorrectionRequest {
  id: string;
  studentId: string;
  studentName: string;
  className: string;
  parentMobile?: string;
  fieldName: string;
  currentValue: string;
  requestedValue: string;
  note?: string;
  status: ProfileCorrectionStatus;
  createdAt: string;
  updatedAt?: string;
}

const LEAVES_KEY = 'evs_parent_student_leaves_v1';
const HW_ACKS_KEY = 'evs_parent_homework_acks_v1';
const CORRECTIONS_KEY = 'evs_parent_profile_corrections_v1';

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {}
}

/**
 * Builds Call & WhatsApp links strictly for the Manager / School Office number.
 * Never pass any teacher phone number here.
 */
export function buildManagerContactLinks(schoolPhone?: string | null, messageText?: string) {
  const digits = String(schoolPhone || '').replace(/\D/g, '');
  if (digits.length < 10) return null;
  const last10 = digits.slice(-10);
  const encodedMsg = messageText ? `?text=${encodeURIComponent(messageText)}` : '';
  return {
    displayPhone: `+91 ${last10.slice(0, 5)} ${last10.slice(5)}`,
    telHref: `tel:+91${last10}`,
    whatsappHref: `https://wa.me/91${last10}${encodedMsg}`,
  };
}

// ---------- Student Leave Requests ----------
export function loadLocalStudentLeaves(): StudentLeaveRequest[] {
  const list = readJson<StudentLeaveRequest[]>(LEAVES_KEY, []);
  return Array.isArray(list) ? list : [];
}

export async function fetchStudentLeavesFromServer(studentId?: string): Promise<StudentLeaveRequest[]> {
  try {
    const qs = studentId ? `?studentId=${encodeURIComponent(studentId)}` : '';
    const res = await fetch(`/api/student-leaves${qs}`, {
      headers: { 'Cache-Control': 'no-cache' },
      signal: AbortSignal.timeout(7000),
    });
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data?.leaves)) {
        if (!studentId) writeJson(LEAVES_KEY, data.leaves);
        return data.leaves as StudentLeaveRequest[];
      }
    }
  } catch {}
  const local = loadLocalStudentLeaves();
  if (!studentId) return local;
  const sid = studentId.trim().toLowerCase();
  return local.filter((r) => String(r.studentId || '').trim().toLowerCase() === sid);
}

export async function submitStudentLeaveToServer(payload: {
  studentId: string;
  studentName: string;
  className: string;
  parentMobile?: string;
  fromDate: string;
  toDate: string;
  reason: string;
}): Promise<{ ok: boolean; leave?: StudentLeaveRequest; leaves?: StudentLeaveRequest[]; error?: string }> {
  try {
    const res = await fetch('/api/student-leaves', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data?.success && data?.leave) {
      const merged = [data.leave, ...loadLocalStudentLeaves().filter((r) => r.id !== data.leave.id)];
      writeJson(LEAVES_KEY, merged);
      return { ok: true, leave: data.leave, leaves: Array.isArray(data.leaves) ? data.leaves : merged };
    }
    return { ok: false, error: data?.error || 'Could not submit leave request.' };
  } catch {
    return { ok: false, error: 'Network error while sending leave request.' };
  }
}

// ---------- Parent Homework Acknowledgements ----------
export function buildHomeworkAckKey(studentId: string, homeworkId: string): string {
  return `${String(studentId || '').trim().toLowerCase()}::${String(homeworkId || '').trim()}`;
}

export function loadLocalHomeworkAcks(): Record<string, ParentHomeworkAck> {
  const map = readJson<Record<string, ParentHomeworkAck>>(HW_ACKS_KEY, {});
  return map && typeof map === 'object' && !Array.isArray(map) ? map : {};
}

export async function fetchHomeworkAcksFromServer(studentId?: string): Promise<Record<string, ParentHomeworkAck>> {
  try {
    const qs = studentId ? `?studentId=${encodeURIComponent(studentId)}` : '';
    const res = await fetch(`/api/homework-acks${qs}`, {
      headers: { 'Cache-Control': 'no-cache' },
      signal: AbortSignal.timeout(7000),
    });
    if (res.ok) {
      const data = await res.json();
      if (data?.acks && typeof data.acks === 'object') {
        const merged = { ...loadLocalHomeworkAcks(), ...(data.acks as Record<string, ParentHomeworkAck>) };
        writeJson(HW_ACKS_KEY, merged);
        return merged;
      }
    }
  } catch {}
  return loadLocalHomeworkAcks();
}

export async function toggleHomeworkAckOnServer(payload: {
  studentId: string;
  homeworkId: string;
  subject?: string;
  acknowledged: boolean;
}): Promise<{ ok: boolean; ack?: ParentHomeworkAck }> {
  const key = buildHomeworkAckKey(payload.studentId, payload.homeworkId);
  const optimistic: ParentHomeworkAck = {
    key,
    studentId: payload.studentId,
    homeworkId: payload.homeworkId,
    subject: payload.subject || '',
    acknowledged: payload.acknowledged,
    acknowledgedAt: new Date().toISOString(),
  };
  const current = loadLocalHomeworkAcks();
  writeJson(HW_ACKS_KEY, { ...current, [key]: optimistic });

  try {
    const res = await fetch('/api/homework-acks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data?.success && data?.ack) {
      const updated = { ...loadLocalHomeworkAcks(), [key]: data.ack as ParentHomeworkAck };
      writeJson(HW_ACKS_KEY, updated);
      return { ok: true, ack: data.ack as ParentHomeworkAck };
    }
  } catch {}
  return { ok: false, ack: optimistic };
}

// ---------- Profile Correction Requests ----------
export function loadLocalProfileCorrections(): ProfileCorrectionRequest[] {
  const list = readJson<ProfileCorrectionRequest[]>(CORRECTIONS_KEY, []);
  return Array.isArray(list) ? list : [];
}

export async function fetchProfileCorrectionsFromServer(studentId?: string): Promise<ProfileCorrectionRequest[]> {
  try {
    const qs = studentId ? `?studentId=${encodeURIComponent(studentId)}` : '';
    const res = await fetch(`/api/profile-corrections${qs}`, {
      headers: { 'Cache-Control': 'no-cache' },
      signal: AbortSignal.timeout(7000),
    });
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data?.requests)) {
        if (!studentId) writeJson(CORRECTIONS_KEY, data.requests);
        return data.requests as ProfileCorrectionRequest[];
      }
    }
  } catch {}
  const local = loadLocalProfileCorrections();
  if (!studentId) return local;
  const sid = studentId.trim().toLowerCase();
  return local.filter((r) => String(r.studentId || '').trim().toLowerCase() === sid);
}

export async function submitProfileCorrectionToServer(payload: {
  studentId: string;
  studentName: string;
  className: string;
  parentMobile?: string;
  fieldName: string;
  currentValue: string;
  requestedValue: string;
  note?: string;
}): Promise<{ ok: boolean; request?: ProfileCorrectionRequest; requests?: ProfileCorrectionRequest[]; error?: string }> {
  try {
    const res = await fetch('/api/profile-corrections', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data?.success && data?.request) {
      const merged = [data.request, ...loadLocalProfileCorrections().filter((r) => r.id !== data.request.id)];
      writeJson(CORRECTIONS_KEY, merged);
      return { ok: true, request: data.request, requests: Array.isArray(data.requests) ? data.requests : merged };
    }
    return { ok: false, error: data?.error || 'Could not submit correction request.' };
  } catch {
    return { ok: false, error: 'Network error while sending correction request.' };
  }
}
