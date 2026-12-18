import React, { useState, useEffect, useRef } from 'react';
import QRCode from 'qrcode';
import { Student } from '../App';
import { formatStudentPhotoUrl } from './StudentAvatar';
import { getStudentMonthlyDiscount, isFreeStudent, tagStudentWaiver } from '../utils/feeMaster';
import { getAppsScriptUrl } from '../utils/busTrackingService';
import {
  compressStudentPhotoForUpload,
  uploadStudentPhotoToDrive,
  CompressedStudentPhoto,
} from '../utils/studentPhotoUpload';
import { isClassDisabledForSchool, loadLocalAcademicsConfig } from '../utils/academicsHelper';

export interface NewStudentData {
  Student_ID: string;
  Admission_Number: string;
  Roll_Number: string;
  Student_Name: string;
  Class: string;
  Father_Name: string;
  Mother_Name: string;
  Parent_Mobile: string;
  'Village/rRoute'?: string;
  Balance_Amount?: number | string;
  Session_Start_Month?: string;
  Gender?: string;
  Student_Photo?: string;
}

export const ACADEMIC_MONTH_OPTIONS = [
  { value: 'April', label: 'April (अप्रैल - सत्र प्रारंभ)' },
  { value: 'May', label: 'May (मई)' },
  { value: 'June', label: 'June (जून)' },
  { value: 'July', label: 'July (जुलाई - नया प्रवेश)' },
  { value: 'August', label: 'August (अगस्त)' },
  { value: 'September', label: 'September (सितंबर)' },
  { value: 'October', label: 'October (अक्टूबर)' },
  { value: 'November', label: 'November (नवंबर)' },
  { value: 'December', label: 'December (दिसंबर)' },
  { value: 'January', label: 'January (जनवरी)' },
  { value: 'February', label: 'February (फरवरी)' },
  { value: 'March', label: 'March (मार्च)' },
];

interface AddStudentModalProps {
  isOpen: boolean;
  onClose: () => void;
  onStudentAdded: (student: Student, sendWhatsApp: boolean) => Promise<any> | void;
  existingStudents: Student[];
  studentToEdit?: Student | null;
  classMap?: Record<string, string>;
  getClassName?: (c: string | undefined | null) => string;
  onOpenSyncSettings?: () => void;
  disabledClassKeys?: string[];
}

