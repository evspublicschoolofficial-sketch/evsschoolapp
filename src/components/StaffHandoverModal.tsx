import React, { useEffect, useMemo, useState } from 'react';
import type {
  StaffDeactivationEntry,
  StaffHandoverPendingSummary,
  StaffHandoverRecord,
} from '../types/staffHandover';
import { useSchoolConfig } from '../hooks/useSchoolConfig';
import {
  formatIndianDate,
  getCurrentAcademicSession,
  getTodayYmd,
  printCertificateViaHiddenIframe,
} from '../utils/certificateHelper';
import {
  buildStandaloneHandoverPrintHtml,
  generateHandoverQrDataUrl,
  isStaffUserDeactivated,
  reactivateStaffApi,
  submitStaffExitHandoverApi,
} from '../utils/staffHandoverHelper';

interface StaffLike {
  User_ID: string;
  Mobile_number?: string | number;
  Username?: string;
  Name: string;
  Designation: string;
  Assigned_Class?: string;
  Assigned_Subjects?: string;
}

interface StaffHandoverModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentLang: 'en' | 'hi';
  usersList: StaffLike[];
  initialStaff: StaffLike | null;
  initialTab?: 'wizard' | 'register';
  currentManagerUserId?: string;
  currentManagerUsername?: string;
  deactivatedList: StaffDeactivationEntry[];
  handoversList: StaffHandoverRecord[];
  onStateUpdated: (next: {
    deactivated: StaffDeactivationEntry[];
    handovers: StaffHandoverRecord[];
  }) => void;
  parseAssignedClasses: (val: string | string[] | null | undefined) => string[];
  parseAssignedSubjects: (val: string | string[] | null | undefined) => string[];
  getClassName: (cls: string | undefined | null) => string;
  homeworkList: any[];
  hwTrackerList: any[];
  feeRecords: any[];
  teacherAssignments: any[];
  feeFollowups: any[];
}

const EXIT_REASONS = [
  'Resignation / इस्तीफ़ा',
  'Personal / Family Reason / पारिवारिक कारण',
  'Relocation / स्थानांतरण',
  'Contract Completed / अनुबंध पूर्ण',
  'Administrative Decision / प्रशासनिक निर्णय',
];

