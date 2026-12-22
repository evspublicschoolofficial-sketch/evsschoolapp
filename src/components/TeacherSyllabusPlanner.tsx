import React, { useState, useEffect, useMemo } from 'react';
import { getLocalDateYMD, getLocalTimestamp } from '../utils/localTime';
import { SchoolUser, SyllabusTopicRecord } from '../types';
import { ACADEMIC_MONTHS, formatAcademicMonthLabel, getDefaultAcademicMonth } from '../utils/teacherPerformanceEngine';
import { getAppsScriptUrl } from '../utils/busTrackingService';
import { directGetFromSheet, dualSyncWriteToSheet } from '../utils/sheetDirectSync';
import {
  ACADEMICS_UPDATED_EVENT,
  isClassDisabledForSchool,
  loadLocalAcademicsConfig,
} from '../utils/academicsHelper';
import { useLanguage } from '../contexts/LanguageContext';

const SCHOOL_SYLLABUS_CLASSES = [
  'Play',
  'Nursery (M1)',
  'LKG (M2)',
  'UKG (M3)',
  'Class 1',
  'Class 2',
  'Class 3',
  'Class 4',
  'Class 5',
  'Class 6',
  'Class 7',
  'Class 8',
];

interface TeacherSyllabusPlannerProps {
  currentUser?: SchoolUser | null;
  allTeachers?: SchoolUser[];
  isManager?: boolean;
  onClose?: () => void;
  onSyllabusUpdated?: (topics: SyllabusTopicRecord[]) => void;
  disabledClassKeys?: string[];
}

const STORAGE_KEY = 'evs_syllabus_planner_records_v1';

export const DEFAULT_SEED_SYLLABUS_TOPICS: SyllabusTopicRecord[] = [
  {
    id: 'syl_2026_09_sunita_1',
    teacher_id: 'teacher_sunita',
    teacher_name: 'सुनीता शर्मा (Sunita Sharma)',
    class_name: 'Class 5',
    subject: 'गणित (Mathematics)',
    month: '2026-09',
    week_number: 1,
    week_label: 'सप्ताह 1 (1 से 7 सितंबर)',
    chapter_title: 'Chapter 4: भिन्न (Fractions)',
    topic_description: 'अभ्यास 4.1: सम और विषम भिन्नों की पहचान व चित्र निरूपण',
    planned_date: '2026-09-02',
    target_completion_date: '2026-09-07',
    completed_date: '2026-09-06',
    status: 'Completed',
    created_at: '2026-09-01',
  },
  {
    id: 'syl_2026_09_sunita_2',
    teacher_id: 'teacher_sunita',
    teacher_name: 'सुनीता शर्मा (Sunita Sharma)',
    class_name: 'Class 5',
    subject: 'गणित (Mathematics)',
    month: '2026-09',
    week_number: 2,
    week_label: 'सप्ताह 2 (8 से 14 सितंबर)',
    chapter_title: 'Chapter 4: भिन्न (Fractions)',
    topic_description: 'अभ्यास 4.2 व 4.3: समान हर वाले भिन्नों का जोड़ व घटाव',
    planned_date: '2026-09-09',
    target_completion_date: '2026-09-14',
    completed_date: '2026-09-13',
    status: 'Completed',
    created_at: '2026-09-08',
  },
  {
    id: 'syl_2026_09_sunita_3',
    teacher_id: 'teacher_sunita',
    teacher_name: 'सुनीता शर्मा (Sunita Sharma)',
    class_name: 'Class 5',
    subject: 'गणित (Mathematics)',
    month: '2026-09',
    week_number: 3,
    week_label: 'सप्ताह 3 (15 से 21 सितंबर)',
    chapter_title: 'Chapter 5: दशमलव संख्याएं (Decimals)',
    topic_description: 'अभ्यास 5.1: दशमलव का स्थानीय मान व सामान्य भिन्न में बदलना',
    planned_date: '2026-09-16',
    target_completion_date: '2026-09-21',
    completed_date: '2026-09-20',
    status: 'Completed',
    created_at: '2026-09-15',
  },
  {
    id: 'syl_2026_09_sunita_4',
    teacher_id: 'teacher_sunita',
    teacher_name: 'सुनीता शर्मा (Sunita Sharma)',
    class_name: 'Class 5',
    subject: 'गणित (Mathematics)',
    month: '2026-09',
    week_number: 4,
    week_label: 'सप्ताह 4 (22 से 30 सितंबर)',
    chapter_title: 'Chapter 5: दशमलव संख्याएं (Decimals)',
    topic_description: 'अभ्यास 5.2: दैनिक जीवन में दशमलव का प्रयोग व यूनिट टेस्ट अभ्यास',
    planned_date: '2026-09-23',
    target_completion_date: '2026-09-28',
    status: 'Completed',
    completed_date: '2026-09-27',
    created_at: '2026-09-22',
  },
];

export const loadLocalSyllabusTopics = (): SyllabusTopicRecord[] => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch {}
  return DEFAULT_SEED_SYLLABUS_TOPICS;
};

export const saveLocalSyllabusTopics = (topics: SyllabusTopicRecord[]) => {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(topics));
  } catch {}
};

