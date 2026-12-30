import React, { useEffect, useMemo, useState } from 'react';
import type { Student } from '../types';
import type {
  CertificateLang,
  CertificateRecord,
  CertificateType,
} from '../types/certificate';
import { useSchoolConfig } from '../hooks/useSchoolConfig';
import {
  buildStandaloneCertificatePrintHtml,
  CERT_TYPE_ORDER,
  CERT_TYPES_META,
  computeNextCertNumberPreview,
  estimateRegisterBytes,
  fetchCertificatesApi,
  formatDobToWords,
  formatIndianDate,
  generateCertificateQrDataUrl,
  getCurrentAcademicSession,
  getTodayYmd,
  issueCertificateApi,
  normalizeDobToYmd,
  printCertificateViaHiddenIframe,
  voidCertificateApi,
} from '../utils/certificateHelper';

interface CertificateGeneratorModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentLang: 'en' | 'hi';
  students: Student[];
  initialStudent?: Student | null;
  getClassName: (cls: string | undefined | null) => string;
  getStudentBalance: (student: Student | null | undefined) => number;
  getStudentPhoto?: (student: Student | null | undefined) => string;
}

function readStudentField(student: Student | null | undefined, keys: string[]): string {
  if (!student) return '';
  for (const k of keys) {
    const val = (student as any)[k];
    if (val !== undefined && val !== null && String(val).trim() !== '') {
      return String(val).trim();
    }
  }
  return '';
}

const CONDUCT_OPTIONS = [
  { valueEn: 'Very Good', valueHi: 'अति उत्तम (Very Good)' },
  { valueEn: 'Good', valueHi: 'उत्तम (Good)' },
  { valueEn: 'Excellent', valueHi: 'सर्वोत्तम (Excellent)' },
  { valueEn: 'Satisfactory', valueHi: 'संतोषजनक (Satisfactory)' },
];

const BONAFIDE_PURPOSES = [
  'Scholarship / छात्रवृत्ति',
  'Bank Account / बैंक खाता',
  'Aadhaar / ID Update / आधार सुधार',
  'Passport / Visa / पासपोर्ट',
  'Residence Proof / निवास प्रमाण',
];

const TC_REASONS = [
  'On Parent Request / अभिभावक के अनुरोध पर',
  'Family Relocation / परिवार का स्थानांतरण',
  'Higher Studies / उच्च शिक्षा हेतु',
  'Change of School / विद्यालय परिवर्तन',
];