export const StaffHandoverModal: React.FC<StaffHandoverModalProps> = ({
  isOpen,
  onClose,
  currentLang,
  usersList,
  initialStaff,
  initialTab = 'wizard',
  currentManagerUserId,
  currentManagerUsername,
  deactivatedList,
  handoversList,
  onStateUpdated,
  parseAssignedClasses,
  parseAssignedSubjects,
  getClassName,
  homeworkList,
  hwTrackerList,
  feeRecords,
  teacherAssignments,
  feeFollowups,
}) => {
  const isEn = currentLang === 'en';
  const schoolCfg = useSchoolConfig();

  const [tab, setTab] = useState<'wizard' | 'register'>(initialTab);
  const [selectedStaffKey, setSelectedStaffKey] = useState<string>('');
  const [handoverToKey, setHandoverToKey] = useState<string>('__office__');
  const [exitDate, setExitDate] = useState<string>(() => getTodayYmd());
  const [session] = useState<string>(() => getCurrentAcademicSession());
  const [reason, setReason] = useState<string>(EXIT_REASONS[0]);
  const [notes, setNotes] = useState<string>('');
  const [copiesHandedOver, setCopiesHandedOver] = useState<boolean>(false);
  const [feesVerified, setFeesVerified] = useState<boolean>(false);
  const [dataReturned, setDataReturned] = useState<boolean>(false);
  const [idCardKeysReturned, setIdCardKeysReturned] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [banner, setBanner] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [regSearch, setRegSearch] = useState<string>('');

  const keyOf = (u: StaffLike) => String(u.User_ID || u.Username || u.Name || '');

  useEffect(() => {
    if (!isOpen) return;
    setTab(initialTab);
    setBanner(null);
    setCopiesHandedOver(false);
    setFeesVerified(false);
    setDataReturned(false);
    setIdCardKeysReturned(false);
    setNotes('');
    setExitDate(getTodayYmd());
    setHandoverToKey('__office__');
    if (initialStaff) {
      setSelectedStaffKey(keyOf(initialStaff));
    } else if (!selectedStaffKey) {
      const firstOther = usersList.find(
        (u) =>
          !(
            (currentManagerUserId && u.User_ID === currentManagerUserId) ||
            (currentManagerUsername && u.Username === currentManagerUsername)
          )
      );
      if (firstOther) setSelectedStaffKey(keyOf(firstOther));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, initialStaff?.User_ID, initialTab]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  const targetStaff = useMemo(
    () => usersList.find((u) => keyOf(u) === selectedStaffKey) || null,
    [usersList, selectedStaffKey]
  );

  const isSelf = useMemo(() => {
    if (!targetStaff) return false;
    const uid = String(targetStaff.User_ID || '').toLowerCase();
    const un = String(targetStaff.Username || '').toLowerCase();
    return Boolean(
      (currentManagerUserId && uid && uid === currentManagerUserId.toLowerCase()) ||
        (currentManagerUsername && un && un === currentManagerUsername.toLowerCase())
    );
  }, [targetStaff, currentManagerUserId, currentManagerUsername]);

  const deactRecord = useMemo(
    () => isStaffUserDeactivated(targetStaff, deactivatedList),
    [targetStaff, deactivatedList]
  );

  const receivingStaffOptions = useMemo(
    () =>
      usersList.filter((u) => {
        if (targetStaff && keyOf(u) === keyOf(targetStaff)) return false;
        if (isStaffUserDeactivated(u, deactivatedList)) return false;
        return true;
      }),
    [usersList, targetStaff, deactivatedList]
  );

  // Compute REAL Auto Pending Summary straight from live app records
  const pendingSummary: StaffHandoverPendingSummary = useMemo(() => {
    if (!targetStaff) {
      return {
        pendingTasksCount: 0,
        pendingTaskTitles: [],
        incompleteCopiesCount: 0,
        assignedClasses: [],
        assignedSubjects: [],
        feeReceiptsCount: 0,
        feeCollectedTotal: 0,
        pendingFollowupsCount: 0,
      };
    }

    const nameLow = String(targetStaff.Name || '').trim().toLowerCase();
    const uidLow = String(targetStaff.User_ID || '').trim().toLowerCase();
    const unameLow = String(targetStaff.Username || '').trim().toLowerCase();
    const matchesMe = (raw: any) => {
      const s = String(raw || '').trim().toLowerCase();
      if (!s) return false;
      return (
        (nameLow && (s === nameLow || s.includes(nameLow))) ||
        (uidLow && s === uidLow) ||
        (unameLow && s === unameLow)
      );
    };

    const assignedClasses = parseAssignedClasses(targetStaff.Assigned_Class).map((c) => getClassName(c));
    const assignedSubjects = parseAssignedSubjects(targetStaff.Assigned_Subjects);

    // 1. Pending assignments/tasks assigned to this teacher
    const pendingTitles: string[] = [];
    (teacherAssignments || []).forEach((task: any) => {
      const assignees = Array.isArray(task?.assignedTo)
        ? task.assignedTo
        : Array.isArray(task?.teachers)
          ? task.teachers
          : task?.teacherName
            ? [task.teacherName]
            : [];
      const isMine = assignees.some((a: any) => matchesMe(typeof a === 'string' ? a : a?.name || a?.teacherName || a?.userId));
      if (!isMine) return;
      const submissions = Array.isArray(task?.submissions) ? task.submissions : [];
      const done = submissions.some(
        (sub: any) =>
          matchesMe(sub?.teacher || sub?.teacherName || sub?.userId) &&
          /verified|approved|completed|done|submitted/i.test(String(sub?.status || ''))
      );
      if (!done && String(task?.status || '').toLowerCase() !== 'completed') {
        pendingTitles.push(String(task?.title || task?.taskTitle || 'Task'));
      }
    });

    // 2. Incomplete homework copies linked to this teacher's homework or classes
    const myHwIds = new Set<string>();
    (homeworkList || []).forEach((hw: any) => {
      if (matchesMe(hw?.Teacher)) myHwIds.add(String(hw.Homework_ID || ''));
    });
    const incompleteCopiesCount = (hwTrackerList || []).filter((tr: any) => {
      const status = String(tr?.Status || '').toLowerCase();
      const notDone = !status.includes('complete') || status.includes('incomplete') || status.includes('pending');
      if (!notDone) return false;
      const hwMatch = tr?.Homework_ID && myHwIds.has(String(tr.Homework_ID));
      const teacherMatch = matchesMe(tr?.Teacher || tr?.Checked_By || '');
      return Boolean(hwMatch || teacherMatch);
    }).length;

    // 3. Fee receipts recorded by this staff member
    const myReceipts = (feeRecords || []).filter(
      (f: any) => matchesMe(f?.Received_By) && String(f?.Status || '').toLowerCase() !== 'reversed'
    );
    const feeCollectedTotal = myReceipts.reduce(
      (sum: number, f: any) => sum + Math.max(0, Number(f?.Amount_Paid || 0) || 0),
      0
    );

    // 4. Fee follow-ups logged by this staff member
    const pendingFollowupsCount = (feeFollowups || []).filter(
      (fu: any) =>
        matchesMe(fu?.loggedBy || fu?.staffName || fu?.createdBy) &&
        !/paid|closed|resolved/i.test(String(fu?.outcome || fu?.status || ''))
    ).length;

    return {
      pendingTasksCount: pendingTitles.length,
      pendingTaskTitles: pendingTitles.slice(0, 6),
      incompleteCopiesCount,
      assignedClasses,
      assignedSubjects,
      feeReceiptsCount: myReceipts.length,
      feeCollectedTotal,
      pendingFollowupsCount,
    };
  }, [
    targetStaff,
    parseAssignedClasses,
    parseAssignedSubjects,
    getClassName,
    teacherAssignments,
    homeworkList,
    hwTrackerList,
    feeRecords,
    feeFollowups,
  ]);

  const handlePrintRecord = async (rec: StaffHandoverRecord) => {
    const qr = await generateHandoverQrDataUrl(rec, schoolCfg);
    const html = buildStandaloneHandoverPrintHtml({
      record: rec,
      schoolCfg,
      qrDataUrl: qr,
      lang: currentLang,
    });
    await printCertificateViaHiddenIframe(html);
  };

  const handleCompleteExit = async () => {
    setBanner(null);
    if (!targetStaff) return;
    if (isSelf) {
      setBanner({
        kind: 'error',
        text: isEn
          ? 'You cannot deactivate your own active manager account.'
          : 'आप अपने खुद के सक्रिय मैनेजर खाते को निष्क्रिय नहीं कर सकते।',
      });
      return;
    }
    if (!copiesHandedOver || !feesVerified || !dataReturned) {
      setBanner({
        kind: 'error',
        text: isEn
          ? 'Please verify the mandatory handover checkboxes (copies, fees/records, and data).'
          : 'कृपया अनिवार्य हैंडओवर चेकबॉक्स (पेंडिंग कॉपियाँ, फ़ीस रिकॉर्ड व डेटा वापसी) टिक करें।',
      });
      return;
    }

    const receiver =
      handoverToKey === '__office__'
        ? null
        : usersList.find((u) => keyOf(u) === handoverToKey) || null;

    setSubmitting(true);
    const res = await submitStaffExitHandoverApi(schoolCfg.schoolCode, {
      staffUserId: targetStaff.User_ID,
      staffUsername: targetStaff.Username || '',
      staffName: targetStaff.Name,
      staffDesignation: targetStaff.Designation || 'Staff',
      staffMobile: String(targetStaff.Mobile_number || ''),
      handoverToUserId: receiver?.User_ID || '',
      handoverToUsername: receiver?.Username || '',
      handoverToName: receiver?.Name || (isEn ? 'School Office / Manager' : 'स्कूल ऑफिस / प्रबंधक'),
      handoverToDesignation: receiver?.Designation || 'Office',
      session,
      exitDate,
      reason,
      notes: notes.trim(),
      checklist: {
        loginDeactivated: true,
        copiesHandedOver,
        feesVerified,
        dataReturned,
        idCardKeysReturned,
      },
      pendingSummary,
    });
    setSubmitting(false);

    if (!res.ok || !res.handover) {
      setBanner({
        kind: 'error',
        text: res.error || (isEn ? 'Failed to process handover.' : 'हैंडओवर पूरा नहीं हो सका।'),
      });
      return;
    }

    const nextDeact = res.deactivated || deactivatedList;
    const nextHandovers = [
      res.handover,
      ...handoversList.filter((h) => h.recordKey !== res.handover!.recordKey),
    ];
    onStateUpdated({ deactivated: nextDeact, handovers: nextHandovers });
    setBanner({
      kind: 'success',
      text: isEn
        ? `${targetStaff.Name} deactivated immediately & Transfer Log ${res.handover.handoverNo} saved!`
        : `${targetStaff.Name} का लॉगिन तुरंत बंद कर दिया गया और Transfer Log (${res.handover.handoverNo}) सेव हो गया!`,
    });
    await handlePrintRecord(res.handover);
  };

  const handleReactivate = async (params: { userId: string; username: string; name: string }) => {
    setSubmitting(true);
    const res = await reactivateStaffApi(schoolCfg.schoolCode, params);
    setSubmitting(false);
    if (res.ok) {
      const nextDeact = res.deactivated || deactivatedList;
      onStateUpdated({ deactivated: nextDeact, handovers: handoversList });
      setBanner({
        kind: 'success',
        text: isEn
          ? `${params.name} login access restored.`
          : `${params.name} का लॉगिन खाता पुनः चालू कर दिया गया है।`,
      });
    } else {
      setBanner({
        kind: 'error',
        text: res.error || (isEn ? 'Could not reactivate.' : 'खाता पुनः चालू नहीं हो सका।'),
      });
    }
  };

  const filteredHandovers = useMemo(() => {
    const q = regSearch.trim().toLowerCase();
    return handoversList.filter((h) => {
      if (!q) return true;
      return `${h.handoverNo} ${h.staffName} ${h.handoverToName} ${h.reason}`.toLowerCase().includes(q);
    });
  }, [handoversList, regSearch]);

  const dbFootprintKb = useMemo(() => {
    try {
      const bytes = new Blob([JSON.stringify({ deactivatedList, handoversList })]).size;
      return (bytes / 1024).toFixed(1);
    } catch {
      return '0.0';
    }
  }, [deactivatedList, handoversList]);

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isEn ? 'Staff Handover & Exit' : 'स्टाफ एग्ज़िट व हैंडओवर'}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="no-print fixed inset-0 z-[140] bg-slate-950/75 backdrop-blur-[2px] flex items-center justify-center p-2 sm:p-4"
    >
      <div className="bg-white w-full max-w-4xl max-h-[93vh] rounded-2xl sm:rounded-3xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col">
        {/* Header */}
        <div className="bg-gradient-to-r from-[#0c2340] via-[#10316b] to-rose-900 text-white px-4 sm:px-6 py-3.5 border-b-4 border-amber-400 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <span className="w-10 h-10 rounded-xl bg-amber-400 text-[#0c2340] flex items-center justify-center text-lg font-black shrink-0">
              <i className="fa-solid fa-user-lock"></i>
            </span>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-lg font-extrabold leading-tight truncate">
                {isEn
                  ? 'Staff Handover & Exit Rule (Deactivate + Transfer Log)'
                  : 'स्टाफ एग्ज़िट व हैंडओवर (लॉगिन बंद + Transfer Log)'}
              </h2>
              <p className="text-[11px] sm:text-xs text-amber-200/95 truncate">
                {isEn
                  ? 'Revokes password, MPIN & live sessions immediately while keeping all history safe (~0.4 KB)'
                  : 'पासवर्ड, MPIN व खुला सेशन तुरंत बंद — पुराना सारा रिकॉर्ड सुरक्षित (~0.4 KB प्रति लॉग)'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center cursor-pointer shrink-0"
          >
            <i className="fa-solid fa-xmark"></i>
          </button>
        </div>

        {/* Tabs */}
        <div className="bg-slate-50 border-b border-slate-200 px-4 py-2 flex items-center justify-between gap-2 shrink-0 flex-wrap">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setTab('wizard')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold border cursor-pointer flex items-center gap-1.5 ${
                tab === 'wizard'
                  ? 'bg-[#0c2340] text-amber-300 border-[#0c2340]'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              <i className="fa-solid fa-right-from-bracket"></i>
              <span>{isEn ? 'Exit & Handover' : 'एग्ज़िट व हैंडओवर'}</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('register')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold border cursor-pointer flex items-center gap-1.5 ${
                tab === 'register'
                  ? 'bg-[#0c2340] text-amber-300 border-[#0c2340]'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              <i className="fa-solid fa-clipboard-list"></i>
              <span>{isEn ? 'Transfer Log Register' : 'ट्रांसफर लॉग इतिहास'}</span>
              <span className="px-1.5 py-0.5 rounded-full bg-amber-400 text-[#0c2340] text-[10px] font-black">
                {handoversList.length}
              </span>
            </button>
          </div>
          <span className="text-[11px] font-bold text-slate-600 bg-white border border-slate-200 px-2.5 py-1 rounded-lg">
            <i className="fa-solid fa-database text-emerald-600 mr-1"></i>
            {dbFootprintKb} KB
          </span>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-3 sm:p-5 bg-slate-100/70 space-y-3.5">
          {banner && (
            <div
              className={`p-3 rounded-xl border text-xs font-bold ${
                banner.kind === 'success'
                  ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                  : 'bg-rose-50 border-rose-300 text-rose-900'
              }`}
            >
              {banner.text}
            </div>
          )}

          {tab === 'wizard' ? (
            <>
              {/* Select outgoing staff */}
              <div className="bg-white rounded-2xl border border-slate-200 p-3.5 space-y-2.5">
                <label className="block text-[11px] font-extrabold text-slate-600 uppercase">
                  {isEn ? 'Outgoing Staff Member' : 'स्कूल छोड़ने वाला स्टाफ (Teacher / Clerk)'}
                </label>
                <select
                  value={selectedStaffKey}
                  onChange={(e) => {
                    setSelectedStaffKey(e.target.value);
                    setBanner(null);
                  }}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs sm:text-sm font-bold"
                >
                  <option value="">{isEn ? '-- Select Staff --' : '-- स्टाफ चुनें --'}</option>
                  {usersList.map((u) => {
                    const exited = Boolean(isStaffUserDeactivated(u, deactivatedList));
                    return (
                      <option key={keyOf(u)} value={keyOf(u)}>
                        {u.Name} ({u.Designation}) {exited ? (isEn ? '— [DEACTIVATED]' : '— [बंद]') : ''}
                      </option>
                    );
                  })}
                </select>

                {deactRecord && targetStaff && (
                  <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-rose-900">
                    <div>
                      <div className="font-extrabold">
                        ⛔ {isEn ? 'Account Already Deactivated' : 'यह खाता पहले से बंद (Deactivated) है'}
                      </div>
                      <div className="text-[11px] mt-0.5">
                        {formatIndianDate(deactRecord.deactivatedAt)} • {deactRecord.reason || ''}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() =>
                        handleReactivate({
                          userId: targetStaff.User_ID,
                          username: targetStaff.Username || '',
                          name: targetStaff.Name,
                        })
                      }
                      className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs cursor-pointer shrink-0"
                    >
                      <i className="fa-solid fa-rotate-left mr-1"></i>
                      {isEn ? 'Reactivate Access' : 'खाता फिर चालू करें'}
                    </button>
                  </div>
                )}

                {isSelf && (
                  <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 text-xs font-bold">
                    <i className="fa-solid fa-shield-halved mr-1.5"></i>
                    {isEn
                      ? 'Safety lock: you cannot deactivate your own active manager account.'
                      : 'सुरक्षा लॉक: आप अपने खुद के सक्रिय मैनेजर खाते को निष्क्रिय नहीं कर सकते।'}
                  </div>
                )}
              </div>

              {/* Auto Pending Check Snapshot */}
              {targetStaff && (
                <div className="bg-white rounded-2xl border border-slate-200 p-3.5 space-y-2.5">
                  <div className="text-[11px] font-extrabold text-[#0c2340] uppercase flex items-center gap-1.5">
                    <i className="fa-solid fa-magnifying-glass-chart text-amber-600"></i>
                    <span>
                      {isEn
                        ? 'Auto Pending Check (From Live School Data)'
                        : 'ऑटो पेंडिंग जाँच (ऐप के लाइव डेटा से)'}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
                    <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200">
                      <div className="text-lg font-black text-amber-900 tabular-nums">
                        {pendingSummary.pendingTasksCount}
                      </div>
                      <div className="text-[10px] font-bold text-amber-800">
                        {isEn ? 'Pending Tasks' : 'अधूरे कार्य'}
                      </div>
                    </div>
                    <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200">
                      <div className="text-lg font-black text-rose-900 tabular-nums">
                        {pendingSummary.incompleteCopiesCount}
                      </div>
                      <div className="text-[10px] font-bold text-rose-800">
                        {isEn ? 'Incomplete Copies' : 'अधूरी कॉपियाँ'}
                      </div>
                    </div>
                    <div className="p-2.5 rounded-xl bg-sky-50 border border-sky-200">
                      <div className="text-lg font-black text-sky-900 tabular-nums">
                        {pendingSummary.feeReceiptsCount}
                      </div>
                      <div className="text-[10px] font-bold text-sky-800">
                        {isEn
                          ? `Fee Receipts (₹${pendingSummary.feeCollectedTotal.toLocaleString('en-IN')})`
                          : `फ़ीस रसीदें (₹${pendingSummary.feeCollectedTotal.toLocaleString('en-IN')})`}
                      </div>
                    </div>
                    <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200">
                      <div className="text-lg font-black text-emerald-900 tabular-nums">
                        {pendingSummary.pendingFollowupsCount}
                      </div>
                      <div className="text-[10px] font-bold text-emerald-800">
                        {isEn ? 'Fee Follow-ups' : 'फ़ीस फ़ॉलो-अप'}
                      </div>
                    </div>
                  </div>
                  {(pendingSummary.assignedClasses.length > 0 || pendingSummary.assignedSubjects.length > 0) && (
                    <div className="text-[11px] text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5">
                      <b>{isEn ? 'Assigned:' : 'सौंपी गई ज़िम्मेदारी:'}</b>{' '}
                      {pendingSummary.assignedClasses.join(', ') || '—'}
                      {pendingSummary.assignedSubjects.length > 0
                        ? ` • ${pendingSummary.assignedSubjects.join(', ')}`
                        : ''}
                    </div>
                  )}
                </div>
              )}

              {/* Handover Target & Mandatory Checklist */}
              {targetStaff && !deactRecord && !isSelf && (
                <div className="bg-white rounded-2xl border border-slate-200 p-3.5 space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <label className="text-[11px] font-bold text-slate-700">
                      {isEn ? 'Handover To (Receiving Staff)' : 'हैंडओवर किसे दें (नया ज़िम्मेदार)'}
                      <select
                        value={handoverToKey}
                        onChange={(e) => setHandoverToKey(e.target.value)}
                        className="mt-1 w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold"
                      >
                        <option value="__office__">
                          {isEn ? 'School Office / Manager' : 'स्कूल ऑफिस / प्रबंधक'}
                        </option>
                        {receivingStaffOptions.map((u) => (
                          <option key={keyOf(u)} value={keyOf(u)}>
                            {u.Name} ({u.Designation})
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="text-[11px] font-bold text-slate-700">
                      {isEn ? 'Exit Date' : 'अंतिम कार्यदिवस'}
                      <input
                        type="date"
                        value={exitDate}
                        onChange={(e) => setExitDate(e.target.value)}
                        className="mt-1 w-full px-2.5 py-2 rounded-lg border border-slate-300 text-xs"
                      />
                    </label>
                    <label className="text-[11px] font-bold text-slate-700">
                      {isEn ? 'Reason' : 'कारण'}
                      <input
                        list="staff-exit-reasons"
                        value={reason}
                        onChange={(e) => setReason(e.target.value)}
                        className="mt-1 w-full px-2.5 py-2 rounded-lg border border-slate-300 text-xs"
                      />
                      <datalist id="staff-exit-reasons">
                        {EXIT_REASONS.map((r) => (
                          <option key={r} value={r} />
                        ))}
                      </datalist>
                    </label>
                  </div>

                  <div className="space-y-2 pt-1">
                    <div className="text-[11px] font-extrabold text-slate-600 uppercase">
                      {isEn ? 'Mandatory Exit & Handover Checklist' : 'अनिवार्य एग्ज़िट व हैंडओवर चेकलिस्ट'}
                    </div>
                    <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs font-bold text-rose-900 flex items-center gap-2">
                      <i className="fa-solid fa-lock"></i>
                      <span>
                        {isEn
                          ? 'Rule 1 (Automatic): School login, password, MPIN & active sessions will be immediately deactivated.'
                          : 'नियम 1 (स्वचालित): स्कूल लॉगिन, पासवर्ड, MPIN व खुला पोर्टल सेशन तुरंत बंद (Deactivate) हो जाएगा।'}
                      </span>
                    </div>
                    <label className="flex items-start gap-2.5 p-2 rounded-lg border border-slate-200 text-xs font-semibold cursor-pointer hover:bg-slate-50">
                      <input
                        type="checkbox"
                        checked={copiesHandedOver}
                        onChange={(e) => setCopiesHandedOver(e.target.checked)}
                        className="mt-0.5"
                      />
                      <span>
                        {isEn
                          ? 'Pending homework copies, class registers & exam records handed over *'
                          : 'पेंडिंग कॉपियाँ, कक्षा रजिस्टर व परीक्षा/होमवर्क रिकॉर्ड सौंप दिए गए *'}
                      </span>
                    </label>
                    <label className="flex items-start gap-2.5 p-2 rounded-lg border border-slate-200 text-xs font-semibold cursor-pointer hover:bg-slate-50">
                      <input
                        type="checkbox"
                        checked={feesVerified}
                        onChange={(e) => setFeesVerified(e.target.checked)}
                        className="mt-0.5"
                      />
                      <span>
                        {isEn
                          ? 'Fee receipts, pending dues follow-ups & office records verified *'
                          : 'फ़ीस रसीदें, बकाया सूची व ऑफिस रिकॉर्ड का मिलान पूरा हो गया *'}
                      </span>
                    </label>
                    <label className="flex items-start gap-2.5 p-2 rounded-lg border border-slate-200 text-xs font-semibold cursor-pointer hover:bg-slate-50">
                      <input
                        type="checkbox"
                        checked={dataReturned}
                        onChange={(e) => setDataReturned(e.target.checked)}
                        className="mt-0.5"
                      />
                      <span>
                        {isEn
                          ? 'All school data & parent privacy obligations confirmed *'
                          : 'सारा स्कूल डेटा वापस मिल गया व अभिभावक डेटा की गोपनीयता सुनिश्चित *'}
                      </span>
                    </label>
                    <label className="flex items-start gap-2.5 p-2 rounded-lg border border-slate-200 text-xs font-semibold cursor-pointer hover:bg-slate-50">
                      <input
                        type="checkbox"
                        checked={idCardKeysReturned}
                        onChange={(e) => setIdCardKeysReturned(e.target.checked)}
                        className="mt-0.5"
                      />
                      <span>
                        {isEn
                          ? 'Staff ID card, keys or school device returned (if applicable)'
                          : 'स्टाफ ID कार्ड, चाबी या स्कूल डिवाइस वापस जमा (यदि लागू हो)'}
                      </span>
                    </label>
                  </div>

                  <label className="block text-[11px] font-bold text-slate-700">
                    {isEn ? 'Handover Remarks (Optional)' : 'विशेष टिप्पणी (वैकल्पिक)'}
                    <input
                      type="text"
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder={
                        isEn
                          ? 'e.g., Full salary settled, register handed to Mr. Verma'
                          : 'जैसे: पूरा वेतन चुकता, रजिस्टर नए टीचर को सौंपा गया'
                      }
                      className="mt-1 w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                    />
                  </label>

                  <button
                    type="button"
                    disabled={submitting}
                    onClick={handleCompleteExit}
                    className="w-full py-3 px-4 rounded-xl bg-rose-700 hover:bg-rose-800 text-white font-extrabold text-xs sm:text-sm shadow-md flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60 transition-colors"
                  >
                    <i className={`fa-solid ${submitting ? 'fa-spinner fa-spin' : 'fa-user-lock'}`}></i>
                    <span>
                      {submitting
                        ? isEn
                          ? 'Deactivating & Saving...'
                          : 'खाता बंद व लॉग सेव हो रहा है...'
                        : isEn
                          ? 'Deactivate Login & Print A4 Transfer Log'
                          : 'लॉगिन बंद करें व A4 Transfer Log प्रिंट करें'}
                    </span>
                  </button>
                </div>
              )}
            </>
          ) : (
            /* REGISTER TAB */
            <div className="space-y-3">
              <div className="bg-white rounded-2xl border border-slate-200 p-3">
                <input
                  type="text"
                  value={regSearch}
                  onChange={(e) => setRegSearch(e.target.value)}
                  placeholder={
                    isEn
                      ? 'Search log no., staff name, receiving staff...'
                      : 'लॉग क्र., स्टाफ नाम या रिसीविंग स्टाफ खोजें...'
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                />
              </div>

              {filteredHandovers.length === 0 ? (
                <div className="bg-white rounded-2xl border border-dashed border-slate-300 p-10 text-center text-xs font-semibold text-slate-500">
                  {isEn
                    ? 'No staff exit transfer logs recorded yet.'
                    : 'अभी तक कोई स्टाफ एग्ज़िट Transfer Log दर्ज नहीं हुआ है।'}
                </div>
              ) : (
                <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-2xs">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase text-[10px]">
                        <tr>
                          <th className="px-3 py-2.5">{isEn ? 'Log No.' : 'लॉग क्र.'}</th>
                          <th className="px-3 py-2.5">{isEn ? 'Outgoing Staff' : 'छोड़ने वाला स्टाफ'}</th>
                          <th className="px-3 py-2.5">{isEn ? 'Handed Over To' : 'किसे सौंपा'}</th>
                          <th className="px-3 py-2.5">{isEn ? 'Exit Date' : 'तारीख़'}</th>
                          <th className="px-3 py-2.5">{isEn ? 'Access' : 'लॉगिन'}</th>
                          <th className="px-3 py-2.5 text-right">{isEn ? 'Actions' : 'कार्रवाई'}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {filteredHandovers.map((rec) => {
                          const stillDeactivated = Boolean(
                            isStaffUserDeactivated(
                              { User_ID: rec.staffUserId, Username: rec.staffUsername },
                              deactivatedList
                            )
                          );
                          return (
                            <tr key={rec.recordKey} className="hover:bg-slate-50/70">
                              <td className="px-3 py-2.5 font-extrabold text-[#0c2340] whitespace-nowrap">
                                {rec.handoverNo}
                              </td>
                              <td className="px-3 py-2.5">
                                <div className="font-bold text-slate-900">{rec.staffName}</div>
                                <div className="text-[10px] text-slate-500">{rec.staffDesignation}</div>
                              </td>
                              <td className="px-3 py-2.5 text-slate-700">{rec.handoverToName}</td>
                              <td className="px-3 py-2.5 whitespace-nowrap text-slate-600">
                                {formatIndianDate(rec.exitDate)}
                              </td>
                              <td className="px-3 py-2.5 whitespace-nowrap">
                                {stillDeactivated ? (
                                  <span className="px-2 py-0.5 rounded bg-rose-100 text-rose-800 text-[10px] font-bold">
                                    {isEn ? 'DEACTIVATED' : 'बंद'}
                                  </span>
                                ) : (
                                  <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                                    {isEn ? 'ACTIVE' : 'सक्रिय'}
                                  </span>
                                )}
                              </td>
                              <td className="px-3 py-2.5 text-right whitespace-nowrap">
                                <div className="inline-flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => handlePrintRecord(rec)}
                                    className="px-2.5 py-1 rounded-lg bg-[#0c2340] hover:bg-[#10316b] text-amber-300 text-[11px] font-bold cursor-pointer flex items-center gap-1"
                                  >
                                    <i className="fa-solid fa-print"></i>
                                    <span>{isEn ? 'A4 Print' : 'प्रिंट'}</span>
                                  </button>
                                  {stillDeactivated && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleReactivate({
                                          userId: rec.staffUserId,
                                          username: rec.staffUsername,
                                          name: rec.staffName,
                                        })
                                      }
                                      className="px-2 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-[11px] font-bold cursor-pointer"
                                      title={isEn ? 'Reactivate Login' : 'लॉगिन फिर चालू करें'}
                                    >
                                      <i className="fa-solid fa-rotate-left"></i>
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