export const TeacherSyllabusPlanner: React.FC<TeacherSyllabusPlannerProps> = ({
  currentUser,
  allTeachers = [],
  isManager = false,
  onClose,
  onSyllabusUpdated,
  disabledClassKeys,
}) => {
  const { isEn } = useLanguage();
  const [localDisabledKeys, setLocalDisabledKeys] = useState<string[]>(
    () => loadLocalAcademicsConfig().disabledClassKeys || []
  );

  useEffect(() => {
    const onUpdated = () => {
      setLocalDisabledKeys(loadLocalAcademicsConfig().disabledClassKeys || []);
    };
    window.addEventListener(ACADEMICS_UPDATED_EVENT, onUpdated as EventListener);
    return () => window.removeEventListener(ACADEMICS_UPDATED_EVENT, onUpdated as EventListener);
  }, []);

  const effectiveDisabledKeys = disabledClassKeys !== undefined ? disabledClassKeys : localDisabledKeys;

  const syllabusClassOptions = useMemo(() => {
    return SCHOOL_SYLLABUS_CLASSES.filter(
      (cls) => !isClassDisabledForSchool(cls, effectiveDisabledKeys)
    );
  }, [effectiveDisabledKeys]);

  const [topics, setTopics] = useState<SyllabusTopicRecord[]>(() => loadLocalSyllabusTopics());
  const [selectedMonth, setSelectedMonth] = useState<string>(() => getDefaultAcademicMonth());
  const [selectedWeek, setSelectedWeek] = useState<number>(0); // 0 = All Weeks
  const [selectedTeacherId, setSelectedTeacherId] = useState<string>(
    currentUser?.User_ID || currentUser?.Username || allTeachers[0]?.User_ID || 'teacher_sunita'
  );
  const [filterStatus, setFilterStatus] = useState<'all' | 'Completed' | 'In_Progress' | 'Pending'>('all');
  const [syncStatus, setSyncStatus] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [showAddModal, setShowAddModal] = useState<boolean>(false);

  // Form State for Adding / Editing Topic Goal
  const [formChapter, setFormChapter] = useState<string>('');
  const [formTopic, setFormTopic] = useState<string>('');
  const [formClass, setFormClass] = useState<string>(currentUser?.Assigned_Class || 'Class 5');
  const [formSubject, setFormSubject] = useState<string>(isEn ? 'Mathematics' : 'गणित');
  const [formWeekNumber, setFormWeekNumber] = useState<number>(1);
  const [formPlannedDate, setFormPlannedDate] = useState<string>(getLocalDateYMD());
  const [formTargetDate, setFormTargetDate] = useState<string>(getLocalDateYMD());
  const [editingTopicId, setEditingTopicId] = useState<string | null>(null);

  const [isRefreshingSheet, setIsRefreshingSheet] = useState<boolean>(false);

  // Keep selectedTeacherId synced when currentUser or allTeachers updates
  useEffect(() => {
    if (!isManager && (currentUser?.User_ID || currentUser?.Username)) {
      setSelectedTeacherId(currentUser.User_ID || currentUser.Username);
      if (currentUser.Assigned_Class) setFormClass(currentUser.Assigned_Class);
    } else if (isManager && allTeachers.length > 0) {
      const validSelection = allTeachers.some(
        (t) => String(t.User_ID || '').trim() === String(selectedTeacherId || '').trim() ||
               String(t.Username || '').trim() === String(selectedTeacherId || '').trim()
      );
      if (!selectedTeacherId || !validSelection) {
        const firstId = allTeachers[0].User_ID || allTeachers[0].Username || '';
        if (firstId) setSelectedTeacherId(firstId);
      }
    }
  }, [isManager, currentUser?.User_ID, currentUser?.Username, currentUser?.Assigned_Class, allTeachers, selectedTeacherId]);

  const handleSyncSyllabusFromSheet = async (showBanner = true) => {
    setIsRefreshingSheet(true);
    if (showBanner) {
      setSyncStatus(
        isEn
          ? '🔄 Syncing 2-way with Google Sheet "Syllabus_Tracker"...'
          : '🔄 Google Sheet "Syllabus_Tracker" से 2-Way सिंक हो रहा है...'
      );
    }
    try {
      const activeUrl = getAppsScriptUrl();
      const demoSeedIds = new Set(['syl_2026_09_sunita_1', 'syl_2026_09_sunita_2', 'syl_2026_09_sunita_3', 'syl_2026_09_sunita_4']);
      const localTopics = topics.filter((t) => t && t.topic_description && !demoSeedIds.has(String(t.id)));

      const directExisting = await directGetFromSheet('getSyllabusTracker', activeUrl);
      if (!directExisting.ok) {
        if (showBanner) {
          setSyncStatus(
            isEn
              ? `⚠️ Could not connect to Google Sheet: ${directExisting.error || 'Check Apps Script'}`
              : `⚠️ Google Sheet से कनेक्ट नहीं हो सका: ${directExisting.error || 'Apps Script जांचें'}`
          );
          setTimeout(() => setSyncStatus(null), 6000);
        }
        setIsRefreshingSheet(false);
        return;
      }

      const sheetRaw: any[] = Array.isArray(directExisting.json)
        ? directExisting.json
        : Array.isArray(directExisting.json?.topics)
        ? directExisting.json.topics
        : [];
      const sheetIds = new Set(
        sheetRaw.filter((r) => r && !Array.isArray(r)).map((r) => String(r.id || '').trim()).filter(Boolean)
      );

      // Merge any server-cached topics if present
      let candidateTopics = [...localTopics];
      try {
        const srvRes = await fetch('/api/syllabus-tracker', {
          headers: { 'x-apps-script-url': activeUrl },
          signal: AbortSignal.timeout(6000),
        });
        if (srvRes.ok && (srvRes.headers.get('content-type') || '').includes('application/json')) {
          const srvArr = await srvRes.json();
          if (Array.isArray(srvArr)) {
            for (const s of srvArr) {
              if (!s || !s.topic_description || demoSeedIds.has(String(s.id))) continue;
              if (!candidateTopics.some((c) => c.id === s.id)) candidateTopics.push(s);
            }
          }
        }
      } catch {}

      const toPush = candidateTopics.filter((t) => !sheetIds.has(String(t.id).trim()));
      let pushed = 0;
      let failed = 0;
      let lastError = '';

      for (let i = 0; i < toPush.length; i++) {
        const top = toPush[i];
        if (showBanner) {
          setSyncStatus(
            isEn
              ? `🔄 Sending to Google Sheet... (${i + 1}/${toPush.length})`
              : `🔄 Google Sheet में भेजा जा रहा है... (${i + 1}/${toPush.length})`
          );
        }
        const wr = await dualSyncWriteToSheet({
          apiPath: '/api/syllabus-tracker',
          method: 'POST',
          apiBody: top,
          directPayload: { action: 'saveSyllabusTopic', topic: JSON.stringify(top), ...top },
          overrideUrl: activeUrl,
        });
        if (wr.sheetSynced) {
          pushed++;
        } else {
          failed++;
          if (!lastError && wr.sheetError) lastError = wr.sheetError;
        }
      }

      // Refresh truth from server/sheet
      let refreshed: SyllabusTopicRecord[] = [];
      try {
        const srvRefresh = await fetch('/api/syllabus-tracker?refresh=1', {
          headers: { 'x-apps-script-url': activeUrl },
          signal: AbortSignal.timeout(8000),
        });
        if (srvRefresh.ok && (srvRefresh.headers.get('content-type') || '').includes('application/json')) {
          const arr = await srvRefresh.json();
          if (Array.isArray(arr) && arr.length > 0) refreshed = arr;
        }
      } catch {}

      if (refreshed.length === 0) {
        const rePull = await directGetFromSheet('getSyllabusTracker', activeUrl);
        if (rePull.ok) {
          const reArr = Array.isArray(rePull.json) ? rePull.json : Array.isArray(rePull.json?.topics) ? rePull.json.topics : [];
          if (reArr.length > 0) refreshed = reArr;
        }
      }

      if (refreshed.length > 0) {
        setTopics(refreshed);
        saveLocalSyllabusTopics(refreshed);
        if (onSyllabusUpdated) onSyllabusUpdated(refreshed);
      }

      const sheetCount = Math.max(sheetIds.size + pushed, refreshed.length);
      if (showBanner) {
        if (failed > 0) {
          setSyncStatus(
            isEn
              ? `⚠️ ${pushed} topics synced to Sheet, ${failed} failed: ${lastError || 'Check Code.gs'}`
              : `⚠️ ${pushed} टॉपिक Sheet में गए, पर ${failed} में त्रुटि: ${lastError || 'Code.gs जांचें'}`
          );
          setTimeout(() => setSyncStatus(null), 9000);
        } else if (pushed > 0) {
          setSyncStatus(
            isEn
              ? `✅ 2-Way sync complete! ${pushed} pending topics saved to Google Sheet "Syllabus_Tracker".`
              : `✅ 2-Way सिंक पूर्ण! ${pushed} लंबित टॉपिक Google Sheet "Syllabus_Tracker" में सुरक्षित हो गए!`
          );
          setTimeout(() => setSyncStatus(null), 5000);
        } else if (sheetCount > 0) {
          setSyncStatus(
            isEn
              ? `🔄 All ${sheetCount} topics are synced with Google Sheet "Syllabus_Tracker".`
              : `🔄 Google Sheet "Syllabus_Tracker" से सभी ${sheetCount} टॉपिक सिंक हो चुके हैं!`
          );
          setTimeout(() => setSyncStatus(null), 3500);
        } else {
          setSyncStatus(
            isEn
              ? '🔄 Google Sheet connected! No topics yet — click "+ Add Weekly Goal".'
              : '🔄 Google Sheet कनेक्टेड है! अभी कोई नया टॉपिक नहीं है — "+ नया वीकली लक्ष्य जोड़ें"।'
          );
          setTimeout(() => setSyncStatus(null), 4000);
        }
      }
    } catch {
      if (showBanner) {
        setSyncStatus(
          isEn
            ? '⚠️ Network error: Could not sync with Google Sheet'
            : '⚠️ नेटवर्क त्रुटि: Google Sheet से सिंक नहीं हो सका'
        );
        setTimeout(() => setSyncStatus(null), 5000);
      }
    }
    setIsRefreshingSheet(false);
  };

  // Fetch fresh topics from API + Sheet on mount & listen for cross-tab live updates
  useEffect(() => {
    const fetchLiveTopics = async () => {
      const activeUrl = getAppsScriptUrl();
      try {
        const res = await fetch('/api/syllabus-tracker?refresh=1', {
          headers: { 'x-apps-script-url': activeUrl },
          signal: AbortSignal.timeout(10000),
        });
        if (res.ok && (res.headers.get('content-type') || '').includes('application/json')) {
          const data = await res.json();
          if (Array.isArray(data) && data.length > 0) {
            setTopics(data);
            saveLocalSyllabusTopics(data);
            if (onSyllabusUpdated) onSyllabusUpdated(data);
            return;
          }
        }
      } catch {}

      try {
        const direct = await directGetFromSheet('getSyllabusTracker', activeUrl);
        if (direct.ok) {
          const rows = Array.isArray(direct.json)
            ? direct.json
            : Array.isArray(direct.json?.topics)
            ? direct.json.topics
            : [];
          if (rows.length > 0) {
            setTopics(rows);
            saveLocalSyllabusTopics(rows);
            if (onSyllabusUpdated) onSyllabusUpdated(rows);
          }
        }
      } catch {}
    };
    fetchLiveTopics();

    const onStorage = (ev: StorageEvent) => {
      if (ev.key === STORAGE_KEY) {
        try {
          const parsed = ev.newValue ? JSON.parse(ev.newValue) : null;
          if (Array.isArray(parsed) && parsed.length > 0) {
            setTopics(parsed);
            if (onSyllabusUpdated) onSyllabusUpdated(parsed);
          }
        } catch {}
      }
    };
    window.addEventListener('storage', onStorage);

    let ws: WebSocket | null = null;
    try {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      ws = new WebSocket(`${proto}//${window.location.host}/ws/location`);
      ws.onmessage = (evt) => {
        try {
          const msg = JSON.parse(evt.data);
          if (msg?.type === 'APP_DATA_UPDATED' && msg.entity === 'syllabus_tracker') {
            fetchLiveTopics();
          }
        } catch {}
      };
    } catch {}

    return () => {
      window.removeEventListener('storage', onStorage);
      if (ws) {
        try { ws.close(); } catch {}
      }
    };
  }, []);

  const targetTeacherObj = useMemo(() => {
    if (!isManager && currentUser) return currentUser;
    return allTeachers.find(
      (t) => String(t.User_ID || '').trim() === String(selectedTeacherId || '').trim() ||
             String(t.Username || '').trim() === String(selectedTeacherId || '').trim()
    ) || currentUser;
  }, [isManager, currentUser, allTeachers, selectedTeacherId]);

  const matchesActiveTeacher = (topic: SyllabusTopicRecord): boolean => {
    const tId = String(topic.teacher_id || '').trim().toLowerCase();
    const activeId = String((!isManager ? (currentUser?.User_ID || currentUser?.Username) : selectedTeacherId) || '').trim().toLowerCase();
    const activeUname = String(targetTeacherObj?.Username || '').trim().toLowerCase();
    const activeName = String(targetTeacherObj?.Name || '').trim().toLowerCase();
    const topicName = String(topic.teacher_name || '').trim().toLowerCase();

    if (activeId && tId === activeId) return true;
    if (activeUname && tId === activeUname) return true;
    if (activeName && topicName && topicName === activeName) return true;
    return false;
  };

  // Filtered Topics for current teacher and month
  const activeTeacherTopics = useMemo(() => {
    return topics.filter((t) => {
      const matchTeacher = isManager ? (selectedTeacherId ? matchesActiveTeacher(t) : true) : matchesActiveTeacher(t);
      const matchMonth = String(t.month || '').slice(0, 7) === selectedMonth;
      const matchWeek = selectedWeek === 0 || Number(t.week_number) === selectedWeek;
      const matchStatus = filterStatus === 'all' || t.status === filterStatus;
      return matchTeacher && matchMonth && matchWeek && matchStatus;
    });
  }, [topics, isManager, selectedTeacherId, currentUser, targetTeacherObj, selectedMonth, selectedWeek, filterStatus]);

  // Overall Monthly Metrics for Selected Teacher
  const monthlyMetrics = useMemo(() => {
    const teacherMonthTopics = topics.filter(
      (t) => matchesActiveTeacher(t) && String(t.month || '').slice(0, 7) === selectedMonth
    );
    const totalPlanned = teacherMonthTopics.length;
    const completed = teacherMonthTopics.filter((t) => t.status === 'Completed').length;
    const inProgress = teacherMonthTopics.filter((t) => t.status === 'In_Progress').length;
    const pending = teacherMonthTopics.filter((t) => t.status === 'Pending').length;

    const completionPercent = totalPlanned > 0 ? Math.round((completed / totalPlanned) * 100) : 0;
    // Score out of 30 points
    const syllabusScore = totalPlanned > 0 ? Math.min(30, Math.round(((completed / totalPlanned) * 30) * 10) / 10) : 0;

    return {
      totalPlanned,
      completed,
      inProgress,
      pending,
      completionPercent,
      syllabusScore,
    };
  }, [topics, isManager, selectedTeacherId, currentUser, targetTeacherObj, selectedMonth]);

  // Toggle status with 1-click
  const handleToggleStatus = async (topicId: string, nextStatus: 'Pending' | 'In_Progress' | 'Completed') => {
    const updated = topics.map((t) => {
      if (t.id === topicId) {
        return {
          ...t,
          status: nextStatus,
          completed_date: nextStatus === 'Completed' ? getLocalDateYMD() : undefined,
          timestamp: getLocalTimestamp(),
        };
      }
      return t;
    });
    setTopics(updated);
    saveLocalSyllabusTopics(updated);
    if (onSyllabusUpdated) onSyllabusUpdated(updated);

    const changedItem = updated.find((t) => t.id === topicId);
    if (changedItem) {
      const activeUrl = getAppsScriptUrl();
      const wr = await dualSyncWriteToSheet({
        apiPath: '/api/syllabus-tracker',
        method: 'POST',
        apiBody: changedItem,
        directPayload: {
          action: 'saveSyllabusTopic',
          topic: JSON.stringify(changedItem),
          ...changedItem,
        },
        overrideUrl: activeUrl,
      });
      if (!wr.sheetSynced) {
        setSyncStatus(
          isEn
            ? `⚠️ Updated locally, but failed to sync to Google Sheet: ${wr.sheetError || 'Check Apps Script'}`
            : `⚠️ स्थिति ऐप में बदली, पर Google Sheet में नहीं: ${wr.sheetError || 'Apps Script जांचें'}`
        );
        setTimeout(() => setSyncStatus(null), 7000);
      } else {
        setSyncStatus(
          isEn
            ? `Status updated: ${nextStatus === 'Completed' ? '✅ Completed (Synced to Google Sheet)' : nextStatus === 'In_Progress' ? '🔄 In Progress' : '⏳ Pending'}`
            : `स्थिति अपडेट: ${nextStatus === 'Completed' ? '✅ पूर्ण (Google Sheet सिंक्ड)' : nextStatus === 'In_Progress' ? '🔄 प्रगति पर' : '⏳ लंबित'}`
        );
        setTimeout(() => setSyncStatus(null), 3000);
      }
    }
  };

  // Add / Edit Topic Goal Submit
  const handleSaveTopicGoal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formChapter.trim() || !formTopic.trim()) return;

    setIsSubmitting(true);
    const teacherObj = targetTeacherObj || allTeachers.find((t) => t.User_ID === selectedTeacherId) || currentUser;
    const teacherName = teacherObj?.Name || teacherObj?.Username || (isEn ? 'Teacher' : 'शिक्षक');
    const resolvedTeacherId = (!isManager && (currentUser?.User_ID || currentUser?.Username))
      ? (currentUser.User_ID || currentUser.Username)
      : (teacherObj?.User_ID || teacherObj?.Username || selectedTeacherId);
    const existingItem = editingTopicId ? topics.find((t) => t.id === editingTopicId) : null;

    const newRecord: SyllabusTopicRecord = {
      id: editingTopicId || `syl_${selectedMonth.replace('-', '_')}_${resolvedTeacherId}_${Date.now()}`,
      teacher_id: resolvedTeacherId,
      teacher_name: teacherName,
      class_name: formClass,
      subject: formSubject,
      month: selectedMonth,
      week_number: formWeekNumber,
      week_label: isEn ? `Week ${formWeekNumber}` : `सप्ताह ${formWeekNumber}`,
      chapter_title: formChapter.trim(),
      topic_description: formTopic.trim(),
      planned_date: formPlannedDate,
      target_completion_date: formTargetDate,
      status: existingItem?.status || 'Pending',
      completed_date: existingItem?.completed_date,
      created_at: existingItem?.created_at || getLocalDateYMD(),
      timestamp: getLocalTimestamp(),
    };

    let updatedList: SyllabusTopicRecord[];
    if (editingTopicId) {
      updatedList = topics.map((t) => (t.id === editingTopicId ? { ...t, ...newRecord } : t));
    } else {
      updatedList = [newRecord, ...topics];
    }

    setTopics(updatedList);
    saveLocalSyllabusTopics(updatedList);
    if (onSyllabusUpdated) onSyllabusUpdated(updatedList);

    const activeUrl = getAppsScriptUrl();
    const wr = await dualSyncWriteToSheet({
      apiPath: '/api/syllabus-tracker',
      method: 'POST',
      apiBody: newRecord,
      directPayload: {
        action: 'saveSyllabusTopic',
        topic: JSON.stringify(newRecord),
        ...newRecord,
      },
      overrideUrl: activeUrl,
    });
    if (!wr.sheetSynced) {
      setSyncStatus(
        isEn
          ? `⚠️ Goal added locally, but not synced to Google Sheet (${wr.sheetError || 'Check Apps Script'})`
          : `⚠️ लक्ष्य ऐप में जुड़ा, लेकिन Google Sheet में नहीं गया (${wr.sheetError || 'Apps Script जांचें'})`
      );
      setTimeout(() => setSyncStatus(null), 8000);
    } else {
      setSyncStatus(
        isEn
          ? '✅ Weekly syllabus goal saved to Google Sheet "Syllabus_Tracker"!'
          : '✅ साप्ताहिक पाठ्यक्रम लक्ष्य Google Sheet "Syllabus_Tracker" में सुरक्षित!'
      );
      setTimeout(() => setSyncStatus(null), 4000);
    }

    // Reset Form
    setFormChapter('');
    setFormTopic('');
    setEditingTopicId(null);
    setShowAddModal(false);
    setIsSubmitting(false);
  };

  // Delete topic
  const handleDeleteTopic = async (id: string) => {
    if (!confirm(isEn ? 'Are you sure you want to delete this syllabus goal?' : 'क्या आप इस पाठ्यक्रम लक्ष्य को हटाना चाहते हैं?')) return;
    const filtered = topics.filter((t) => t.id !== id);
    setTopics(filtered);
    saveLocalSyllabusTopics(filtered);
    if (onSyllabusUpdated) onSyllabusUpdated(filtered);

    const activeUrl = getAppsScriptUrl();
    const wr = await dualSyncWriteToSheet({
      apiPath: `/api/syllabus-tracker/${id}`,
      method: 'DELETE',
      directPayload: { action: 'deleteSyllabusTopic', id },
      overrideUrl: activeUrl,
    });
    if (!wr.sheetSynced) {
      setSyncStatus(
        isEn
          ? `⚠️ Deleted locally, but not from Google Sheet: ${wr.sheetError || 'Check Apps Script'}`
          : `⚠️ लक्ष्य ऐप से हटा, पर Google Sheet से नहीं: ${wr.sheetError || 'Apps Script जांचें'}`
      );
      setTimeout(() => setSyncStatus(null), 7000);
    } else {
      setSyncStatus(
        isEn
          ? '✅ Deleted from both app and Google Sheet'
          : '✅ लक्ष्य ऐप व Google Sheet दोनों से हटा दिया गया'
      );
      setTimeout(() => setSyncStatus(null), 3000);
    }
  };

  return (
    <div className="bg-white rounded-3xl border border-slate-200 shadow-sm p-4 sm:p-6 space-y-6 animate-fadeIn">
      {/* 1. Header with Title & Action Button */}
      <div className="bg-gradient-to-r from-[#0c2340] via-[#163a6f] to-[#0c2340] text-white p-5 sm:p-6 rounded-2xl shadow-md">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <span className="px-2.5 py-0.5 rounded-full bg-amber-400/20 text-amber-300 font-black text-[10px] tracking-wider uppercase border border-amber-400/30">
                {isEn ? '📚 Parameter 1 • Weight 30 Pts' : '📚 पैरामीटर 1 • वेटेज 30 अंक'}
              </span>
              <span className="text-slate-300 text-xs font-semibold">
                {isEn ? 'Weekly Syllabus Goal Planner' : 'साप्ताहिक पाठ्यक्रम योजनाकार'}
              </span>
            </div>
            <h2 className="text-xl sm:text-2xl font-black text-white mt-1 flex items-center gap-2">
              <i className="fa-solid fa-book-open-reader text-amber-400"></i>
              <span>{isEn ? 'Weekly Syllabus Progress Tracker' : 'साप्ताहिक पाठ्यक्रम प्रगति ट्रैकर'}</span>
            </h2>
            <p className="text-slate-300 text-xs sm:text-sm mt-1 max-w-2xl leading-relaxed">
              {isEn ? (
                <>
                  Teachers enter weekly chapters and topics and mark them done with 1 click.
                  At month end, <strong>score out of 30</strong> is automatically added to the leaderboard based on completion percentage.
                </>
              ) : (
                <>
                  शिक्षक प्रत्येक सप्ताह के निर्धारित पाठ व टॉपिक्स दर्ज करें और पूर्ण होने पर 1-क्लिक से स्थिति बदलें।
                  माह के अंत में पाठ्यक्रम पूर्णता प्रतिशत के आधार पर स्वतः <strong>30 में से अंक</strong> लीडरबोर्ड में जुड़ते हैं।
                </>
              )}
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => handleSyncSyllabusFromSheet(true)}
              disabled={isRefreshingSheet}
              className="px-3.5 py-2.5 bg-white/10 hover:bg-white/20 text-white font-bold text-xs sm:text-sm rounded-xl border border-white/25 transition-all flex items-center gap-2 cursor-pointer disabled:opacity-60"
              title={isEn ? '2-Way sync with Google Sheet (Syllabus_Tracker)' : 'Google Sheet (Syllabus_Tracker) से 2-Way सिंक करें'}
            >
              <i className={`fa-solid fa-arrows-rotate ${isRefreshingSheet ? 'fa-spin' : ''}`}></i>
              <span>{isRefreshingSheet ? (isEn ? 'Syncing...' : 'सिंक हो रहा है...') : (isEn ? 'Sync Sheet' : 'Sheet सिंक')}</span>
            </button>

            <button
              onClick={() => {
                setEditingTopicId(null);
                setFormChapter('');
                setFormTopic('');
                setShowAddModal(true);
              }}
              className="px-4 py-2.5 bg-gradient-to-r from-amber-400 to-amber-500 hover:from-amber-300 hover:to-amber-400 text-slate-950 font-black text-xs sm:text-sm rounded-xl shadow-md transition-all flex items-center gap-2 cursor-pointer transform active:scale-95"
            >
              <i className="fa-solid fa-plus-circle text-base"></i>
              <span>{isEn ? '+ Add Weekly Goal' : '+ नया वीकली लक्ष्य जोड़ें'}</span>
            </button>

            {onClose && (
              <button
                onClick={onClose}
                className="p-2.5 bg-white/10 hover:bg-white/20 text-white rounded-xl border border-white/20 transition-all cursor-pointer"
                title={isEn ? 'Close' : 'बंद करें'}
              >
                <i className="fa-solid fa-xmark text-lg"></i>
              </button>
            )}
          </div>
        </div>

        {/* 2. Monthly Summary Progress Meter (Out of 30 Points) */}
        <div className="mt-5 pt-5 border-t border-white/15 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
          <div className="bg-white/10 rounded-xl p-3 border border-white/10">
            <span className="text-slate-300 block text-[11px]">{isEn ? 'Total Planned Topics' : 'कुल नियोजित टॉपिक्स'}</span>
            <strong className="text-white text-lg font-black font-mono">
              {monthlyMetrics.totalPlanned} {isEn ? 'Topics' : 'टॉपिक्स'}
            </strong>
          </div>

          <div className="bg-white/10 rounded-xl p-3 border border-white/10">
            <span className="text-slate-300 block text-[11px]">{isEn ? 'Completed Topics' : 'पूर्ण किए गए टॉपिक्स'}</span>
            <strong className="text-emerald-300 text-lg font-black font-mono">
              {monthlyMetrics.completed} {isEn ? 'Done ✅' : 'पूर्ण ✅'}
            </strong>
          </div>

          <div className="bg-white/10 rounded-xl p-3 border border-white/10">
            <span className="text-slate-300 block text-[11px]">{isEn ? 'Completion Rate' : 'पाठ्यक्रम प्रगति दर'}</span>
            <strong className="text-amber-300 text-lg font-black font-mono">
              {monthlyMetrics.completionPercent}%
            </strong>
          </div>

          <div className="bg-amber-400 text-slate-950 rounded-xl p-3 shadow-md">
            <span className="text-slate-900 block text-[11px] font-bold">{isEn ? 'Monthly Score' : 'मासिक प्रदर्शन अंक'}</span>
            <strong className="text-xl font-black font-mono">
              {monthlyMetrics.syllabusScore} / 30 {isEn ? 'Pts' : 'अंक'}
            </strong>
          </div>
        </div>

        {/* Progress Bar */}
        <div className="mt-3 bg-white/20 rounded-full h-3 overflow-hidden p-0.5">
          <div
            className="bg-gradient-to-r from-amber-400 via-emerald-400 to-emerald-300 h-full rounded-full transition-all duration-500"
            style={{ width: `${monthlyMetrics.completionPercent}%` }}
          ></div>
        </div>
      </div>

      {/* Sync Status Banner */}
      {syncStatus && (
        <div
          className={`p-3 rounded-xl text-xs font-bold flex items-center gap-2 animate-fadeIn border ${
            syncStatus.includes('⚠️')
              ? 'bg-amber-50 border-amber-300 text-amber-900'
              : 'bg-emerald-50 border-emerald-300 text-emerald-800'
          }`}
        >
          <i className={`fa-solid ${syncStatus.includes('⚠️') ? 'fa-triangle-exclamation text-amber-600' : 'fa-circle-check text-emerald-600'}`}></i>
          <span>{syncStatus}</span>
        </div>
      )}

      {/* 3. Filter Controls: Month, Week & Status */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-50 p-3.5 rounded-2xl border border-slate-200">
        <div className="flex flex-wrap items-center gap-2.5">
          {isManager && (
            <div>
              <label className="block text-[10px] font-bold text-slate-500 mb-1">{isEn ? 'Select Teacher:' : 'शिक्षक चुनें:'}</label>
              <select
                value={selectedTeacherId}
                onChange={(e) => setSelectedTeacherId(e.target.value)}
                className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-800 cursor-pointer"
              >
                {allTeachers.map((t) => (
                  <option key={t.User_ID} value={t.User_ID}>
                    {t.Name} ({t.Assigned_Class || (isEn ? 'Teacher' : 'शिक्षक')})
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label className="block text-[10px] font-bold text-slate-500 mb-1">{isEn ? 'Month:' : 'माह:'}</label>
            <select
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(e.target.value)}
              className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-800 cursor-pointer"
            >
              {ACADEMIC_MONTHS.map((m) => (
                <option key={m.key} value={m.key}>
                  {formatAcademicMonthLabel(m.key, isEn)}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[10px] font-bold text-slate-500 mb-1">{isEn ? 'Week:' : 'सप्ताह:'}</label>
            <select
              value={selectedWeek}
              onChange={(e) => setSelectedWeek(parseInt(e.target.value, 10))}
              className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-800 cursor-pointer"
            >
              <option value={0}>{isEn ? 'All Weeks' : 'समस्त सप्ताह'}</option>
              <option value={1}>{isEn ? 'Week 1 (Days 1–7)' : 'सप्ताह 1 (दिन 1 से 7)'}</option>
              <option value={2}>{isEn ? 'Week 2 (Days 8–14)' : 'सप्ताह 2 (दिन 8 से 14)'}</option>
              <option value={3}>{isEn ? 'Week 3 (Days 15–21)' : 'सप्ताह 3 (दिन 15 से 21)'}</option>
              <option value={4}>{isEn ? 'Week 4 (Days 22–28)' : 'सप्ताह 4 (दिन 22 से 28)'}</option>
              <option value={5}>{isEn ? 'Week 5 (Days 29–31)' : 'सप्ताह 5 (दिन 29 से 31)'}</option>
            </select>
          </div>

          <div>
            <label className="block text-[10px] font-bold text-slate-500 mb-1">{isEn ? 'Status:' : 'स्थिति:'}</label>
            <select
              value={filterStatus}
              onChange={(e) => setFilterStatus(e.target.value as any)}
              className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-800 cursor-pointer"
            >
              <option value="all">{isEn ? 'All Statuses' : 'सभी स्थितियाँ'}</option>
              <option value="Completed">{isEn ? '✅ Completed' : '✅ पूर्ण'}</option>
              <option value="In_Progress">{isEn ? '🔄 In Progress' : '🔄 प्रगति पर'}</option>
              <option value="Pending">{isEn ? '⏳ Pending' : '⏳ लंबित'}</option>
            </select>
          </div>
        </div>

        <div className="text-xs font-bold text-slate-500 text-right">
          {isEn ? 'Total:' : 'कुल:'} <span className="text-blue-900 font-black">{activeTeacherTopics.length}</span> {isEn ? 'topics shown' : 'टॉपिक्स प्रदर्शित'}
        </div>
      </div>

      {/* 4. Weekly Topics List Table / Cards */}
      {activeTeacherTopics.length === 0 ? (
        <div className="text-center py-12 bg-slate-50 rounded-2xl border border-dashed border-slate-300 p-6 space-y-3">
          <div className="w-12 h-12 rounded-full bg-amber-100 text-amber-700 flex items-center justify-center mx-auto text-xl">
            <i className="fa-solid fa-list-check"></i>
          </div>
          <h4 className="text-sm font-bold text-slate-700">
            {isEn ? 'No syllabus goals found for this month/week' : 'इस माह/सप्ताह के लिए कोई पाठ्यक्रम लक्ष्य नहीं मिला'}
          </h4>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            {isEn
              ? 'Click "+ Add Weekly Goal" above to plan chapters and topics for this week.'
              : 'ऊपर दिए गए "+ नया वीकली लक्ष्य जोड़ें" बटन पर क्लिक करके अपने इस सप्ताह के पाठ व टॉपिक निर्धारित करें।'}
          </p>
          <button
            onClick={() => setShowAddModal(true)}
            className="px-4 py-2 bg-blue-900 text-amber-300 text-xs font-bold rounded-xl shadow-xs cursor-pointer hover:bg-blue-800"
          >
            {isEn ? '+ Add First Weekly Goal' : '+ पहला वीकली लक्ष्य जोड़ें'}
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          {activeTeacherTopics.map((topic, index) => {
            const isCompleted = topic.status === 'Completed';
            const isInProgress = topic.status === 'In_Progress';

            return (
              <div
                key={topic.id}
                className={`p-4 rounded-2xl border transition-all flex flex-col md:flex-row md:items-center justify-between gap-3 ${
                  isCompleted
                    ? 'bg-emerald-50/60 border-emerald-200'
                    : isInProgress
                    ? 'bg-amber-50/60 border-amber-200'
                    : 'bg-white border-slate-200 hover:border-slate-300 shadow-xs'
                }`}
              >
                <div className="flex items-start gap-3">
                  <div
                    className={`w-9 h-9 rounded-xl flex items-center justify-center font-black text-sm shrink-0 shadow-xs ${
                      isCompleted
                        ? 'bg-emerald-600 text-white'
                        : isInProgress
                        ? 'bg-amber-500 text-white'
                        : 'bg-slate-200 text-slate-700'
                    }`}
                  >
                    {isCompleted ? '✓' : topic.week_number}
                  </div>

                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="px-2 py-0.5 rounded-md text-[10px] font-black uppercase tracking-wider bg-blue-100 text-blue-900">
                        {topic.class_name} • {topic.subject}
                      </span>
                      <span className="text-[11px] font-bold text-slate-500">
                        {topic.week_label || (isEn ? `Week ${topic.week_number}` : `सप्ताह ${topic.week_number}`)}
                      </span>
                      {topic.target_completion_date && (
                        <span className="text-[10px] text-slate-500">
                          {isEn ? 'Target Date:' : 'लक्ष्य तिथि:'} <strong>{topic.target_completion_date}</strong>
                        </span>
                      )}
                    </div>

                    <h4 className="text-sm font-black text-slate-800 mt-1">
                      {topic.chapter_title}
                    </h4>
                    <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">
                      {topic.topic_description}
                    </p>

                    {isCompleted && topic.completed_date && (
                      <span className="text-[10px] text-emerald-700 font-bold block mt-1">
                        {isEn ? `🎯 Completed Date: ${topic.completed_date}` : `🎯 पूर्णता तिथि: ${topic.completed_date}`}
                      </span>
                    )}
                  </div>
                </div>

                {/* Status Switcher & Actions */}
                <div className="flex items-center gap-2 shrink-0 self-end md:self-center">
                  <button
                    type="button"
                    onClick={() => handleToggleStatus(topic.id, 'Pending')}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                      topic.status === 'Pending'
                        ? 'bg-slate-800 text-white shadow-xs'
                        : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'
                    }`}
                    title={isEn ? 'Mark Pending' : 'लंबित मार्क करें'}
                  >
                    {isEn ? '⏳ Pending' : '⏳ लंबित'}
                  </button>

                  <button
                    type="button"
                    onClick={() => handleToggleStatus(topic.id, 'In_Progress')}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                      isInProgress
                        ? 'bg-amber-500 text-white shadow-xs'
                        : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'
                    }`}
                    title={isEn ? 'Mark In Progress' : 'प्रगति पर मार्क करें'}
                  >
                    {isEn ? '🔄 In Progress' : '🔄 प्रगति पर'}
                  </button>

                  <button
                    type="button"
                    onClick={() => handleToggleStatus(topic.id, 'Completed')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-black transition-all cursor-pointer flex items-center gap-1.5 ${
                      isCompleted
                        ? 'bg-emerald-600 text-white shadow-md'
                        : 'bg-white text-emerald-700 border border-emerald-300 hover:bg-emerald-50'
                    }`}
                    title={isEn ? 'Mark Done (adds directly to score)' : 'पूर्ण मार्क करें (अंक सीधे बढ़ेंगे)'}
                  >
                    <i className="fa-solid fa-check"></i>
                    <span>{isEn ? 'Done' : 'पूर्ण'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleDeleteTopic(topic.id)}
                    className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg hover:bg-rose-50 transition-colors cursor-pointer"
                    title={isEn ? 'Delete' : 'हटाएं'}
                  >
                    <i className="fa-solid fa-trash-can text-xs"></i>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* 5. ADD / EDIT SYLLABUS GOAL MODAL */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 flex items-start justify-center p-3 sm:p-4 bg-slate-950/70 backdrop-blur-xs overflow-y-auto">
          <div className="bg-white rounded-3xl max-w-lg w-full shadow-2xl border-2 border-amber-400 overflow-hidden my-auto max-h-[92vh] flex flex-col animate-in fade-in zoom-in-95 duration-200">
            <div className="bg-gradient-to-r from-[#0c2340] to-[#163a6f] text-white p-5 flex items-center justify-between shrink-0">
              <div>
                <span className="text-[10px] font-black uppercase tracking-wider text-amber-400 block mb-0.5">
                  {isEn ? '📚 Weekly Syllabus Plan' : '📚 साप्ताहिक पाठ्यक्रम योजना'}
                </span>
                <h3 className="text-base sm:text-lg font-black text-white">
                  {editingTopicId
                    ? (isEn ? 'Edit Syllabus Goal' : 'पाठ्यक्रम लक्ष्य संशोधित करें')
                    : (isEn ? 'Add Weekly Syllabus Goal' : 'नया साप्ताहिक लक्ष्य जोड़ें')}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer shrink-0"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSaveTopicGoal} className="p-5 space-y-4 flex-1 overflow-y-auto">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">{isEn ? 'Class:' : 'कक्षा:'}</label>
                  <select
                    value={formClass}
                    onChange={(e) => setFormClass(e.target.value)}
                    required
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-slate-50 text-xs font-bold text-slate-800"
                  >
                    {formClass && !syllabusClassOptions.includes(formClass) && (
                      <option value={formClass}>{formClass}</option>
                    )}
                    {syllabusClassOptions.map((cls) => (
                      <option key={cls} value={cls}>
                        {cls}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">{isEn ? 'Subject:' : 'विषय:'}</label>
                  <input
                    type="text"
                    value={formSubject}
                    onChange={(e) => setFormSubject(e.target.value)}
                    placeholder={isEn ? 'e.g. Math / Science / Hindi' : 'उदा. गणित / विज्ञान / हिंदी'}
                    required
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-slate-50 text-xs font-bold text-slate-800"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">{isEn ? 'Select Week:' : 'सप्ताह का चयन:'}</label>
                  <select
                    value={formWeekNumber}
                    onChange={(e) => setFormWeekNumber(parseInt(e.target.value, 10))}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-slate-50 text-xs font-bold text-slate-800"
                  >
                    <option value={1}>{isEn ? 'Week 1 (Days 1–7)' : 'सप्ताह 1 (1 से 7 तारीख)'}</option>
                    <option value={2}>{isEn ? 'Week 2 (Days 8–14)' : 'सप्ताह 2 (8 से 14 तारीख)'}</option>
                    <option value={3}>{isEn ? 'Week 3 (Days 15–21)' : 'सप्ताह 3 (15 से 21 तारीख)'}</option>
                    <option value={4}>{isEn ? 'Week 4 (Days 22–28)' : 'सप्ताह 4 (22 से 28 तारीख)'}</option>
                    <option value={5}>{isEn ? 'Week 5 (Days 29–31)' : 'सप्ताह 5 (29 से 31 तारीख)'}</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">{isEn ? 'Target Completion Date:' : 'लक्ष्य पूर्णता तिथि:'}</label>
                  <input
                    type="date"
                    value={formTargetDate}
                    onChange={(e) => setFormTargetDate(e.target.value)}
                    required
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-slate-50 text-xs font-bold text-slate-800"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  {isEn ? 'Chapter Title:' : 'पाठ / चैप्टर का नाम:'}
                </label>
                <input
                  type="text"
                  value={formChapter}
                  onChange={(e) => setFormChapter(e.target.value)}
                  placeholder={isEn ? 'e.g. Chapter 4: Fractions' : 'उदा. पाठ 4: भिन्न'}
                  required
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-slate-50 text-xs font-bold text-slate-800"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  {isEn ? 'Topics to Cover:' : 'टॉपिक / अभ्यास का विस्तृत विवरण:'}
                </label>
                <textarea
                  value={formTopic}
                  onChange={(e) => setFormTopic(e.target.value)}
                  placeholder={isEn ? 'e.g. Exercise 4.1 and 4.2 — intro to fractions, practice problems' : 'उदा. अभ्यास 4.1 और 4.2 - भिन्नों का परिचय, सम-विषम भिन्न पहचान और गृहकार्य अभ्यास'}
                  rows={3}
                  required
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-slate-50 text-xs text-slate-800"
                ></textarea>
              </div>

              <div className="pt-2 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="px-4 py-2 rounded-xl border border-slate-300 text-slate-600 font-bold text-xs hover:bg-slate-100 cursor-pointer"
                >
                  {isEn ? 'Cancel' : 'रद्द करें'}
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="px-5 py-2 bg-gradient-to-r from-blue-900 to-indigo-900 hover:from-blue-800 hover:to-indigo-800 text-amber-300 font-black text-xs rounded-xl shadow-md cursor-pointer flex items-center gap-1.5"
                >
                  <i className="fa-solid fa-cloud-arrow-up"></i>
                  <span>{isSubmitting ? (isEn ? 'Saving...' : 'सुरक्षित हो रहा है...') : (isEn ? 'Save Goal' : 'लक्ष्य सुरक्षित करें')}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