export const CertificateGeneratorModal: React.FC<CertificateGeneratorModalProps> = ({
  isOpen,
  onClose,
  currentLang,
  students,
  initialStudent = null,
  getClassName,
  getStudentBalance,
  getStudentPhoto,
}) => {
  const isUiEn = currentLang === 'en';
  const schoolCfg = useSchoolConfig();

  const [activeTab, setActiveTab] = useState<'generate' | 'register'>('generate');
  const [certType, setCertType] = useState<CertificateType>('BONAFIDE');
  const [certLang, setCertLang] = useState<CertificateLang>(currentLang);
  const [selectedStudentId, setSelectedStudentId] = useState<string>('');
  const [studentSearch, setStudentSearch] = useState<string>('');
  const [classFilter, setClassFilter] = useState<string>('all');
  const [mobileView, setMobileView] = useState<'form' | 'preview'>('form');

  // Form fields
  const [session, setSession] = useState<string>(() => getCurrentAcademicSession());
  const [issueDate, setIssueDate] = useState<string>(() => getTodayYmd());
  const [studentName, setStudentName] = useState<string>('');
  const [fatherName, setFatherName] = useState<string>('');
  const [motherName, setMotherName] = useState<string>('');
  const [className, setClassName] = useState<string>('');
  const [admissionNo, setAdmissionNo] = useState<string>('');
  const [rollNo, setRollNo] = useState<string>('');
  const [dob, setDob] = useState<string>('');
  const [dobWords, setDobWords] = useState<string>('');
  const [address, setAddress] = useState<string>('');
  const [mobile, setMobile] = useState<string>('');
  const [srnOrPen, setSrnOrPen] = useState<string>('');
  const [admissionDate, setAdmissionDate] = useState<string>('');
  const [conduct, setConduct] = useState<string>(currentLang === 'en' ? 'Good' : 'उत्तम (Good)');
  const [purpose, setPurpose] = useState<string>('Scholarship / छात्रवृत्ति');
  const [reasonForLeaving, setReasonForLeaving] = useState<string>('On Parent Request / अभिभावक के अनुरोध पर');
  const [leavingDate, setLeavingDate] = useState<string>(() => getTodayYmd());
  const [promotedTo, setPromotedTo] = useState<string>('');
  const [workingDays, setWorkingDays] = useState<string>('');
  const [daysPresent, setDaysPresent] = useState<string>('');
  const [remarks, setRemarks] = useState<string>('');
  const [includePhoto, setIncludePhoto] = useState<boolean>(true);
  const [feeOverrideChecked, setFeeOverrideChecked] = useState<boolean>(false);
  const [feeOverrideReason, setFeeOverrideReason] = useState<string>('');

  // Issue register state
  const [registerList, setRegisterList] = useState<CertificateRecord[]>([]);
  const [loadingRegister, setLoadingRegister] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);
  const [bannerMsg, setBannerMsg] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [previewQr, setPreviewQr] = useState<string>('');

  // Register filters & inline void
  const [regSearch, setRegSearch] = useState<string>('');
  const [regTypeFilter, setRegTypeFilter] = useState<'all' | CertificateType>('all');
  const [voidTargetKey, setVoidTargetKey] = useState<string | null>(null);
  const [voidReasonInput, setVoidReasonInput] = useState<string>('');

  const classOptions = useMemo(() => {
    const set = new Set<string>();
    students.forEach((s) => {
      if (s.Class) set.add(String(s.Class));
    });
    return Array.from(set).sort((a, b) => getClassName(a).localeCompare(getClassName(b)));
  }, [students, getClassName]);

  const filteredStudents = useMemo(() => {
    const q = studentSearch.trim().toLowerCase();
    return students
      .filter((s) => {
        if (classFilter !== 'all' && String(s.Class) !== classFilter) return false;
        if (!q) return true;
        const hay = `${s.Student_Name || ''} ${s.Admission_Number || ''} ${s.Roll_Number || ''} ${s.Father_Name || ''} ${s.Student_ID || ''}`.toLowerCase();
        return hay.includes(q);
      })
      .slice(0, 80);
  }, [students, classFilter, studentSearch]);

  const selectedStudent = useMemo(
    () => students.find((s) => String(s.Student_ID) === String(selectedStudentId)) || null,
    [students, selectedStudentId]
  );

  const pendingFee = useMemo(
    () => Math.max(0, Number(getStudentBalance(selectedStudent) || 0)),
    [selectedStudent, getStudentBalance]
  );

  const livePhotoUrl = useMemo(() => {
    if (!selectedStudent) return '';
    if (getStudentPhoto) {
      const p = getStudentPhoto(selectedStudent);
      if (p) return p;
    }
    return String(selectedStudent.Student_Photo || '').trim();
  }, [selectedStudent, getStudentPhoto]);

  const populateFromStudent = (st: Student | null, lang: CertificateLang) => {
    if (!st) return;
    setStudentName(String(st.Student_Name || '').trim());
    setFatherName(String(st.Father_Name || '').trim());
    setMotherName(String(st.Mother_Name || '').trim());
    setClassName(getClassName(st.Class));
    setAdmissionNo(String(st.Admission_Number || st.Student_ID || '').trim());
    setRollNo(String(st.Roll_Number || '').trim());
    const rawDob = readStudentField(st, ['DOB', 'Date_of_Birth', 'dob', 'Birth_Date', 'dateOfBirth']);
    const ymdDob = normalizeDobToYmd(rawDob);
    setDob(ymdDob || rawDob);
    setDobWords(formatDobToWords(ymdDob || rawDob, lang));
    setAddress(
      readStudentField(st, ['Address', 'Village', 'Village/rRoute', 'Full_Address', 'address'])
    );
    setMobile(String(st.Parent_Mobile || '').trim());
    setSrnOrPen(
      readStudentField(st, ['SRN', 'PEN', 'APAAR', 'PEN_Number', 'SRN_Number', 'Aadhaar_Last4'])
    );
    setAdmissionDate(
      normalizeDobToYmd(readStudentField(st, ['Admission_Date', 'Date_of_Admission', 'admissionDate']))
    );
    setFeeOverrideChecked(false);
    setFeeOverrideReason('');
  };

  useEffect(() => {
    if (!isOpen) return;
    setBannerMsg(null);
    setCertLang(currentLang);
    setConduct(currentLang === 'en' ? 'Good' : 'उत्तम (Good)');
    setLoadingRegister(true);
    fetchCertificatesApi(schoolCfg.schoolCode)
      .then((list) => setRegisterList(list))
      .finally(() => setLoadingRegister(false));

    if (initialStudent) {
      setSelectedStudentId(String(initialStudent.Student_ID || ''));
      setClassFilter('all');
      populateFromStudent(initialStudent, currentLang);
      setActiveTab('generate');
    } else if (!selectedStudentId && students.length > 0) {
      const first = students[0];
      setSelectedStudentId(String(first.Student_ID || ''));
      populateFromStudent(first, currentLang);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, initialStudent?.Student_ID]);

  // Update DOB in words automatically when DOB or language changes
  useEffect(() => {
    const words = formatDobToWords(dob, certLang);
    if (words) setDobWords(words);
  }, [dob, certLang]);

  // Update default conduct wording when certLang switches
  useEffect(() => {
    const found = CONDUCT_OPTIONS.find((o) => o.valueEn === conduct || o.valueHi === conduct);
    if (found) {
      setConduct(certLang === 'hi' ? found.valueHi : found.valueEn);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [certLang]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  const previewCertNo = useMemo(
    () => computeNextCertNumberPreview(registerList, schoolCfg.schoolCode, certType, session),
    [registerList, schoolCfg.schoolCode, certType, session]
  );

  const draftRecord: CertificateRecord = useMemo(
    () => ({
      recordKey: 'DRAFT',
      certificateNo: previewCertNo,
      sequenceNo: 0,
      type: certType,
      session,
      lang: certLang,
      issuedAt: new Date().toISOString(),
      issueDate,
      issuedBy: 'Manager',
      studentId: selectedStudentId,
      admissionNo,
      rollNo,
      studentName: studentName || (certLang === 'hi' ? 'छात्र का नाम' : 'Student Name'),
      fatherName,
      motherName,
      className,
      dob,
      dobWords,
      address,
      mobile,
      srnOrPen,
      admissionDate,
      conduct,
      purpose,
      reasonForLeaving,
      leavingDate,
      promotedTo,
      workingDays,
      daysPresent,
      remarks,
      pendingFeeAtIssue: pendingFee,
      feeOverrideReason,
      includePhoto,
      status: 'issued',
    }),
    [
      previewCertNo,
      certType,
      session,
      certLang,
      issueDate,
      selectedStudentId,
      admissionNo,
      rollNo,
      studentName,
      fatherName,
      motherName,
      className,
      dob,
      dobWords,
      address,
      mobile,
      srnOrPen,
      admissionDate,
      conduct,
      purpose,
      reasonForLeaving,
      leavingDate,
      promotedTo,
      workingDays,
      daysPresent,
      remarks,
      pendingFee,
      feeOverrideReason,
      includePhoto,
    ]
  );

  // Refresh QR preview cleanly when core fields change
  useEffect(() => {
    if (!isOpen) return;
    let alive = true;
    generateCertificateQrDataUrl(draftRecord, schoolCfg).then((url) => {
      if (alive) setPreviewQr(url);
    });
    return () => {
      alive = false;
    };
  }, [
    isOpen,
    draftRecord.certificateNo,
    draftRecord.type,
    draftRecord.studentName,
    draftRecord.admissionNo,
    draftRecord.issueDate,
    schoolCfg,
  ]);

  const feeAlertRequired = (certType === 'TC' || certType === 'FEE_CLEARANCE') && pendingFee > 0;

  const handleSelectStudent = (id: string) => {
    setSelectedStudentId(id);
    const st = students.find((s) => String(s.Student_ID) === String(id)) || null;
    if (st) populateFromStudent(st, certLang);
  };

  const handlePrintDraftPreview = async () => {
    const qr = previewQr || (await generateCertificateQrDataUrl(draftRecord, schoolCfg));
    const html = buildStandaloneCertificatePrintHtml({
      cert: draftRecord,
      schoolCfg,
      qrDataUrl: qr,
      photoUrl: includePhoto ? livePhotoUrl : '',
      isDraft: true,
    });
    await printCertificateViaHiddenIframe(html);
  };

  const handleIssueAndPrint = async () => {
    setBannerMsg(null);
    if (!studentName.trim()) {
      setBannerMsg({
        kind: 'error',
        text: isUiEn ? 'Please select or enter a student name.' : 'कृपया छात्र चुनें या नाम दर्ज करें।',
      });
      return;
    }
    if (feeAlertRequired && !feeOverrideChecked) {
      setBannerMsg({
        kind: 'error',
        text: isUiEn
          ? `Student has ₹${pendingFee.toLocaleString('en-IN')} pending dues. Clear fees or confirm override below.`
          : `छात्र पर ₹${pendingFee.toLocaleString('en-IN')} शुल्क बकाया है। पहले फ़ीस जमा करें या नीचे अपवाद (Override) टिक करें।`,
      });
      return;
    }

    setSaving(true);
    const res = await issueCertificateApi(schoolCfg.schoolCode, {
      type: certType,
      session,
      lang: certLang,
      issueDate,
      studentId: selectedStudentId,
      admissionNo: admissionNo.trim(),
      rollNo: rollNo.trim(),
      studentName: studentName.trim(),
      fatherName: fatherName.trim(),
      motherName: motherName.trim(),
      className: className.trim(),
      dob: dob.trim(),
      dobWords: dobWords.trim(),
      address: address.trim(),
      mobile: mobile.trim(),
      srnOrPen: srnOrPen.trim(),
      admissionDate: admissionDate.trim(),
      conduct: conduct.trim(),
      purpose: purpose.trim(),
      reasonForLeaving: reasonForLeaving.trim(),
      leavingDate: leavingDate.trim(),
      promotedTo: promotedTo.trim(),
      workingDays: workingDays.trim(),
      daysPresent: daysPresent.trim(),
      remarks: remarks.trim(),
      pendingFeeAtIssue: pendingFee,
      feeOverrideReason: feeAlertRequired ? feeOverrideReason.trim() || 'Allowed by Manager' : '',
      includePhoto,
    });
    setSaving(false);

    if (!res.ok || !res.certificate) {
      setBannerMsg({
        kind: 'error',
        text: res.error || (isUiEn ? 'Could not save certificate.' : 'सर्टिफिकेट सेव नहीं हो पाया।'),
      });
      return;
    }

    const saved = res.certificate;
    setRegisterList((prev) => [saved, ...prev.filter((r) => r.recordKey !== saved.recordKey)]);
    setBannerMsg({
      kind: 'success',
      text: isUiEn
        ? `Issued ${saved.certificateNo} and opened A4 Print!`
        : `${saved.certificateNo} जारी व रजिस्टर में सेव हो गया — A4 प्रिंट खुल रहा है!`,
    });

    const qr = await generateCertificateQrDataUrl(saved, schoolCfg);
    const html = buildStandaloneCertificatePrintHtml({
      cert: saved,
      schoolCfg,
      qrDataUrl: qr,
      photoUrl: saved.includePhoto ? livePhotoUrl : '',
      isDraft: false,
    });
    await printCertificateViaHiddenIframe(html);
  };

  const handleReprintSaved = async (rec: CertificateRecord) => {
    const matchedStudent = students.find(
      (s) =>
        (rec.studentId && String(s.Student_ID) === String(rec.studentId)) ||
        (rec.admissionNo && String(s.Admission_Number) === String(rec.admissionNo))
    );
    const photoUrl = rec.includePhoto
      ? (getStudentPhoto ? getStudentPhoto(matchedStudent) : '') ||
        String(matchedStudent?.Student_Photo || '')
      : '';
    const qr = await generateCertificateQrDataUrl(rec, schoolCfg);
    const html = buildStandaloneCertificatePrintHtml({
      cert: rec,
      schoolCfg,
      qrDataUrl: qr,
      photoUrl,
      isDraft: false,
    });
    await printCertificateViaHiddenIframe(html);
  };

  const handleConfirmVoid = async (recordKey: string) => {
    const reason = voidReasonInput.trim() || (isUiEn ? 'Cancelled by Manager' : 'मैनेजर द्वारा रद्द');
    const res = await voidCertificateApi(schoolCfg.schoolCode, recordKey, reason);
    if (res.ok && res.certificate) {
      setRegisterList((prev) =>
        prev.map((r) => (r.recordKey === res.certificate!.recordKey ? res.certificate! : r))
      );
      setVoidTargetKey(null);
      setVoidReasonInput('');
    }
  };

  const filteredRegister = useMemo(() => {
    const q = regSearch.trim().toLowerCase();
    return registerList.filter((r) => {
      if (regTypeFilter !== 'all' && r.type !== regTypeFilter) return false;
      if (!q) return true;
      const hay = `${r.certificateNo} ${r.studentName} ${r.admissionNo} ${r.fatherName} ${r.className}`.toLowerCase();
      return hay.includes(q);
    });
  }, [registerList, regTypeFilter, regSearch]);

  const registerFootprintKb = useMemo(() => {
    const bytes = estimateRegisterBytes(registerList);
    return (bytes / 1024).toFixed(1);
  }, [registerList]);

  if (!isOpen) return null;

  const activeMeta = CERT_TYPES_META[certType];
  const isHiPreview = certLang === 'hi';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isUiEn ? 'Certificate Generator' : 'सर्टिफिकेट जनरेटर (TC / Bonafide / Character / Fee Clearance)'}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="no-print fixed inset-0 z-[140] bg-slate-950/75 backdrop-blur-[2px] flex items-center justify-center p-1.5 sm:p-3"
    >
      <div className="bg-white w-full max-w-6xl max-h-[95vh] rounded-2xl sm:rounded-3xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col">
        {/* Header */}
        <div className="bg-gradient-to-r from-[#0c2340] via-[#10316b] to-[#1e3a8a] text-white px-4 sm:px-6 py-3.5 border-b-4 border-amber-400 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <span className="w-10 h-10 rounded-xl bg-amber-400 text-[#0c2340] flex items-center justify-center text-lg font-black shrink-0">
              <i className="fa-solid fa-stamp" aria-hidden="true"></i>
            </span>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-lg font-extrabold leading-tight truncate">
                {isUiEn
                  ? 'Certificate Generator (TC, Bonafide, Character, NOC)'
                  : 'सर्टिफिकेट जनरेटर (TC, Bonafide, चरित्र व फ़ीस बेबाक़ी)'}
              </h2>
              <p className="text-[11px] sm:text-xs text-amber-200/95 truncate">
                {isUiEn
                  ? 'Auto-fill student data, unique number, QR verification & A4 print (~0.3 KB/record)'
                  : 'छात्र डेटा ऑटो-फ़िल, यूनिक नंबर, QR सत्यापन व A4 प्रिंट (सिर्फ़ ~0.3 KB प्रति रिकॉर्ड)'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center cursor-pointer transition-colors shrink-0"
            aria-label={isUiEn ? 'Close' : 'बंद करें'}
          >
            <i className="fa-solid fa-xmark text-base"></i>
          </button>
        </div>

        {/* Mode Tabs */}
        <div className="bg-slate-50 border-b border-slate-200 px-3 sm:px-5 py-2 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setActiveTab('generate')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors border ${
                activeTab === 'generate'
                  ? 'bg-[#0c2340] text-amber-300 border-[#0c2340]'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              <i className="fa-solid fa-file-signature"></i>
              <span>{isUiEn ? 'Generate Certificate' : 'नया सर्टिफिकेट बनाएँ'}</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('register')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors border ${
                activeTab === 'register'
                  ? 'bg-[#0c2340] text-amber-300 border-[#0c2340]'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              <i className="fa-solid fa-book-bookmark"></i>
              <span>{isUiEn ? 'Issue Register' : 'इश्यू रजिस्टर'}</span>
              <span className="px-1.5 py-0.5 rounded-full bg-amber-400 text-[#0c2340] text-[10px] font-black tabular-nums">
                {registerList.length}
              </span>
            </button>
          </div>

          {activeTab === 'generate' && (
            <div className="flex items-center gap-2">
              <div className="flex items-center bg-white border border-slate-200 rounded-lg p-0.5 text-[11px] font-bold">
                <button
                  type="button"
                  onClick={() => setCertLang('hi')}
                  className={`px-2.5 py-1 rounded-md cursor-pointer transition-colors ${
                    certLang === 'hi' ? 'bg-amber-400 text-[#0c2340]' : 'text-slate-600'
                  }`}
                >
                  हिंदी A4
                </button>
                <button
                  type="button"
                  onClick={() => setCertLang('en')}
                  className={`px-2.5 py-1 rounded-md cursor-pointer transition-colors ${
                    certLang === 'en' ? 'bg-amber-400 text-[#0c2340]' : 'text-slate-600'
                  }`}
                >
                  English A4
                </button>
              </div>
              <button
                type="button"
                onClick={() => setMobileView((v) => (v === 'form' ? 'preview' : 'form'))}
                className="lg:hidden px-2.5 py-1.5 rounded-lg bg-sky-50 border border-sky-200 text-sky-900 text-[11px] font-bold cursor-pointer"
              >
                <i className={`fa-solid ${mobileView === 'form' ? 'fa-eye' : 'fa-pen'} mr-1`}></i>
                {mobileView === 'form' ? (isUiEn ? 'Preview' : 'प्रीव्यू') : isUiEn ? 'Edit' : 'फ़ॉर्म'}
              </button>
            </div>
          )}
        </div>

        {/* Content Body */}
        <div className="flex-1 overflow-y-auto bg-slate-100/70">
          {activeTab === 'generate' ? (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 p-3 sm:p-4">
              {/* LEFT: Form Panel */}
              <div
                className={`lg:col-span-6 space-y-3.5 ${mobileView === 'preview' ? 'hidden lg:block' : ''}`}
              >
                {/* Step 1: Type Selector */}
                <div className="bg-white rounded-2xl border border-slate-200 p-3 shadow-2xs">
                  <div className="text-[11px] font-extrabold text-slate-600 uppercase tracking-wide mb-2">
                    {isUiEn ? '1. Select Certificate Type' : '1. सर्टिफिकेट प्रकार चुनें'}
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    {CERT_TYPE_ORDER.map((t) => {
                      const m = CERT_TYPES_META[t];
                      const active = certType === t;
                      return (
                        <button
                          key={t}
                          type="button"
                          onClick={() => {
                            setCertType(t);
                            setBannerMsg(null);
                          }}
                          className={`p-2.5 rounded-xl border text-left cursor-pointer transition-all flex items-start gap-2 ${
                            active ? m.activeClass : 'bg-slate-50 border-slate-200 hover:bg-slate-100 text-slate-800'
                          }`}
                        >
                          <i className={`${m.icon} mt-0.5 text-sm shrink-0`}></i>
                          <div className="min-w-0">
                            <div className="text-xs font-extrabold truncate">
                              {isUiEn ? m.labelEn : m.labelHi}
                            </div>
                            <div
                              className={`text-[10px] leading-tight mt-0.5 ${
                                active ? 'text-white/90' : 'text-slate-500'
                              }`}
                            >
                              {isUiEn ? m.shortEn : m.shortHi}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Step 2: Student Picker */}
                <div className="bg-white rounded-2xl border border-slate-200 p-3 shadow-2xs space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-extrabold text-slate-600 uppercase tracking-wide">
                      {isUiEn ? '2. Pick Student (Auto-Fill)' : '2. छात्र चुनें (डेटा ऑटो-फ़िल)'}
                    </span>
                    <span className="text-[10px] font-bold text-slate-500">
                      {isUiEn ? 'Next No:' : 'अगला क्र.:'}{' '}
                      <span className="text-[#0c2340] font-black">{previewCertNo}</span>
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <select
                      value={classFilter}
                      onChange={(e) => setClassFilter(e.target.value)}
                      className="px-2.5 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold"
                    >
                      <option value="all">{isUiEn ? 'All Classes' : 'सभी कक्षाएँ'}</option>
                      {classOptions.map((c) => (
                        <option key={c} value={c}>
                          {getClassName(c)}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={studentSearch}
                      onChange={(e) => setStudentSearch(e.target.value)}
                      placeholder={isUiEn ? 'Search name / admission no...' : 'नाम या प्रवेश नं. खोजें...'}
                      className="sm:col-span-2 px-3 py-2 rounded-lg border border-slate-300 text-xs"
                    />
                  </div>
                  <select
                    value={selectedStudentId}
                    onChange={(e) => handleSelectStudent(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-blue-300 bg-blue-50/40 text-xs font-bold text-slate-900"
                  >
                    <option value="">{isUiEn ? '-- Select Student --' : '-- छात्र चुनें --'}</option>
                    {filteredStudents.map((st) => (
                      <option key={st.Student_ID} value={st.Student_ID}>
                        {st.Student_Name} — {getClassName(st.Class)} (Adm: {st.Admission_Number || st.Student_ID})
                      </option>
                    ))}
                  </select>

                  {/* Smart Pending Fee Check Banner */}
                  {selectedStudent && (
                    <div
                      className={`p-2.5 rounded-xl border text-xs flex flex-col gap-1.5 ${
                        pendingFee > 0
                          ? feeAlertRequired
                            ? 'bg-rose-50 border-rose-300 text-rose-900'
                            : 'bg-amber-50 border-amber-200 text-amber-900'
                          : 'bg-emerald-50 border-emerald-200 text-emerald-900'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 font-bold">
                        <span>
                          <i
                            className={`fa-solid ${
                              pendingFee > 0 ? 'fa-triangle-exclamation' : 'fa-circle-check'
                            } mr-1.5`}
                          ></i>
                          {pendingFee > 0
                            ? isUiEn
                              ? `Pending Fee Balance: ₹${pendingFee.toLocaleString('en-IN')}`
                              : `बकाया शुल्क: ₹${pendingFee.toLocaleString('en-IN')}`
                            : isUiEn
                              ? 'All Fee Dues Cleared (₹0 Pending)'
                              : 'समस्त शुल्क चुकता है (₹0 बकाया)'}
                        </span>
                      </div>
                      {feeAlertRequired && (
                        <div className="space-y-1.5 pt-1 border-t border-rose-200">
                          <label className="flex items-start gap-2 text-[11px] font-semibold cursor-pointer">
                            <input
                              type="checkbox"
                              checked={feeOverrideChecked}
                              onChange={(e) => setFeeOverrideChecked(e.target.checked)}
                              className="mt-0.5"
                            />
                            <span>
                              {isUiEn
                                ? 'Override warning & issue with pending balance recorded'
                                : 'बकाया राशि दर्ज रखते हुए मैनेजर अनुमति से जारी करें (Override)'}
                            </span>
                          </label>
                          {feeOverrideChecked && (
                            <input
                              type="text"
                              value={feeOverrideReason}
                              onChange={(e) => setFeeOverrideReason(e.target.value)}
                              placeholder={
                                isUiEn
                                  ? 'Override reason (e.g., Promise submitted)'
                                  : 'अपवाद का कारण लिखें (जैसे: अगले हफ्ते भुगतान)'
                              }
                              className="w-full px-2.5 py-1.5 rounded-lg border border-rose-300 bg-white text-[11px]"
                            />
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Step 3: Editable Certificate Details */}
                <div className="bg-white rounded-2xl border border-slate-200 p-3 shadow-2xs space-y-2.5">
                  <div className="text-[11px] font-extrabold text-slate-600 uppercase tracking-wide">
                    {isUiEn ? '3. Verify & Customize Details' : '3. विवरण जाँचें व ज़रूरत अनुसार बदलें'}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <label className="block text-[11px] font-bold text-slate-700">
                      {isUiEn ? 'Student Name' : 'छात्र का नाम'}
                      <input
                        type="text"
                        value={studentName}
                        onChange={(e) => setStudentName(e.target.value)}
                        className="mt-0.5 w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold"
                      />
                    </label>
                    <label className="block text-[11px] font-bold text-slate-700">
                      {isUiEn ? 'Class' : 'कक्षा'}
                      <input
                        type="text"
                        value={className}
                        onChange={(e) => setClassName(e.target.value)}
                        className="mt-0.5 w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold"
                      />
                    </label>
                    <label className="block text-[11px] font-bold text-slate-700">
                      {isUiEn ? "Father's Name" : 'पिता का नाम'}
                      <input
                        type="text"
                        value={fatherName}
                        onChange={(e) => setFatherName(e.target.value)}
                        className="mt-0.5 w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs"
                      />
                    </label>
                    <label className="block text-[11px] font-bold text-slate-700">
                      {isUiEn ? "Mother's Name" : 'माता का नाम'}
                      <input
                        type="text"
                        value={motherName}
                        onChange={(e) => setMotherName(e.target.value)}
                        className="mt-0.5 w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs"
                      />
                    </label>
                    <label className="block text-[11px] font-bold text-slate-700">
                      {isUiEn ? 'Admission No.' : 'प्रवेश संख्या (Admission No.)'}
                      <input
                        type="text"
                        value={admissionNo}
                        onChange={(e) => setAdmissionNo(e.target.value)}
                        className="mt-0.5 w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs"
                      />
                    </label>
                    <label className="block text-[11px] font-bold text-slate-700">
                      {isUiEn ? 'SRN / PEN / APAAR (Optional)' : 'SRN / PEN / APAAR नं. (वैकल्पिक)'}
                      <input
                        type="text"
                        value={srnOrPen}
                        onChange={(e) => setSrnOrPen(e.target.value)}
                        placeholder="e.g. 2145XXXXXXXX"
                        className="mt-0.5 w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs"
                      />
                    </label>
                    <label className="block text-[11px] font-bold text-slate-700">
                      {isUiEn ? 'Date of Birth' : 'जन्मतिथि (DOB)'}
                      <input
                        type="date"
                        value={/^\d{4}-\d{2}-\d{2}$/.test(dob) ? dob : ''}
                        onChange={(e) => setDob(e.target.value)}
                        className="mt-0.5 w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs"
                      />
                    </label>
                    <label className="block text-[11px] font-bold text-slate-700">
                      {isUiEn ? 'DOB in Words' : 'जन्मतिथि शब्दों में'}
                      <input
                        type="text"
                        value={dobWords}
                        onChange={(e) => setDobWords(e.target.value)}
                        className="mt-0.5 w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs"
                      />
                    </label>
                    <label className="block text-[11px] font-bold text-slate-700">
                      {isUiEn ? 'Academic Session' : 'शैक्षणिक सत्र'}
                      <input
                        type="text"
                        value={session}
                        onChange={(e) => setSession(e.target.value)}
                        className="mt-0.5 w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs"
                      />
                    </label>
                    <label className="block text-[11px] font-bold text-slate-700">
                      {isUiEn ? 'Issue Date' : 'जारी दिनांक'}
                      <input
                        type="date"
                        value={issueDate}
                        onChange={(e) => setIssueDate(e.target.value)}
                        className="mt-0.5 w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs"
                      />
                    </label>
                    <label className="sm:col-span-2 block text-[11px] font-bold text-slate-700">
                      {isUiEn ? 'Address / Village' : 'पता / गाँव'}
                      <input
                        type="text"
                        value={address}
                        onChange={(e) => setAddress(e.target.value)}
                        className="mt-0.5 w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs"
                      />
                    </label>

                    {/* Type-specific fields */}
                    {(certType === 'TC' || certType === 'CHARACTER' || certType === 'BONAFIDE') && (
                      <label className="block text-[11px] font-bold text-slate-700">
                        {isUiEn ? 'Conduct / Character' : 'आचरण / चरित्र'}
                        <select
                          value={conduct}
                          onChange={(e) => setConduct(e.target.value)}
                          className="mt-0.5 w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs bg-white"
                        >
                          {CONDUCT_OPTIONS.map((o) => {
                            const val = certLang === 'hi' ? o.valueHi : o.valueEn;
                            return (
                              <option key={o.valueEn} value={val}>
                                {val}
                              </option>
                            );
                          })}
                        </select>
                      </label>
                    )}

                    {(certType === 'BONAFIDE' || certType === 'FEE_CLEARANCE') && (
                      <label className="block text-[11px] font-bold text-slate-700">
                        {isUiEn ? 'Purpose' : 'उद्देश्य (Purpose)'}
                        <input
                          list="cert-purpose-options"
                          value={purpose}
                          onChange={(e) => setPurpose(e.target.value)}
                          className="mt-0.5 w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs"
                        />
                        <datalist id="cert-purpose-options">
                          {BONAFIDE_PURPOSES.map((p) => (
                            <option key={p} value={p} />
                          ))}
                        </datalist>
                      </label>
                    )}

                    {certType === 'TC' && (
                      <>
                        <label className="block text-[11px] font-bold text-slate-700">
                          {isUiEn ? 'Admission Date' : 'प्रवेश तिथि'}
                          <input
                            type="date"
                            value={admissionDate}
                            onChange={(e) => setAdmissionDate(e.target.value)}
                            className="mt-0.5 w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs"
                          />
                        </label>
                        <label className="block text-[11px] font-bold text-slate-700">
                          {isUiEn ? 'Date of Leaving' : 'विद्यालय छोड़ने की तिथि'}
                          <input
                            type="date"
                            value={leavingDate}
                            onChange={(e) => setLeavingDate(e.target.value)}
                            className="mt-0.5 w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs"
                          />
                        </label>
                        <label className="block text-[11px] font-bold text-slate-700">
                          {isUiEn ? 'Promoted To Class' : 'अगली प्रोन्नत कक्षा'}
                          <input
                            type="text"
                            value={promotedTo}
                            onChange={(e) => setPromotedTo(e.target.value)}
                            placeholder={isUiEn ? 'e.g. Class 6' : 'जैसे: कक्षा 6'}
                            className="mt-0.5 w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs"
                          />
                        </label>
                        <label className="block text-[11px] font-bold text-slate-700">
                          {isUiEn ? 'Reason for Leaving' : 'छोड़ने का कारण'}
                          <input
                            list="cert-tc-reasons"
                            value={reasonForLeaving}
                            onChange={(e) => setReasonForLeaving(e.target.value)}
                            className="mt-0.5 w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs"
                          />
                          <datalist id="cert-tc-reasons">
                            {TC_REASONS.map((r) => (
                              <option key={r} value={r} />
                            ))}
                          </datalist>
                        </label>
                        <label className="block text-[11px] font-bold text-slate-700">
                          {isUiEn ? 'Total Working Days' : 'कुल कार्यदिवस'}
                          <input
                            type="number"
                            value={workingDays}
                            onChange={(e) => setWorkingDays(e.target.value)}
                            placeholder="e.g. 210"
                            className="mt-0.5 w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs"
                          />
                        </label>
                        <label className="block text-[11px] font-bold text-slate-700">
                          {isUiEn ? 'Days Present' : 'कुल उपस्थिति दिवस'}
                          <input
                            type="number"
                            value={daysPresent}
                            onChange={(e) => setDaysPresent(e.target.value)}
                            placeholder="e.g. 192"
                            className="mt-0.5 w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs"
                          />
                        </label>
                      </>
                    )}

                    <label className="sm:col-span-2 block text-[11px] font-bold text-slate-700">
                      {isUiEn ? 'Remarks (Optional)' : 'विशेष टिप्पणी (वैकल्पिक)'}
                      <input
                        type="text"
                        value={remarks}
                        onChange={(e) => setRemarks(e.target.value)}
                        className="mt-0.5 w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs"
                      />
                    </label>
                  </div>

                  <label className="flex items-center gap-2 text-xs font-bold text-slate-700 pt-1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={includePhoto}
                      onChange={(e) => setIncludePhoto(e.target.checked)}
                    />
                    <span>
                      {isUiEn
                        ? 'Show student photo on certificate (uses live photo, 0 KB extra DB)'
                        : 'सर्टिफिकेट पर छात्र फ़ोटो दिखाएँ (डेटाबेस में कोई अतिरिक्त KB नहीं)'}
                    </span>
                  </label>
                </div>

                {bannerMsg && (
                  <div
                    className={`p-3 rounded-xl border text-xs font-bold ${
                      bannerMsg.kind === 'success'
                        ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                        : 'bg-rose-50 border-rose-300 text-rose-900'
                    }`}
                  >
                    {bannerMsg.text}
                  </div>
                )}

                {/* Action Buttons */}
                <div className="flex flex-col sm:flex-row gap-2">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={handleIssueAndPrint}
                    className="flex-1 py-2.5 px-4 rounded-xl bg-[#0c2340] hover:bg-[#10316b] text-amber-300 font-extrabold text-xs sm:text-sm shadow-md flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60 transition-colors"
                  >
                    <i className={`fa-solid ${saving ? 'fa-spinner fa-spin' : 'fa-print'}`}></i>
                    <span>
                      {saving
                        ? isUiEn
                          ? 'Saving...'
                          : 'जारी हो रहा है...'
                        : isUiEn
                          ? 'Issue & Print A4 / Save PDF'
                          : 'इश्यू करें व A4 प्रिंट / PDF सेव'}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={handlePrintDraftPreview}
                    className="py-2.5 px-3.5 rounded-xl bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                    title={
                      isUiEn
                        ? 'Prints with DRAFT watermark without consuming a certificate number'
                        : 'बिना नंबर खर्च किए DRAFT वॉटरमार्क के साथ प्रीव्यू प्रिंट करें'
                    }
                  >
                    <i className="fa-solid fa-eye text-amber-600"></i>
                    <span>{isUiEn ? 'Draft Print' : 'ड्राफ्ट प्रीव्यू'}</span>
                  </button>
                </div>
              </div>

              {/* RIGHT: Live A4 Certificate Preview */}
              <div
                className={`lg:col-span-6 ${mobileView === 'form' ? 'hidden lg:block' : ''}`}
              >
                <div className="sticky top-3 bg-white rounded-2xl border-2 border-slate-300 shadow-lg p-3 sm:p-5 overflow-hidden">
                  <div className="flex items-center justify-between text-[11px] font-bold text-slate-500 mb-2.5 pb-2 border-b border-slate-100">
                    <span>
                      <i className="fa-solid fa-file-lines text-amber-600 mr-1"></i>
                      {isUiEn ? 'Live A4 Print Preview' : 'लाइव A4 प्रिंट प्रीव्यू'}
                    </span>
                    <span className="text-[#0c2340] font-black">{previewCertNo}</span>
                  </div>

                  {/* Mini A4 Frame */}
                  <div className="relative border-[3px] border-double border-[#0c2340] p-2 bg-white">
                    <div className="relative border border-amber-500 p-3 sm:p-4 min-h-[420px] flex flex-col justify-between overflow-hidden">
                      {/* Watermark */}
                      <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                        <span className="rotate-[-30deg] text-4xl sm:text-5xl font-black tracking-[0.25em] text-[#0c2340]/[0.045] uppercase select-none whitespace-nowrap">
                          {schoolCfg.schoolShortName || schoolCfg.schoolCode}
                        </span>
                      </div>

                      <div className="relative z-10">
                        {/* Header */}
                        <div className="flex items-center gap-2.5 border-b-2 border-[#0c2340] pb-2.5 mb-2.5">
                          {schoolCfg.schoolLogoUrl ? (
                            <img
                              src={schoolCfg.schoolLogoUrl}
                              alt="Logo"
                              className="w-11 h-11 object-contain rounded-lg border border-slate-200 p-0.5 bg-white shrink-0"
                            />
                          ) : (
                            <div className="w-11 h-11 rounded-lg bg-[#0c2340] text-amber-400 font-black text-xs flex items-center justify-center border border-amber-400 shrink-0">
                              {(schoolCfg.schoolShortName || schoolCfg.schoolCode).slice(0, 4)}
                            </div>
                          )}
                          <div className="flex-1 text-center min-w-0">
                            <div className="text-xs sm:text-sm font-black text-[#0c2340] leading-tight truncate">
                              {schoolCfg.schoolName || schoolCfg.schoolDisplayName}
                            </div>
                            <div className="text-[10px] text-slate-600 truncate">
                              {schoolCfg.schoolAddress || schoolCfg.schoolLocality}
                            </div>
                            <div className="text-[9.5px] text-slate-500">
                              {schoolCfg.schoolPhone ? `${schoolCfg.schoolPhone} • ` : ''}
                              {isHiPreview ? 'सत्र' : 'Session'}: {session}
                            </div>
                          </div>
                        </div>

                        {/* Meta Strip */}
                        <div className="flex items-center justify-between text-[10px] font-bold text-slate-800 mb-2">
                          <span className="bg-slate-50 border border-slate-200 px-2 py-0.5 rounded">
                            {isHiPreview ? 'क्र.' : 'No.'}: <b className="text-[#0c2340]">{previewCertNo}</b>
                          </span>
                          <span className="bg-slate-50 border border-slate-200 px-2 py-0.5 rounded">
                            {isHiPreview ? 'दिनांक' : 'Date'}: {formatIndianDate(issueDate)}
                          </span>
                        </div>

                        {/* Title */}
                        <div className="text-center my-2">
                          <span className="inline-block bg-[#0c2340] text-amber-300 border border-amber-400 px-3 py-1 rounded-md text-[11px] sm:text-xs font-black tracking-wide">
                            {isHiPreview ? activeMeta.titleHi : activeMeta.titleEn}
                          </span>
                        </div>

                        {/* Photo */}
                        {includePhoto && livePhotoUrl && (
                          <img
                            src={livePhotoUrl}
                            alt={studentName}
                            className="float-right ml-2 mb-1 w-14 h-16 object-cover border-2 border-[#0c2340] rounded-sm bg-white"
                          />
                        )}

                        {/* Body Preview */}
                        {certType === 'TC' ? (
                          <div className="space-y-1.5 text-[10.5px] text-slate-800">
                            <p className="leading-relaxed">
                              {isHiPreview ? (
                                <>
                                  प्रमाणित किया जाता है कि <b>{studentName || '—'}</b>, पिता <b>{fatherName || '—'}</b>, माता <b>{motherName || '—'}</b>, इस विद्यालय के नियमित विद्यार्थी रहे/रही हैं।
                                </>
                              ) : (
                                <>
                                  Certified that <b>{studentName || '—'}</b>, S/D of <b>{fatherName || '—'}</b> & <b>{motherName || '—'}</b>, was a bonafide student of this school.
                                </>
                              )}
                            </p>
                            <div className="border border-slate-200 rounded overflow-hidden text-[10px]">
                              {[
                                [isHiPreview ? 'प्रवेश संख्या' : 'Admission No.', admissionNo],
                                [isHiPreview ? 'अंतिम कक्षा' : 'Last Class', className],
                                [isHiPreview ? 'जन्मतिथि' : 'DOB', `${formatIndianDate(dob)}${dobWords ? ` (${dobWords})` : ''}`],
                                [isHiPreview ? 'छोड़ने की तिथि' : 'Leaving Date', formatIndianDate(leavingDate)],
                                [isHiPreview ? 'कारण' : 'Reason', reasonForLeaving],
                                [isHiPreview ? 'आचरण' : 'Conduct', conduct],
                                [
                                  isHiPreview ? 'फ़ीस स्थिति' : 'Fee Status',
                                  pendingFee > 0
                                    ? `${isHiPreview ? 'बकाया' : 'Pending'} ₹${pendingFee.toLocaleString('en-IN')}`
                                    : isHiPreview
                                      ? 'पूर्णतः चुकता'
                                      : 'Cleared',
                                ],
                              ].map(([k, v]) => (
                                <div key={k} className="flex border-b border-slate-200 last:border-b-0">
                                  <div className="w-2/5 bg-slate-50 px-2 py-1 font-bold">{k}</div>
                                  <div className="w-3/5 px-2 py-1 font-semibold truncate">{v || '—'}</div>
                                </div>
                              ))}
                            </div>
                          </div>
                        ) : certType === 'BONAFIDE' ? (
                          <div className="text-[11px] leading-[1.85] text-slate-800 space-y-2 py-2 text-justify">
                            <p>
                              {isHiPreview ? (
                                <>
                                  यह प्रमाणित किया जाता है कि <b>{studentName || '—'}</b>, सुपुत्र/सुपुत्री <b>{fatherName || '—'}</b> एवं माता <b>{motherName || '—'}</b>, निवासी <b>{address || '—'}</b>, सत्र <b>{session}</b> में कक्षा <b>{className || '—'}</b> (प्रवेश नं.: <b>{admissionNo || '—'}</b>) के नियमित छात्र/छात्रा हैं।
                                </>
                              ) : (
                                <>
                                  This is to certify that <b>{studentName || '—'}</b>, son/daughter of Mr. <b>{fatherName || '—'}</b> and Mrs. <b>{motherName || '—'}</b>, residing at <b>{address || '—'}</b>, is a bonafide student of Class <b>{className || '—'}</b> (Adm. No.: <b>{admissionNo || '—'}</b>) for session <b>{session}</b>.
                                </>
                              )}
                            </p>
                            <p>
                              {isHiPreview ? (
                                <>
                                  जन्मतिथि: <b>{formatIndianDate(dob) || '—'}</b> {dobWords ? `(${dobWords})` : ''}। उद्देश्य: <b>{purpose}</b>।
                                </>
                              ) : (
                                <>
                                  Date of Birth: <b>{formatIndianDate(dob) || '—'}</b> {dobWords ? `(${dobWords})` : ''}. Purpose: <b>{purpose}</b>.
                                </>
                              )}
                            </p>
                          </div>
                        ) : certType === 'CHARACTER' ? (
                          <div className="text-[11px] leading-[1.85] text-slate-800 space-y-2 py-2 text-justify">
                            <p>
                              {isHiPreview ? (
                                <>
                                  यह प्रमाणित किया जाता है कि <b>{studentName || '—'}</b>, सुपुत्र/सुपुत्री <b>{fatherName || '—'}</b> एवं माता <b>{motherName || '—'}</b>, कक्षा <b>{className || '—'}</b> (प्रवेश नं.: <b>{admissionNo || '—'}</b>), का अध्ययन काल के दौरान नैतिक चरित्र एवं सामान्य आचरण <b>{conduct}</b> रहा है।
                                </>
                              ) : (
                                <>
                                  This is to certify that <b>{studentName || '—'}</b>, son/daughter of Mr. <b>{fatherName || '—'}</b> and Mrs. <b>{motherName || '—'}</b>, Class <b>{className || '—'}</b> (Adm. No.: <b>{admissionNo || '—'}</b>), bears a <b>{conduct}</b> moral character and conduct.
                                </>
                              )}
                            </p>
                            <p>
                              {isHiPreview
                                ? 'विद्यालय परिवार उनके उज्ज्वल भविष्य की कामना करता है।'
                                : 'We wish him/her every success in future endeavors.'}
                            </p>
                          </div>
                        ) : (
                          <div className="text-[11px] leading-[1.8] text-slate-800 space-y-2.5 py-2 text-justify">
                            <p>
                              {isHiPreview ? (
                                <>
                                  प्रमाणित किया जाता है कि <b>{studentName || '—'}</b>, पिता <b>{fatherName || '—'}</b>, कक्षा <b>{className || '—'}</b> (प्रवेश नं.: <b>{admissionNo || '—'}</b>) के सत्र <b>{session}</b> शुल्क खाते की जाँच की गई है।
                                </>
                              ) : (
                                <>
                                  Certified that the fee account of <b>{studentName || '—'}</b>, S/D of <b>{fatherName || '—'}</b>, Class <b>{className || '—'}</b> (Adm. No.: <b>{admissionNo || '—'}</b>), for session <b>{session}</b> has been verified.
                                </>
                              )}
                            </p>
                            <div
                              className={`p-2 rounded-lg border text-center font-extrabold text-[10.5px] ${
                                pendingFee <= 0
                                  ? 'bg-emerald-50 border-emerald-400 text-emerald-800'
                                  : 'bg-amber-50 border-amber-400 text-amber-900'
                              }`}
                            >
                              {pendingFee <= 0
                                ? isHiPreview
                                  ? '✓ समस्त शुल्क चुकता (ALL DUES CLEARED)'
                                  : '✓ ALL DUES CLEARED (₹0 PENDING)'
                                : isHiPreview
                                  ? `⚠ बकाया राशि: ₹${pendingFee.toLocaleString('en-IN')}`
                                  : `⚠ Pending Balance: ₹${pendingFee.toLocaleString('en-IN')}`}
                            </div>
                          </div>
                        )}
                      </div>

                      {/* Footer Signatures */}
                      <div className="relative z-10 mt-5 pt-3 border-t border-dashed border-slate-300 flex items-end justify-between gap-2 text-[9px] font-bold text-slate-700 clear-both">
                        <div className="flex items-center gap-1.5">
                          {previewQr && (
                            <img
                              src={previewQr}
                              alt="QR"
                              className="w-11 h-11 border border-slate-200 rounded p-0.5 bg-white"
                            />
                          )}
                          <div className="leading-tight text-[8.5px] text-slate-500">
                            <div className="font-extrabold text-[#0c2340]">QR VERIFY</div>
                            <div>{previewCertNo}</div>
                          </div>
                        </div>
                        <div className="text-center border-t border-slate-400 pt-1 px-2">
                          {isHiPreview ? 'लिपिक' : 'Clerk'}
                        </div>
                        <div className="w-11 h-11 rounded-full border border-dashed border-slate-400 flex items-center justify-center text-[7px] text-slate-400 text-center leading-tight">
                          {isHiPreview ? 'मुहर' : 'SEAL'}
                        </div>
                        <div className="text-center border-t border-[#0c2340] pt-1 px-2 text-[#0c2340] font-extrabold">
                          {isHiPreview ? 'प्रधानाचार्य' : 'Principal'}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          ) : (
            /* REGISTER TAB */
            <div className="p-3 sm:p-5 space-y-3">
              <div className="bg-white rounded-2xl border border-slate-200 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div className="flex flex-wrap items-center gap-2 flex-1">
                  <input
                    type="text"
                    value={regSearch}
                    onChange={(e) => setRegSearch(e.target.value)}
                    placeholder={
                      isUiEn
                        ? 'Search cert no., student, admission no...'
                        : 'सर्टिफिकेट नं., छात्र नाम या प्रवेश नं. खोजें...'
                    }
                    className="flex-1 min-w-[200px] px-3 py-2 rounded-lg border border-slate-300 text-xs"
                  />
                  <select
                    value={regTypeFilter}
                    onChange={(e) => setRegTypeFilter(e.target.value as 'all' | CertificateType)}
                    className="px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-bold"
                  >
                    <option value="all">{isUiEn ? 'All Types' : 'सभी प्रकार'}</option>
                    {CERT_TYPE_ORDER.map((t) => (
                      <option key={t} value={t}>
                        {isUiEn ? CERT_TYPES_META[t].labelEn : CERT_TYPES_META[t].labelHi}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="text-[11px] font-bold text-slate-600 bg-slate-50 border border-slate-200 px-3 py-1.5 rounded-lg shrink-0">
                  <i className="fa-solid fa-database text-emerald-600 mr-1.5"></i>
                  {isUiEn ? 'DB Size:' : 'डेटाबेस साइज़:'}{' '}
                  <span className="text-emerald-700 font-black">{registerFootprintKb} KB</span>
                </div>
              </div>

              {loadingRegister ? (
                <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center text-xs font-bold text-slate-500">
                  <i className="fa-solid fa-spinner fa-spin mr-2"></i>
                  {isUiEn ? 'Loading certificate register...' : 'सर्टिफिकेट रजिस्टर लोड हो रहा है...'}
                </div>
              ) : filteredRegister.length === 0 ? (
                <div className="bg-white rounded-2xl border border-dashed border-slate-300 p-10 text-center text-xs font-semibold text-slate-500">
                  {isUiEn
                    ? 'No certificates issued yet. Generate your first TC, Bonafide, Character, or Fee Clearance certificate!'
                    : 'अभी तक कोई सर्टिफिकेट जारी नहीं हुआ है। पहला सर्टिफिकेट बनाएँ!'}
                </div>
              ) : (
                <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-2xs">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase text-[10px]">
                        <tr>
                          <th className="px-3 py-2.5">{isUiEn ? 'Cert No.' : 'सर्टिफिकेट क्र.'}</th>
                          <th className="px-3 py-2.5">{isUiEn ? 'Type' : 'प्रकार'}</th>
                          <th className="px-3 py-2.5">{isUiEn ? 'Student' : 'छात्र'}</th>
                          <th className="px-3 py-2.5">{isUiEn ? 'Class / Adm.' : 'कक्षा / प्रवेश'}</th>
                          <th className="px-3 py-2.5">{isUiEn ? 'Date' : 'दिनांक'}</th>
                          <th className="px-3 py-2.5">{isUiEn ? 'Status' : 'स्थिति'}</th>
                          <th className="px-3 py-2.5 text-right">{isUiEn ? 'Actions' : 'कार्रवाई'}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {filteredRegister.map((rec) => {
                          const m = CERT_TYPES_META[rec.type] || CERT_TYPES_META.BONAFIDE;
                          const isVoid = rec.status === 'void';
                          return (
                            <tr key={rec.recordKey} className={isVoid ? 'bg-rose-50/40' : 'hover:bg-slate-50/70'}>
                              <td className="px-3 py-2.5 font-extrabold text-[#0c2340] whitespace-nowrap">
                                {rec.certificateNo}
                              </td>
                              <td className="px-3 py-2.5 whitespace-nowrap">
                                <span className={`inline-block px-2 py-0.5 rounded border text-[10px] font-bold ${m.accentClass}`}>
                                  {isUiEn ? m.labelEn : m.labelHi}
                                </span>
                              </td>
                              <td className="px-3 py-2.5">
                                <div className="font-bold text-slate-900">{rec.studentName}</div>
                                <div className="text-[10px] text-slate-500">{rec.fatherName}</div>
                              </td>
                              <td className="px-3 py-2.5 whitespace-nowrap text-slate-700">
                                {rec.className} {rec.admissionNo ? `(${rec.admissionNo})` : ''}
                              </td>
                              <td className="px-3 py-2.5 whitespace-nowrap text-slate-600">
                                {formatIndianDate(rec.issueDate)}
                              </td>
                              <td className="px-3 py-2.5 whitespace-nowrap">
                                {isVoid ? (
                                  <span
                                    className="px-2 py-0.5 rounded bg-rose-100 text-rose-800 text-[10px] font-bold"
                                    title={rec.voidReason || ''}
                                  >
                                    {isUiEn ? 'VOID' : 'रद्द'}
                                  </span>
                                ) : (
                                  <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                                    {isUiEn ? 'ISSUED' : 'जारी'}
                                  </span>
                                )}
                              </td>
                              <td className="px-3 py-2.5 text-right whitespace-nowrap">
                                {voidTargetKey === rec.recordKey ? (
                                  <div className="inline-flex items-center gap-1">
                                    <input
                                      type="text"
                                      value={voidReasonInput}
                                      onChange={(e) => setVoidReasonInput(e.target.value)}
                                      placeholder={isUiEn ? 'Reason' : 'कारण'}
                                      className="w-28 px-2 py-1 border border-rose-300 rounded text-[11px]"
                                    />
                                    <button
                                      type="button"
                                      onClick={() => handleConfirmVoid(rec.recordKey)}
                                      className="px-2 py-1 rounded bg-rose-600 text-white text-[10px] font-bold cursor-pointer"
                                    >
                                      {isUiEn ? 'Confirm' : 'रद्द'}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setVoidTargetKey(null)}
                                      className="px-1.5 py-1 rounded bg-slate-200 text-slate-700 text-[10px] font-bold cursor-pointer"
                                    >
                                      ✕
                                    </button>
                                  </div>
                                ) : (
                                  <div className="inline-flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => handleReprintSaved(rec)}
                                      className="px-2.5 py-1 rounded-lg bg-[#0c2340] hover:bg-[#10316b] text-amber-300 text-[11px] font-bold cursor-pointer flex items-center gap-1"
                                    >
                                      <i className="fa-solid fa-print"></i>
                                      <span>{isUiEn ? 'Print' : 'प्रिंट'}</span>
                                    </button>
                                    {!isVoid && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setVoidTargetKey(rec.recordKey);
                                          setVoidReasonInput('');
                                        }}
                                        className="px-2 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[11px] font-bold cursor-pointer"
                                        title={isUiEn ? 'Mark as Void' : 'रद्द करें'}
                                      >
                                        <i className="fa-solid fa-ban"></i>
                                      </button>
                                    )}
                                  </div>
                                )}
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