export const AddStudentModal: React.FC<AddStudentModalProps> = ({
  isOpen,
  onClose,
  onStudentAdded,
  existingStudents,
  studentToEdit,
  classMap = {},
  getClassName = (c) => c || 'N/A',
  onOpenSyncSettings,
  disabledClassKeys,
}) => {
  // Form Fields
  const [studentId, setStudentId] = useState<string>('');
  const [admissionNumber, setAdmissionNumber] = useState<string>('');
  const [rollNumber, setRollNumber] = useState<string>('');
  const [studentName, setStudentName] = useState<string>('');
  const [selectedClass, setSelectedClass] = useState<string>('C5');
  const [fatherName, setFatherName] = useState<string>('');
  const [motherName, setMotherName] = useState<string>('');
  const [parentMobile, setParentMobile] = useState<string>('');
  const [villageRoute, setVillageRoute] = useState<string>('');
  const [openingBalance, setOpeningBalance] = useState<string>('0');
  const [feeDiscount, setFeeDiscount] = useState<string>('0');
  const [isFeeWaived, setIsFeeWaived] = useState<boolean>(false);
  const [sessionStartMonth, setSessionStartMonth] = useState<string>('April');
  const [gender, setGender] = useState<string>('');
  const [studentPhotoUrl, setStudentPhotoUrl] = useState<string>('');
  const [photoProcessingState, setPhotoProcessingState] = useState<'idle' | 'compressing' | 'uploading'>('idle');
  const [photoUploadStatus, setPhotoUploadStatus] = useState<{
    mode: 'drive' | 'sheet_compact';
    sizeKb: number;
    driveError?: string;
  } | null>(null);
  const [photoUploadError, setPhotoUploadError] = useState<string | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const lastCompressedRef = useRef<CompressedStudentPhoto | null>(null);

  const photoCompressing = photoProcessingState !== 'idle';

  const runDriveUploadForCompressed = async (compressed: CompressedStudentPhoto) => {
    setPhotoProcessingState('uploading');
    setPhotoUploadError(null);
    try {
      const result = await uploadStudentPhotoToDrive({
        compressed,
        studentId: studentId.trim() || `S-${Date.now()}`,
        studentName: studentName.trim(),
        appsScriptUrl: getAppsScriptUrl(),
      });
      setStudentPhotoUrl(result.url);
      setPhotoUploadStatus({
        mode: result.mode,
        sizeKb: result.sizeKb,
        driveError: result.driveError,
      });
    } catch (err: any) {
      setStudentPhotoUrl(compressed.compactDataUrl);
      setPhotoUploadStatus({
        mode: 'sheet_compact',
        sizeKb: compressed.compactKb,
        driveError: err?.message || 'Drive अपलोड विफल रहा।',
      });
    } finally {
      setPhotoProcessingState('idle');
    }
  };

  const handlePhotoFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setPhotoProcessingState('compressing');
    setPhotoUploadError(null);
    setPhotoUploadStatus(null);
    try {
      const compressed = await compressStudentPhotoForUpload(file);
      lastCompressedRef.current = compressed;
      // Show crisp thumbnail immediately while uploading to Drive
      setStudentPhotoUrl(compressed.compactDataUrl);
      await runDriveUploadForCompressed(compressed);
    } catch (err: any) {
      setPhotoUploadError(err?.message || 'फ़ोटो प्रोसेस नहीं हो सकी।');
      setPhotoProcessingState('idle');
    }
  };

  const handleRetryDriveUpload = async () => {
    if (!lastCompressedRef.current || photoCompressing) return;
    await runDriveUploadForCompressed(lastCompressedRef.current);
  };

  const [sendWelcomeWhatsApp, setSendWelcomeWhatsApp] = useState<boolean>(true);

  const [qrPreviewUrl, setQrPreviewUrl] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedRow, setCopiedRow] = useState<boolean>(false);
  const [syncStatus, setSyncStatus] = useState<{ state: 'idle' | 'syncing' | 'success' | 'warning'; message?: string; details?: string } | null>(null);

  // Copy row formatted for direct paste into Google Sheet as a zero-downtime backup
  const handleCopyRowForSheet = () => {
    const qrFormula = `=IMAGE(CONCATENATE("https://api.qrserver.com/v1/create-qr-code/?data=", "${studentId.trim()}", "&size=250x250"))`;
    const rowValues = [
      studentId.trim(),
      admissionNumber.trim(),
      rollNumber.trim(),
      studentName.trim(),
      selectedClass,
      fatherName.trim(),
      motherName.trim(),
      parentMobile.trim(),
      studentPhotoUrl.trim(),
      villageRoute.trim(),
      '', // Adhar_Card
      '', // Adhar_Photo
      openingBalance ? String(openingBalance) : '0',
      sessionStartMonth || 'April',
      qrFormula,
    ];
    const tsv = rowValues.join('\t');
    try {
      navigator.clipboard.writeText(tsv).then(() => {
        setCopiedRow(true);
        setTimeout(() => setCopiedRow(false), 3000);
      });
    } catch {
      const ta = document.createElement('textarea');
      ta.value = tsv;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      setCopiedRow(true);
      setTimeout(() => setCopiedRow(false), 3000);
    }
  };

  // Available classes list filtered by school's active classes (still preserves studentToEdit.Class)
  const effectiveDisabledKeys =
    disabledClassKeys !== undefined
      ? disabledClassKeys
      : loadLocalAcademicsConfig().disabledClassKeys || [];

  const classKeys = (
    Object.keys(classMap).length > 0
      ? Object.keys(classMap)
      : ['C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7', 'C8', 'C9', 'C10', 'C11', 'C12']
  ).filter((k) => {
    if (studentToEdit?.Class && k.trim().toUpperCase() === String(studentToEdit.Class).trim().toUpperCase()) {
      return true;
    }
    return !isClassDisabledForSchool(k, effectiveDisabledKeys);
  });

  // Initialize and auto-generate unique Student ID & Roll Number or populate edit values
  useEffect(() => {
    if (isOpen) {
      setErrorMsg(null);
      setSyncStatus(null);
      setIsSubmitting(false);
      setPhotoProcessingState('idle');
      setPhotoUploadStatus(null);
      setPhotoUploadError(null);
      lastCompressedRef.current = null;

      if (studentToEdit) {
        setStudentId(String(studentToEdit.Student_ID || ''));
        setAdmissionNumber(String(studentToEdit.Admission_Number || ''));
        setRollNumber(String(studentToEdit.Roll_Number || ''));
        setStudentName(studentToEdit.Student_Name || '');
        setSelectedClass(studentToEdit.Class || 'C5');
        setFatherName(studentToEdit.Father_Name || '');
        setMotherName(studentToEdit.Mother_Name || '');
        setParentMobile(String(studentToEdit.Parent_Mobile || ''));
        setVillageRoute(studentToEdit['Village/rRoute'] || studentToEdit.Village || '');
        setOpeningBalance(studentToEdit.Balance_Amount !== undefined ? String(studentToEdit.Balance_Amount) : '0');
        const mapDisc = getStudentMonthlyDiscount(studentToEdit as any).monthlyDiscount;
        const fallbackDisc = studentToEdit.Discount !== undefined && studentToEdit.Discount !== null ? String(studentToEdit.Discount) : (studentToEdit.Monthly_Discount !== undefined && studentToEdit.Monthly_Discount !== null ? String(studentToEdit.Monthly_Discount) : '0');
        setFeeDiscount(mapDisc > 0 ? String(mapDisc) : fallbackDisc);
        setIsFeeWaived(isFreeStudent(studentToEdit as any).isFree);
        setSessionStartMonth(studentToEdit.Session_Start_Month || 'April');
        setGender(String(studentToEdit.Gender || studentToEdit.gender || '').trim());
        setStudentPhotoUrl(studentToEdit.Student_Photo || '');
        setSendWelcomeWhatsApp(false);
      } else {
        // Auto-generate unique Student ID (e.g. S-1082)
        let maxNum = 1000;
        let maxAdm = 100;
        let maxRollInClass = 0;

        existingStudents.forEach((s) => {
          // Parse ID
          const sidStr = String(s.Student_ID || '').replace(/\D/g, '');
          if (sidStr) {
            const num = parseInt(sidStr, 10);
            if (!isNaN(num) && num > maxNum) maxNum = num;
          }

          // Parse Admission Number
          const admStr = String(s.Admission_Number || '').replace(/\D/g, '');
          if (admStr) {
            const admNum = parseInt(admStr, 10);
            if (!isNaN(admNum) && admNum > maxAdm) maxAdm = admNum;
          }

          // Parse Roll in same class
          if (s.Class === selectedClass) {
            const rNum = parseInt(String(s.Roll_Number || '0'), 10);
            if (!isNaN(rNum) && rNum > maxRollInClass) maxRollInClass = rNum;
          }
        });

        const nextId = `S-${maxNum + 1}`;
        const nextAdm = String(maxAdm + 1);
        const nextRoll = String(maxRollInClass + 1);

        setStudentId(nextId);
        setAdmissionNumber(nextAdm);
        setRollNumber(nextRoll);
        setStudentName('');
        setFatherName('');
        setMotherName('');
        setParentMobile('');
        setVillageRoute('');
        setOpeningBalance('0');
        setFeeDiscount('0');
        setIsFeeWaived(false);
        setSessionStartMonth('April');
        setGender('');
        setStudentPhotoUrl('');
        setSendWelcomeWhatsApp(true);
      }
    }
  }, [isOpen, studentToEdit]);

  // Recalculate suggested roll number when class changes
  const handleClassChange = (newCls: string) => {
    setSelectedClass(newCls);
    let maxRoll = 0;
    existingStudents.forEach((s) => {
      if (s.Class === newCls) {
        const rNum = parseInt(String(s.Roll_Number || '0'), 10);
        if (!isNaN(rNum) && rNum > maxRoll) maxRoll = rNum;
      }
    });
    setRollNumber(String(maxRoll + 1));
  };

  // Generate QR Code preview for Student_ID
  useEffect(() => {
    let active = true;
    if (studentId.trim()) {
      QRCode.toDataURL(studentId.trim(), {
        width: 180,
        margin: 1.5,
        color: {
          dark: '#0c2340',
          light: '#ffffff',
        },
        errorCorrectionLevel: 'H',
      })
        .then((url) => {
          if (active) setQrPreviewUrl(url);
        })
        .catch(() => {});
    } else {
      setQrPreviewUrl('');
    }
    return () => {
      active = false;
    };
  }, [studentId]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    const sName = studentName.trim();
    const sId = studentId.trim();
    const admNo = admissionNumber.trim();
    const rollNo = rollNumber.trim();
    const mobile = parentMobile.replace(/\D/g, '');

    if (!sName) {
      setErrorMsg('कृपया छात्र का पूरा नाम दर्ज करें।');
      return;
    }
    if (!sId) {
      setErrorMsg('कृपया वैध Student ID दर्ज करें।');
      return;
    }
    if (mobile.length > 0 && mobile.length < 10) {
      setErrorMsg('मोबाइल नंबर कम से कम 10 अंकों का होना चाहिए।');
      return;
    }

    // Check ID duplicate in current memory (skip if editing this exact student)
    const isDuplicate = existingStudents.some((s) => {
      if (studentToEdit) {
        const editId = String(studentToEdit.Student_ID || '').toLowerCase().trim();
        const currentCheckId = String(s.Student_ID || '').toLowerCase().trim();
        if (editId && currentCheckId === editId) {
          return false;
        }
      }
      return String(s.Student_ID || '').toLowerCase().trim() === sId.toLowerCase();
    });
    if (isDuplicate) {
      setErrorMsg(`Student ID "${sId}" पहले से किसी अन्य छात्र के पास है। कृपया दूसरा ID दें।`);
      return;
    }

    setIsSubmitting(true);
    setSyncStatus({ state: 'syncing', message: 'छात्र को ऐप व Google Sheet में सुरक्षित किया जा रहा है...' });

    try {
      const generatedQrUrl = `https://api.qrserver.com/v1/create-qr-code/?data=${encodeURIComponent(sId)}&size=250x250`;

      const newStudent: Student = {
        Student_ID: sId,
        Admission_Number: admNo || String(Date.now().toString().slice(-4)),
        Roll_Number: rollNo || '1',
        Student_Name: sName,
        Class: selectedClass,
        Father_Name: fatherName.trim(),
        Mother_Name: motherName.trim(),
        Parent_Mobile: mobile || parentMobile.trim(),
        'Village/rRoute': villageRoute.trim(),
        Village: villageRoute.trim(),
        Balance_Amount: openingBalance ? parseFloat(openingBalance) || 0 : 0,
        Discount: feeDiscount ? parseFloat(feeDiscount) || 0 : 0,
        Monthly_Discount: feeDiscount ? parseFloat(feeDiscount) || 0 : 0,
        Fee_Discount: feeDiscount ? parseFloat(feeDiscount) || 0 : 0,
        Session_Start_Month: sessionStartMonth || 'April',
        Gender: gender || '',
        Fee_Waiver: isFeeWaived ? 'TRUE' : 'FALSE',
        Is_Free_Student: isFeeWaived,
        Student_Photo: studentPhotoUrl.trim(),
        'QR code': generatedQrUrl,
        'QR_code': generatedQrUrl,
        QRCode: generatedQrUrl,
      };

      const monthlyDiscNum = feeDiscount ? Math.max(0, Math.round(parseFloat(feeDiscount) || 0)) : 0;
      if (studentToEdit || isFeeWaived || monthlyDiscNum > 0) {
        tagStudentWaiver(
          sId,
          isFeeWaived,
          isFeeWaived
            ? 'Tuition Fee Waived (केवल ट्यूशन फीस माफ)'
            : monthlyDiscNum > 0
            ? `स्थायी मासिक छूट ₹${monthlyDiscNum}/माह`
            : '',
          isFeeWaived ? 0 : monthlyDiscNum
        );
      }

      const result: any = await onStudentAdded(newStudent, sendWelcomeWhatsApp);
      setIsSubmitting(false);

      if (result && result.success) {
        setSyncStatus({
          state: 'success',
          message: `✅ छात्र ${sName} Google Sheet ('Students' टैब) और पोर्टल में सफलतापूर्वक जुड़ गया है!`,
        });
        setTimeout(() => {
          onClose();
        }, 1800);
      } else {
        setSyncStatus({
          state: 'warning',
          message: `⚡ छात्र ${sName} ऐप में सुरक्षित हो गया है! Google Sheet सिंक लंबित है।`,
          details: result?.error || 'Google Apps Script URL अथवा परमिशन की जांच करें।',
        });
      }
    } catch (err: any) {
      setIsSubmitting(false);
      setErrorMsg(err.message || 'छात्र रिकॉर्ड जोड़ने में त्रुटि हुई।');
      setSyncStatus(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center p-3 sm:p-4 bg-slate-950/70 backdrop-blur-xs overflow-y-auto animate-fadeIn">
      <div className="bg-white rounded-3xl shadow-2xl border border-slate-200 w-full max-w-2xl max-h-[92vh] my-auto flex flex-col overflow-hidden">
        {/* Modal Header */}
        <div className="bg-gradient-to-r from-[#0c2340] via-[#10316b] to-[#0c2340] text-white p-5 px-6 flex items-center justify-between shrink-0 border-b-2 border-amber-400">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-amber-400 text-slate-950 flex items-center justify-center text-xl font-black shadow-md border-2 border-amber-200">
              <i className={`fa-solid ${studentToEdit ? 'fa-user-pen' : 'fa-user-plus'}`}></i>
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-[10px] uppercase tracking-wider font-extrabold bg-amber-400 text-slate-950 px-2 py-0.5 rounded-full">
                  स्कूल प्रबंधक (Manager Portal)
                </span>
                <span className="text-xs text-amber-200 font-medium">{studentToEdit ? 'Edit Profile' : 'New Admission'}</span>
              </div>
              <h3 className="text-lg font-extrabold text-white mt-0.5">
                {studentToEdit ? 'छात्र विवरण संपादित करें (Edit Student)' : 'नया छात्र जोड़ें (Add New Student)'}
              </h3>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center text-sm transition-colors cursor-pointer"
          >
            ✕
          </button>
        </div>

        {/* Modal Body / Form */}
        <form onSubmit={handleSubmit} className="overflow-y-auto p-5 sm:p-6 space-y-4 flex-1">
          {/* Live Sync Status Banner */}
          {syncStatus && (
            <div
              className={`p-3.5 rounded-2xl border text-xs space-y-2 ${
                syncStatus.state === 'success'
                  ? 'bg-emerald-50 border-emerald-300 text-emerald-950'
                  : syncStatus.state === 'warning'
                  ? 'bg-amber-50 border-amber-300 text-amber-950'
                  : 'bg-blue-50 border-blue-300 text-blue-950'
              }`}
            >
              <div className="flex items-center gap-2 font-bold">
                {syncStatus.state === 'syncing' && <i className="fa-solid fa-spinner fa-spin text-blue-600"></i>}
                {syncStatus.state === 'success' && <i className="fa-solid fa-circle-check text-emerald-600 text-sm"></i>}
                {syncStatus.state === 'warning' && <i className="fa-solid fa-triangle-exclamation text-amber-600 text-sm"></i>}
                <span>{syncStatus.message}</span>
              </div>
              {syncStatus.details && (
                <div className="text-[11px] text-amber-900 bg-white/60 p-2 rounded-xl">
                  {syncStatus.details}
                </div>
              )}
              {syncStatus.state === 'warning' && (
                <div className="flex items-center gap-2 pt-1 flex-wrap">
                  <button
                    type="button"
                    onClick={handleCopyRowForSheet}
                    className="px-2.5 py-1 bg-amber-600 hover:bg-amber-700 text-white rounded-lg font-bold text-[11px] flex items-center gap-1 cursor-pointer shadow-2xs"
                  >
                    <i className="fa-solid fa-copy"></i>
                    <span>{copiedRow ? 'कॉपी हो गई ✓' : 'Sheet रो कॉपी करें'}</span>
                  </button>
                  {onOpenSyncSettings && (
                    <button
                      type="button"
                      onClick={onOpenSyncSettings}
                      className="px-2.5 py-1 bg-white hover:bg-amber-100 text-amber-900 border border-amber-300 rounded-lg font-bold text-[11px] flex items-center gap-1 cursor-pointer"
                    >
                      <i className="fa-solid fa-gear"></i>
                      <span>सिंक सेटिंग्स</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={onClose}
                    className="px-2.5 py-1 bg-slate-200 hover:bg-slate-300 text-slate-800 rounded-lg font-bold text-[11px] cursor-pointer"
                  >
                    बंद करें
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Google Sheets Sync Diagnostic Banner */}
          <div className="p-3 bg-blue-50/80 border border-blue-200 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs text-blue-900">
            <div className="flex items-center gap-2">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 shrink-0 animate-pulse"></span>
              <span className="font-semibold">
                छात्र Google Sheet के <strong>'Students'</strong> टैब में लाइव दर्ज होगा।
              </span>
            </div>
            {onOpenSyncSettings && (
              <button
                type="button"
                onClick={onOpenSyncSettings}
                className="text-xs font-bold text-blue-700 hover:text-blue-900 underline flex items-center gap-1 self-start sm:self-auto cursor-pointer"
              >
                <i className="fa-solid fa-gear text-[11px]"></i>
                <span>Google Sheet Sync सेटिंग्स</span>
              </button>
            )}
          </div>

          {errorMsg && (
            <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-800 flex items-start gap-2.5">
              <i className="fa-solid fa-triangle-exclamation text-rose-600 text-sm mt-0.5 shrink-0"></i>
              <div className="flex-1 font-semibold">{errorMsg}</div>
            </div>
          )}

          {/* Top Quick Bar: Student ID & QR Preview */}
          <div className="p-3.5 bg-slate-50 rounded-2xl border border-slate-200 flex flex-col sm:flex-row items-center gap-4">
            {Boolean(qrPreviewUrl && qrPreviewUrl.trim()) ? (
              <div className="p-1 bg-white rounded-xl border border-slate-300 shadow-2xs shrink-0 text-center">
                <img src={qrPreviewUrl || undefined} alt="QR" className="w-20 h-20 rounded-lg mx-auto" />
                <span className="text-[9px] font-mono text-slate-500 font-bold block mt-0.5">
                  {studentId || 'STUDENT QR'}
                </span>
              </div>
            ) : (
              <div className="w-20 h-20 bg-slate-200 rounded-xl flex items-center justify-center text-slate-400 text-2xl shrink-0">
                <i className="fa-solid fa-qrcode"></i>
              </div>
            )}

            <div className="flex-1 w-full space-y-2">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1 flex items-center justify-between">
                    <span>Student ID <span className="text-rose-500">*</span></span>
                    {Boolean(studentToEdit) && (
                      <span className="text-[9px] text-blue-700 bg-blue-50 px-1.5 py-0.5 rounded font-bold border border-blue-200">
                        🔒 सुरक्षित (Locked)
                      </span>
                    )}
                  </label>
                  <input
                    type="text"
                    value={studentId}
                    onChange={(e) => setStudentId(e.target.value)}
                    required
                    readOnly={Boolean(studentToEdit)}
                    placeholder="उदा. S-1083"
                    className={`w-full px-3 py-2 text-xs font-mono font-bold rounded-lg border ${
                      studentToEdit
                        ? 'border-slate-300 bg-slate-100 text-slate-700 cursor-not-allowed select-none'
                        : 'border-slate-300 focus:border-blue-900 bg-white'
                    }`}
                    title={studentToEdit ? 'छात्र की आईडी उसी पंक्ति (Row) में अपडेट करने के लिए सुरक्षित रखी गई है।' : undefined}
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    Admission No (प्रवेश सं.)
                  </label>
                  <input
                    type="text"
                    value={admissionNumber}
                    onChange={(e) => setAdmissionNumber(e.target.value)}
                    placeholder="उदा. 450"
                    className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 focus:border-blue-900 bg-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    Roll No (अनुक्रमांक)
                  </label>
                  <input
                    type="text"
                    value={rollNumber}
                    onChange={(e) => setRollNumber(e.target.value)}
                    placeholder="उदा. 12"
                    className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 focus:border-blue-900 bg-white"
                  />
                </div>
              </div>
              <p className="text-[11px] text-slate-500">
                ✨ यह QR कोड छात्र के गेट पास और पहचान पत्र (Student ID Card) के लिए अपने आप उत्पन्न हो जाएगा।
              </p>
            </div>
          </div>

          {/* Student Name & Class */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                छात्र का नाम (Student Name) <span className="text-rose-500">*</span>
              </label>
              <div className="relative">
                <span className="absolute inset-y-0 left-0 pl-3 flex items-center text-slate-400 text-xs pointer-events-none">
                  <i className="fa-solid fa-user-graduate"></i>
                </span>
                <input
                  type="text"
                  value={studentName}
                  onChange={(e) => setStudentName(e.target.value)}
                  required
                  placeholder="उदा. आरव शर्मा / Aarav Sharma"
                  className="w-full pl-8 pr-3 py-2.5 rounded-xl border border-slate-300 focus:border-blue-900 focus:ring-2 focus:ring-blue-900/10 text-xs font-semibold"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                कक्षा (Class) <span className="text-rose-500">*</span>
              </label>
              <select
                value={selectedClass}
                onChange={(e) => handleClassChange(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl border border-slate-300 focus:border-blue-900 text-xs font-bold bg-white"
              >
                {classKeys.map((cKey) => (
                  <option key={cKey} value={cKey}>
                    Class {getClassName(cKey)} ({cKey})
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Student Gender (for Boys / Girls Class Performance Report analytics) */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 bg-slate-50 rounded-xl border border-slate-200">
            <div>
              <span className="text-xs font-bold text-slate-800 block">
                लिंग (Gender — Boy / Girl)
              </span>
              <span className="text-[11px] text-slate-500">
                Class Performance Report में लड़के व लड़कियों की सटीक गिनती के लिए
              </span>
            </div>
            <div className="flex items-center gap-1.5 bg-white p-1 rounded-lg border border-slate-200 shrink-0">
              {[
                { val: 'Boy', label: 'लड़का (Boy)', icon: 'fa-mars text-blue-600' },
                { val: 'Girl', label: 'लड़की (Girl)', icon: 'fa-venus text-pink-600' },
                { val: '', label: 'छोड़ें', icon: '' },
              ].map((opt) => (
                <button
                  key={opt.label}
                  type="button"
                  onClick={() => setGender(opt.val)}
                  className={`px-3 py-1.5 rounded-md text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer ${
                    gender === opt.val
                      ? 'bg-[#0c2340] text-amber-300 shadow-2xs'
                      : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  {opt.icon && <i className={`fa-solid ${opt.icon}`}></i>}
                  <span>{opt.label}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Parents Details */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                पिता का नाम (Father's Name)
              </label>
              <input
                type="text"
                value={fatherName}
                onChange={(e) => setFatherName(e.target.value)}
                placeholder="उदा. श्री राहुल शर्मा"
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 focus:border-blue-900 text-xs"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                माता का नाम (Mother's Name)
              </label>
              <input
                type="text"
                value={motherName}
                onChange={(e) => setMotherName(e.target.value)}
                placeholder="उदा. श्रीमती सुनीता शर्मा"
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 focus:border-blue-900 text-xs"
              />
            </div>
          </div>

          {/* Mobile & Route/Village */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                अभिभावक मोबाइल (Parent Mobile)
              </label>
              <div className="relative">
                <span className="absolute inset-y-0 left-0 pl-3 flex items-center text-slate-400 text-xs pointer-events-none">
                  <i className="fa-solid fa-phone"></i>
                </span>
                <input
                  type="tel"
                  value={parentMobile}
                  onChange={(e) => setParentMobile(e.target.value)}
                  placeholder="उदा. 9876543210"
                  maxLength={13}
                  className="w-full pl-8 pr-3 py-2.5 rounded-xl border border-slate-300 focus:border-blue-900 text-xs font-mono"
                />
              </div>
              <span className="text-[10px] text-slate-400 mt-0.5 block">
                पेरेंट पोर्टल लॉगिन और WhatsApp सूचना इसी नंबर पर भेजी जाएगी।
              </span>
              {(() => {
                const cleanMob = parentMobile.replace(/\D/g, '').slice(-10);
                const cleanAdm = admissionNumber.trim().toLowerCase();
                const editId = String(studentToEdit?.Student_ID || '').trim().toLowerCase();
                const sameMobMatches = cleanMob.length >= 10
                  ? existingStudents.filter((s) => {
                      if (editId && String(s.Student_ID || '').trim().toLowerCase() === editId) return false;
                      return String(s.Parent_Mobile || '').replace(/\D/g, '').slice(-10) === cleanMob;
                    })
                  : [];
                const sameAdmMatch = cleanAdm
                  ? existingStudents.find((s) => {
                      if (editId && String(s.Student_ID || '').trim().toLowerCase() === editId) return false;
                      return String(s.Admission_Number || '').trim().toLowerCase() === cleanAdm;
                    })
                  : undefined;
                if (sameMobMatches.length === 0 && !sameAdmMatch) return null;
                return (
                  <div className="mt-1.5 space-y-1">
                    {sameAdmMatch && (
                      <div className="px-2.5 py-1.5 rounded-lg bg-rose-50 border border-rose-200 text-[10px] font-bold text-rose-800">
                        ⚠️ प्रवेश संख्या "{admissionNumber}" पहले से {sameAdmMatch.Student_Name} ({getClassName(sameAdmMatch.Class)}) के पास दर्ज है।
                      </div>
                    )}
                    {sameMobMatches.length > 0 && (
                      <div className="px-2.5 py-1.5 rounded-lg bg-amber-50 border border-amber-200 text-[10px] font-bold text-amber-800">
                        ⚠️ यह मोबाइल नंबर पहले से {sameMobMatches.map((m) => `${m.Student_Name} (${getClassName(m.Class)})`).slice(0, 2).join(', ')} में दर्ज है (भाई-बहन हैं तो ठीक है)।
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                गांव / बस रूट (Village / Bus Route)
              </label>
              <div className="relative">
                <span className="absolute inset-y-0 left-0 pl-3 flex items-center text-slate-400 text-xs pointer-events-none">
                  <i className="fa-solid fa-location-dot"></i>
                </span>
                <input
                  type="text"
                  value={villageRoute}
                  onChange={(e) => setVillageRoute(e.target.value)}
                  placeholder="उदा. रामपुर / वैन रूट #2"
                  className="w-full pl-8 pr-3 py-2.5 rounded-xl border border-slate-300 focus:border-blue-900 text-xs"
                />
              </div>
            </div>
          </div>

          {/* Opening Balance, Fee Discount, Fee Start Month & Photo URL */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                प्रारंभिक बकाया (Opening Due) ₹
              </label>
              <div className="relative">
                <span className="absolute inset-y-0 left-0 pl-3 flex items-center text-slate-500 text-xs font-bold pointer-events-none">
                  ₹
                </span>
                <input
                  type="number"
                  min="0"
                  step="50"
                  value={openingBalance}
                  onChange={(e) => setOpeningBalance(e.target.value)}
                  placeholder="0"
                  className="w-full pl-8 pr-3 py-2.5 rounded-xl border border-slate-300 focus:border-blue-900 text-xs font-mono font-bold"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-amber-800 mb-1">
                मासिक छूट / रियायत (Discount ₹)
              </label>
              <div className="relative">
                <span className="absolute inset-y-0 left-0 pl-3 flex items-center text-amber-600 text-xs font-bold pointer-events-none">
                  -₹
                </span>
                <input
                  type="number"
                  min="0"
                  step="50"
                  value={feeDiscount}
                  onChange={(e) => setFeeDiscount(e.target.value)}
                  placeholder="0"
                  className="w-full pl-8 pr-3 py-2.5 rounded-xl border border-amber-300 focus:border-amber-600 text-xs font-mono font-bold bg-amber-50/40 text-amber-950"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-blue-900 mb-1">
                सत्र प्रारंभ माह (Start Month) <span className="text-rose-500">*</span>
              </label>
              <div className="relative">
                <span className="absolute inset-y-0 left-0 pl-3 flex items-center text-blue-600 text-xs pointer-events-none">
                  <i className="fa-solid fa-calendar-check"></i>
                </span>
                <select
                  value={sessionStartMonth}
                  onChange={(e) => setSessionStartMonth(e.target.value)}
                  className="w-full pl-8 pr-3 py-2.5 rounded-xl border border-blue-300 focus:border-blue-900 text-xs font-bold bg-blue-50/50 text-blue-950 outline-none"
                >
                  {ACADEMIC_MONTH_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="block text-xs font-bold text-slate-700">
                  छात्र फोटो (Camera / Drive Upload)
                </label>
                {Boolean(studentPhotoUrl && studentPhotoUrl.trim()) && (
                  <button
                    type="button"
                    onClick={() => {
                      setStudentPhotoUrl('');
                      setPhotoUploadStatus(null);
                      setPhotoUploadError(null);
                      lastCompressedRef.current = null;
                    }}
                    className="text-[10px] text-rose-600 hover:text-rose-700 font-bold flex items-center gap-0.5 cursor-pointer"
                  >
                    <i className="fa-solid fa-trash-can"></i>
                    <span>हटाएं</span>
                  </button>
                )}
              </div>

              {/* Live Photo Preview + Separate Camera & Gallery Controls */}
              <div className="flex items-center gap-3 p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                <div className="w-14 h-14 rounded-xl overflow-hidden border border-slate-300 bg-white flex items-center justify-center shrink-0 shadow-2xs">
                  {Boolean(studentPhotoUrl && studentPhotoUrl.trim()) ? (
                    <img
                      src={formatStudentPhotoUrl(studentPhotoUrl)}
                      alt="Student"
                      className="w-full h-full object-cover"
                      referrerPolicy="no-referrer"
                      onError={(e) => {
                        (e.target as HTMLElement).style.display = 'none';
                      }}
                    />
                  ) : (
                    <i className="fa-solid fa-user-graduate text-slate-400 text-lg"></i>
                  )}
                </div>

                <div className="flex-1 min-w-0 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => cameraInputRef.current?.click()}
                      disabled={photoCompressing}
                      className="px-2.5 py-1.5 bg-[#0c2340] hover:bg-[#10316b] disabled:opacity-60 text-amber-300 rounded-lg text-[11px] font-bold flex items-center gap-1.5 transition-all cursor-pointer shadow-2xs"
                    >
                      <i className={`fa-solid ${photoProcessingState === 'compressing' ? 'fa-spinner fa-spin' : photoProcessingState === 'uploading' ? 'fa-cloud-arrow-up fa-bounce' : 'fa-camera'}`}></i>
                      <span>
                        {photoProcessingState === 'compressing'
                          ? 'कंप्रेस हो रहा है...'
                          : photoProcessingState === 'uploading'
                          ? 'Drive पर अपलोड...'
                          : '📷 कैमरा'}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => galleryInputRef.current?.click()}
                      disabled={photoCompressing}
                      className="px-2.5 py-1.5 bg-white hover:bg-slate-100 disabled:opacity-60 text-slate-800 border border-slate-300 rounded-lg text-[11px] font-bold flex items-center gap-1 transition-all cursor-pointer shadow-2xs"
                    >
                      <i className="fa-regular fa-images text-blue-700"></i>
                      <span>गैलरी / फ़ाइल</span>
                    </button>
                  </div>

                  {/* Direct rear-camera capture on mobile + standard gallery picker */}
                  <input
                    ref={cameraInputRef}
                    type="file"
                    accept="image/*"
                    capture="environment"
                    onChange={handlePhotoFileSelect}
                    className="hidden"
                  />
                  <input
                    ref={galleryInputRef}
                    type="file"
                    accept="image/*"
                    onChange={handlePhotoFileSelect}
                    className="hidden"
                  />

                  {photoUploadError && (
                    <div className="text-[10px] text-rose-600 font-bold flex items-center gap-1">
                      <i className="fa-solid fa-triangle-exclamation"></i>
                      <span>{photoUploadError}</span>
                    </div>
                  )}

                  {photoUploadStatus?.mode === 'drive' && (
                    <div className="text-[10px] text-emerald-700 font-bold flex items-center gap-1">
                      <i className="fa-solid fa-cloud-check"></i>
                      <span>Google Drive में सुरक्षित ({photoUploadStatus.sizeKb} KB HD) • Sheet हल्की रहेगी</span>
                    </div>
                  )}

                  {photoUploadStatus?.mode === 'sheet_compact' && (
                    <div className="text-[10px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1 space-y-1">
                      <div className="font-bold flex items-center justify-between gap-2">
                        <span>
                          <i className="fa-solid fa-compress mr-1"></i>
                          कॉम्पैक्ट फ़ोटो ({photoUploadStatus.sizeKb} KB) — Sheet में सुरक्षित होगी
                        </span>
                        <button
                          type="button"
                          onClick={handleRetryDriveUpload}
                          disabled={photoCompressing}
                          className="px-1.5 py-0.5 rounded bg-amber-600 hover:bg-amber-700 text-white text-[9px] font-bold shrink-0 cursor-pointer"
                        >
                          ☁️ Drive पर भेजें
                        </button>
                      </div>
                      <div className="text-[9px] text-amber-700 leading-snug">
                        Drive में ऑटो-सेव के लिए Sync Settings से नया Apps Script अपडेट व Drive परमिशन दें।
                        {onOpenSyncSettings && (
                          <button
                            type="button"
                            onClick={onOpenSyncSettings}
                            className="ml-1 underline font-bold text-blue-800 cursor-pointer"
                          >
                            कोड खोलें
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  {!photoUploadStatus && studentPhotoUrl && studentPhotoUrl.includes('drive.google.com') && (
                    <div className="text-[10px] text-emerald-700 font-bold flex items-center gap-1">
                      <i className="fa-solid fa-circle-check"></i>
                      <span>Google Drive लिंक मान्य है</span>
                    </div>
                  )}

                  {!photoUploadStatus && studentPhotoUrl && studentPhotoUrl.startsWith('data:image/') && (
                    <div className="text-[10px] text-blue-700 font-bold flex items-center gap-1">
                      <i className="fa-solid fa-database"></i>
                      <span>कॉम्पैक्ट फ़ोटो ({Math.max(1, Math.round((studentPhotoUrl.length * 0.75) / 1024))} KB)</span>
                    </div>
                  )}
                </div>
              </div>

              <input
                type="text"
                value={studentPhotoUrl}
                onChange={(e) => {
                  setStudentPhotoUrl(e.target.value);
                  setPhotoUploadStatus(null);
                  lastCompressedRef.current = null;
                }}
                placeholder="Google Drive लिंक या फोटो URL पेस्ट करें"
                className="w-full px-3 py-2 rounded-xl border border-slate-300 focus:border-blue-900 text-xs font-mono"
              />
            </div>
          </div>

          {/* 100% Fee Waiver (Free Student) Toggle */}
          <label className={`p-3.5 rounded-2xl border flex items-center justify-between gap-3 cursor-pointer transition-colors ${
            isFeeWaived ? 'bg-emerald-50 border-emerald-400' : 'bg-slate-50 border-slate-200 hover:bg-slate-100/70'
          }`}>
            <div className="flex items-start gap-2.5">
              <div className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 mt-0.5 ${
                isFeeWaived ? 'bg-emerald-600 text-white' : 'bg-slate-200 text-slate-600'
              }`}>
                <i className="fa-solid fa-graduation-cap text-sm"></i>
              </div>
              <div>
                <div className="text-xs font-black text-slate-900 flex items-center gap-2">
                  <span>केवल ट्यूशन फीस माफी / Tuition Fee Waiver</span>
                  {isFeeWaived && (
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-200 text-emerald-900 font-bold">
                      TUITION FREE ✓
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-slate-600 mt-0.5 leading-snug">
                  सक्रिय करने पर मासिक ट्यूशन फीस <strong>₹0</strong> रहेगी और Pending Dues में नहीं जुड़ेगी। <strong>एडमिशन, एग्जाम, बुक्स, ऑटो/वाहन</strong> आदि सभी अन्य फीस पूरी ली जाएंगी। (Google Sheet के &apos;Fee_Waivers&apos; टैब में सेव होगा)
                </p>
              </div>
            </div>
            <input
              type="checkbox"
              checked={isFeeWaived}
              onChange={(e) => setIsFeeWaived(e.target.checked)}
              className="w-5 h-5 accent-emerald-600 rounded cursor-pointer shrink-0"
            />
          </label>

          {/* WhatsApp Notification Toggle */}
          <div className="p-3.5 bg-emerald-50/70 border border-emerald-200 rounded-2xl flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-xl bg-emerald-500 text-white flex items-center justify-center text-sm shrink-0">
                <i className="fa-brands fa-whatsapp"></i>
              </div>
              <div>
                <div className="text-xs font-bold text-emerald-950">
                  प्रवेश के बाद अभिभावक को WhatsApp सूचना भेजें
                </div>
                <div className="text-[11px] text-emerald-800">
                  Student ID, कक्षा, और पोर्टल लॉगिन लिंक का स्वागत संदेश तैयार करेगा।
                </div>
              </div>
            </div>
            <label className="relative inline-flex items-center cursor-pointer shrink-0">
              <input
                type="checkbox"
                checked={sendWelcomeWhatsApp}
                onChange={(e) => setSendWelcomeWhatsApp(e.target.checked)}
                className="sr-only peer"
              />
              <div className="w-9 h-5 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-emerald-600"></div>
            </label>
          </div>

          {/* Buttons */}
          <div className="pt-2 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100">
            <button
              type="button"
              onClick={handleCopyRowForSheet}
              className="px-3.5 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-xl flex items-center gap-1.5 transition-colors cursor-pointer"
              title="Copy row to paste directly into Google Sheet"
            >
              <i className="fa-solid fa-copy text-slate-500"></i>
              <span>{copiedRow ? '✓ पंक्ति कॉपी हो गई!' : 'Sheet पंक्ति कॉपी करें'}</span>
            </button>

            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2.5 rounded-xl border border-slate-300 text-slate-700 hover:bg-slate-50 text-xs font-bold cursor-pointer transition-colors"
              >
                रद्द करें (Cancel)
              </button>
              <button
                type="submit"
                disabled={isSubmitting}
                className="px-6 py-2.5 bg-gradient-to-r from-[#0c2340] via-[#10316b] to-[#0c2340] hover:brightness-110 text-amber-300 text-xs font-extrabold rounded-xl shadow-md transition-all flex items-center gap-2 cursor-pointer disabled:opacity-60"
              >
                {isSubmitting ? (
                  <>
                    <i className="fa-solid fa-spinner fa-spin"></i>
                    <span>{studentToEdit ? 'अपडेट किया जा रहा है...' : 'जोड़ा जा रहा है...'}</span>
                  </>
                ) : (
                  <>
                    <i className={`fa-solid ${studentToEdit ? 'fa-floppy-disk' : 'fa-user-check'}`}></i>
                    <span>{studentToEdit ? 'अपडेट सुरक्षित करें (Update Student)' : 'छात्र सुरक्षित करें (Save Student)'}</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
