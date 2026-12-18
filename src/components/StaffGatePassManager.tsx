import React, { useEffect, useMemo, useRef, useState } from 'react';
import jsQR from 'jsqr';
import {
  ShieldCheck,
  QrCode,
  Camera,
  CheckCircle2,
  XCircle,
  Clock,
  Send,
  Settings,
  RefreshCw,
  Search,
  UserPlus,
  MessageCircle,
  LogOut,
  AlertTriangle,
  Lock,
  FileSpreadsheet,
  KeyRound,
} from 'lucide-react';
import type { Student } from '../types';
import type { GatePassConfig, GatePassRecord } from '../types/gatePass';
import {
  approveGatePass,
  rejectGatePass,
  requestGatePass,
  resendGatePassWalkInOtp,
  saveGatePassConfig,
  sendGatePassExitViaWhatsapp,
  sendGatePassOtpViaWhatsapp,
  verifyGatePassExit,
} from '../utils/gatePassHelper';
import { StudentAvatar } from './StudentAvatar';

export interface StaffGatePassManagerProps {
  mode: 'teacher' | 'manager' | 'guard';
  currentUserName: string;
  currentLang: 'en' | 'hi';
  students: Student[];
  passes: GatePassRecord[];
  config: GatePassConfig;
  isRefreshing: boolean;
  onRefresh: () => Promise<void> | void;
  onConfigUpdated: (cfg: GatePassConfig) => void;
  onPassChanged: () => Promise<void> | void;
  getClassName?: (c?: string) => string;
  getStudentPhoto?: (s: Student) => string;
}

type StaffSubTab = 'pending' | 'verify' | 'issue' | 'register' | 'settings';
type GuardSubTab = 'verify' | 'walkin' | 'register';

export const StaffGatePassManager: React.FC<StaffGatePassManagerProps> = ({
  mode,
  currentUserName,
  currentLang,
  students,
  passes,
  config,
  isRefreshing,
  onRefresh,
  onConfigUpdated,
  onPassChanged,
  getClassName = (c) => (c ? `Class ${c}` : ''),
  getStudentPhoto,
}) => {
  const isEn = currentLang === 'en';
  const isGuard = mode === 'guard';
  const isManager = mode === 'manager';
  const canApprove = isManager || (mode === 'teacher' && config.allowTeacherApproval);
  const canVerifyExit = isGuard || isManager || (mode === 'teacher' && config.allowTeacherVerifyExit);

  const [staffTab, setStaffTab] = useState<StaffSubTab>('pending');
  const [guardTab, setGuardTab] = useState<GuardSubTab>('verify');

  // Verify Exit State
  const [otpInput, setOtpInput] = useState('');
  const [targetPassId, setTargetPassId] = useState<string>('');
  const [verifying, setVerifying] = useState(false);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [previewPass, setPreviewPass] = useState<GatePassRecord | null>(null);
  const [lastScannedQr, setLastScannedQr] = useState<string>('');
  const [exitedResultPass, setExitedResultPass] = useState<GatePassRecord | null>(null);

  // Camera QR Scanner state
  const [scannerOpen, setScannerOpen] = useState(false);
  const [scannerError, setScannerError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);

  // Issue / Walk-in Form State
  const [studentSearch, setStudentSearch] = useState('');
  const [selectedStudentId, setSelectedStudentId] = useState('');
  const [pickupName, setPickupName] = useState('');
  const [pickupRelation, setPickupRelation] = useState('Father');
  const [pickupMobile, setPickupMobile] = useState('');
  const [walkinReason, setWalkinReason] = useState('');
  const [issuing, setIssuing] = useState(false);
  const [issueFeedback, setIssueFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [activeWalkInPass, setActiveWalkInPass] = useState<GatePassRecord | null>(null);
  const [walkInOtpInput, setWalkInOtpInput] = useState('');

  // Reject Modal/Inline State
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [busyPassId, setBusyPassId] = useState<string | null>(null);

  // Register Filters
  const [registerFilter, setRegisterFilter] = useState<'all' | 'Approved' | 'Exited' | 'Pending' | 'Rejected'>('all');
  const [registerSearch, setRegisterSearch] = useState('');

  // Settings Draft (Manager only)
  const [cfgDraft, setCfgDraft] = useState<GatePassConfig>(config);
  const [savingCfg, setSavingCfg] = useState(false);
  const [cfgMessage, setCfgMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    setCfgDraft(config);
  }, [config]);

  const stopCameraScanner = () => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setScannerOpen(false);
  };

  useEffect(() => {
    return () => {
      stopCameraScanner();
    };
  }, []);

  const handleQrDetected = async (token: string) => {
    stopCameraScanner();
    const cleaned = token.trim();
    if (!cleaned) return;
    setVerifyError(null);
    setExitedResultPass(null);
    setVerifying(true);
    setLastScannedQr(cleaned);
    const res = await verifyGatePassExit({ qrToken: cleaned, confirmExit: false });
    setVerifying(false);
    if (!res.ok || !res.pass) {
      setVerifyError(res.error || (isEn ? 'Invalid or expired QR code.' : 'अमान्य या समय-समाप्त QR कोड।'));
      return;
    }
    setPreviewPass(res.pass);
  };

  const startCameraScanner = async () => {
    setScannerError(null);
    setVerifyError(null);
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setScannerError(
        isEn
          ? 'Camera is not supported on this browser. Please type the 6-digit OTP instead.'
          : 'इस ब्राउज़र में कैमरा उपलब्ध नहीं है। कृपया 6-अंकीय OTP दर्ज करें।'
      );
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false,
      });
      streamRef.current = stream;
      setScannerOpen(true);

      let detector: any = null;
      if ('BarcodeDetector' in window) {
        try {
          detector = new (window as any).BarcodeDetector({ formats: ['qr_code'] });
        } catch {}
      }

      const tick = async () => {
        const video = videoRef.current;
        if (!streamRef.current) return;
        if (video && video.readyState >= 2) {
          if (detector) {
            try {
              const codes = await detector.detect(video);
              if (codes && codes.length > 0 && codes[0].rawValue) {
                await handleQrDetected(String(codes[0].rawValue));
                return;
              }
            } catch {}
          }
          const canvas = canvasRef.current;
          if (canvas && video.videoWidth > 0 && video.videoHeight > 0) {
            canvas.width = video.videoWidth;
            canvas.height = video.videoHeight;
            const ctx = canvas.getContext('2d', { willReadFrequently: true });
            if (ctx) {
              ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
              const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
              const qr = jsQR(imgData.data, imgData.width, imgData.height);
              if (qr && qr.data) {
                await handleQrDetected(qr.data);
                return;
              }
            }
          }
        }
        rafRef.current = requestAnimationFrame(tick);
      };
      setTimeout(() => {
        if (videoRef.current && streamRef.current) {
          videoRef.current.srcObject = streamRef.current;
          videoRef.current.play().catch(() => {});
          rafRef.current = requestAnimationFrame(tick);
        }
      }, 80);
    } catch {
      setScannerError(
        isEn
          ? 'Camera permission denied. Please enter the 6-digit OTP manually.'
          : 'कैमरा अनुमति नहीं मिली। कृपया 6-अंकीय OTP टाइप करके सत्यापित करें।'
      );
    }
  };

  const pendingPasses = useMemo(
    () => passes.filter((p) => p.status === 'Pending'),
    [passes]
  );

  const approvedPasses = useMemo(
    () => passes.filter((p) => p.status === 'Approved'),
    [passes]
  );

  const filteredRegister = useMemo(() => {
    const q = registerSearch.trim().toLowerCase();
    return passes.filter((p) => {
      if (registerFilter !== 'all' && p.status !== registerFilter) return false;
      if (!q) return true;
      return (
        String(p.studentName || '').toLowerCase().includes(q) ||
        String(p.className || '').toLowerCase().includes(q) ||
        String(p.pickupPersonName || '').toLowerCase().includes(q) ||
        String(p.id || '').toLowerCase().includes(q)
      );
    });
  }, [passes, registerFilter, registerSearch]);

  const matchingStudents = useMemo(() => {
    const q = studentSearch.trim().toLowerCase();
    if (!q) return students.slice(0, 12);
    return students
      .filter(
        (s) =>
          String(s.Student_Name || '').toLowerCase().includes(q) ||
          String(s.Student_ID || '').toLowerCase().includes(q) ||
          String(s.Parent_Mobile || '').toLowerCase().includes(q) ||
          String(s.Class || '').toLowerCase().includes(q) ||
          getClassName(s.Class).toLowerCase().includes(q)
      )
      .slice(0, 15);
  }, [students, studentSearch, getClassName]);

  const selectedStudentObj = useMemo(
    () => students.find((s) => String(s.Student_ID || '') === selectedStudentId) || null,
    [students, selectedStudentId]
  );

  const handleSelectStudentForIssue = (stu: Student) => {
    setSelectedStudentId(String(stu.Student_ID || ''));
    setPickupName((prev) => prev || String(stu.Father_Name || ''));
    setPickupMobile((prev) => prev || String(stu.Parent_Mobile || ''));
    setIssueFeedback(null);
  };

  const handlePreviewOtp = async (e?: React.FormEvent, overrideOtp?: string, overridePassId?: string) => {
    if (e) e.preventDefault();
    setVerifyError(null);
    setExitedResultPass(null);
    setLastScannedQr('');
    const clean = (overrideOtp ?? otpInput).replace(/\D/g, '').trim();
    if (clean.length !== 6) {
      setVerifyError(isEn ? 'Please enter the exact 6-digit OTP.' : 'कृपया सही 6-अंकीय OTP दर्ज करें।');
      return;
    }
    setVerifying(true);
    const res = await verifyGatePassExit({
      otpCode: clean,
      passId: overridePassId || targetPassId || undefined,
      confirmExit: false,
    });
    setVerifying(false);
    if (!res.ok || !res.pass) {
      setVerifyError(res.error || (isEn ? 'Invalid OTP' : 'अमान्य OTP'));
      return;
    }
    setPreviewPass(res.pass);
  };

  const handleConfirmExit = async () => {
    if (!previewPass) return;
    setVerifyError(null);
    setVerifying(true);
    const res = await verifyGatePassExit({
      passId: previewPass.id,
      otpCode: lastScannedQr ? undefined : otpInput.replace(/\D/g, '').trim() || previewPass.otpCode,
      qrToken: lastScannedQr || undefined,
      confirmExit: true,
    });
    setVerifying(false);
    if (!res.ok || !res.pass) {
      setVerifyError(res.error || (isEn ? 'Exit confirmation failed.' : 'छुट्टी कन्फर्म नहीं हो सकी।'));
      return;
    }
    setExitedResultPass(res.pass);
    setPreviewPass(null);
    setOtpInput('');
    setTargetPassId('');
    setLastScannedQr('');
    await onPassChanged();
  };

  const handleApprove = async (pass: GatePassRecord) => {
    setBusyPassId(pass.id);
    const res = await approveGatePass(pass.id);
    setBusyPassId(null);
    if (res.ok) {
      await onPassChanged();
    }
  };

  const handleConfirmReject = async (passId: string) => {
    setBusyPassId(passId);
    await rejectGatePass(
      passId,
      rejectReason.trim() || (isEn ? 'Declined by School Authority' : 'विद्यालय प्रशासन द्वारा अस्वीकृत')
    );
    setBusyPassId(null);
    setRejectingId(null);
    setRejectReason('');
    await onPassChanged();
  };

  const handleIssueOrWalkInSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIssueFeedback(null);
    if (!selectedStudentObj) {
      setIssueFeedback({
        type: 'error',
        text: isEn ? 'Please select a student first.' : 'कृपया पहले विद्यार्थी चुनें।',
      });
      return;
    }
    if (!pickupName.trim() || !walkinReason.trim()) {
      setIssueFeedback({
        type: 'error',
        text: isEn ? 'Visitor name and reason are required.' : 'लेने वाले का नाम और कारण आवश्यक है।',
      });
      return;
    }
    setIssuing(true);
    const res = await requestGatePass({
      studentId: String(selectedStudentObj.Student_ID),
      studentName: String(selectedStudentObj.Student_Name),
      className: String(selectedStudentObj.Class || ''),
      pickupPersonName: pickupName.trim(),
      pickupRelation: pickupRelation.trim() || 'Guardian',
      pickupMobile: pickupMobile.trim(),
      reason: walkinReason.trim(),
      mode: isGuard ? 'guard_walkin' : 'staff_issue',
      autoApprove: true,
    });
    setIssuing(false);
    if (!res.ok || !res.pass) {
      setIssueFeedback({
        type: 'error',
        text: res.error || (isEn ? 'Could not generate Gate Pass.' : 'गेट पास नहीं बन सका।'),
      });
      return;
    }
    setActiveWalkInPass(res.pass);
    setWalkInOtpInput('');
    setWalkinReason('');
    setIssueFeedback({
      type: 'success',
      text: isGuard
        ? isEn
          ? 'OTP sent to parent’s app/registered mobile! Ask the visitor to share the 6-digit OTP received by the parent.'
          : 'अभिभावक के ऐप व पंजीकृत मोबाइल पर OTP भेज दिया गया! आगंतुक से अभिभावक को मिला 6-अंकीय OTP पूछकर नीचे दर्ज करें।'
        : isEn
        ? `Gate Pass ${res.pass.id} approved! OTP: ${res.pass.otpCode}`
        : `गेट पास ${res.pass.id} मंजूर हो गया! OTP: ${res.pass.otpCode}`,
    });
    await onPassChanged();
  };

  const handleVerifyWalkInInline = async () => {
    if (!activeWalkInPass) return;
    const clean = walkInOtpInput.replace(/\D/g, '').trim();
    if (clean.length !== 6) {
      setIssueFeedback({
        type: 'error',
        text: isEn ? 'Enter the 6-digit OTP received by parent.' : 'अभिभावक को मिला 6-अंकीय OTP दर्ज करें।',
      });
      return;
    }
    setIssuing(true);
    const preview = await verifyGatePassExit({
      passId: activeWalkInPass.id,
      otpCode: clean,
      confirmExit: false,
    });
    setIssuing(false);
    if (!preview.ok || !preview.pass) {
      setIssueFeedback({
        type: 'error',
        text: preview.error || (isEn ? 'Invalid OTP' : 'गलत OTP'),
      });
      return;
    }
    setPreviewPass(preview.pass);
    setOtpInput(clean);
    setTargetPassId(preview.pass.id);
    setActiveWalkInPass(null);
    if (isGuard) setGuardTab('verify');
    else setStaffTab('verify');
  };

  const handleResendOtp = async (passId: string) => {
    setBusyPassId(passId);
    const res = await resendGatePassWalkInOtp(passId);
    setBusyPassId(null);
    if (res.ok && res.pass) {
      if (activeWalkInPass?.id === passId) setActiveWalkInPass(res.pass);
      await onPassChanged();
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingCfg(true);
    setCfgMessage(null);
    const res = await saveGatePassConfig(cfgDraft);
    setSavingCfg(false);
    if (!res.ok || !res.config) {
      setCfgMessage({
        type: 'error',
        text: res.error || (isEn ? 'Failed to save settings' : 'सेटिंग्स सेव नहीं हो सकीं'),
      });
      return;
    }
    onConfigUpdated(res.config);
    setCfgMessage({
      type: 'success',
      text: isEn ? 'Gate Pass settings updated!' : 'गेट पास सेटिंग्स सफलतापूर्वक सेव हो गईं!',
    });
  };

  const exportRegisterCsv = () => {
    const header = [
      'Pass_ID',
      'Date',
      'Student_ID',
      'Student_Name',
      'Class',
      'Pickup_Person',
      'Relation',
      'Reason',
      'Source',
      'Status',
      'Approved_By',
      'Verified_By',
      'Exit_Time',
    ];
    const rows = filteredRegister.map((p) =>
      [
        p.id,
        p.date,
        p.studentId,
        p.studentName,
        p.className,
        p.pickupPersonName,
        p.pickupRelation,
        p.reason,
        p.requestSource,
        p.status,
        p.approvedBy || '',
        p.verifiedBy || '',
        p.exitTime || '',
      ]
        .map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`)
        .join(',')
    );
    const csv = '\uFEFF' + [header.join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Gate_Pass_Register_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const findStudentObject = (studentId: string): Student | undefined =>
    students.find((s) => String(s.Student_ID || '').toLowerCase() === String(studentId || '').toLowerCase());

  const renderStatusTag = (status: GatePassRecord['status']) => {
    const map: Record<GatePassRecord['status'], { cls: string; en: string; hi: string }> = {
      Pending: { cls: 'bg-amber-50 text-amber-800 border-amber-200', en: 'Pending', hi: 'प्रतीक्षारत' },
      Approved: { cls: 'bg-emerald-50 text-emerald-800 border-emerald-200', en: 'Approved', hi: 'स्वीकृत' },
      Exited: { cls: 'bg-blue-50 text-blue-900 border-blue-200', en: 'Exited', hi: 'बाहर गए' },
      Rejected: { cls: 'bg-rose-50 text-rose-800 border-rose-200', en: 'Rejected', hi: 'अस्वीकृत' },
      Expired: { cls: 'bg-slate-100 text-slate-700 border-slate-200', en: 'Expired', hi: 'समय समाप्त' },
    };
    const item = map[status] || map.Pending;
    return (
      <span className={`inline-block px-2.5 py-0.5 rounded-md border text-[11px] font-bold ${item.cls}`}>
        {isEn ? item.en : item.hi}
      </span>
    );
  };

  // Shared Verify Exit View (used in Guard 'verify' & Staff 'verify')
  const renderVerifyExitPanel = () => (
    <div className="space-y-4">
      {exitedResultPass && (
        <div className="bg-emerald-50 border-2 border-emerald-500 rounded-2xl p-4 sm:p-5 space-y-3">
          <div className="flex items-start gap-3">
            <CheckCircle2 className="w-6 h-6 text-emerald-700 shrink-0 mt-0.5" />
            <div className="flex-1">
              <h3 className="text-base font-extrabold text-emerald-950">
                {isEn ? 'Exit Verified & Logged!' : 'छुट्टी सत्यापित व सुरक्षित दर्ज हो गई!'}
              </h3>
              <p className="text-xs sm:text-sm text-emerald-900 mt-1">
                <strong>{exitedResultPass.studentName}</strong> ({getClassName(exitedResultPass.className) || exitedResultPass.className}) —{' '}
                {isEn ? 'Picked up by' : 'लेने वाले:'}{' '}
                <strong>
                  {exitedResultPass.pickupPersonName} ({exitedResultPass.pickupRelation})
                </strong>{' '}
                {isEn ? 'at' : 'समय:'} <span className="font-mono tabular-nums">{exitedResultPass.exitTime}</span>
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {exitedResultPass.parentMobile && (
              <button
                type="button"
                onClick={() => sendGatePassExitViaWhatsapp(exitedResultPass, currentUserName)}
                className="min-h-[44px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold flex items-center gap-2 cursor-pointer"
              >
                <MessageCircle className="w-4 h-4" />
                <span>{isEn ? 'Send Exit Receipt on WhatsApp' : 'WhatsApp पर छुट्टी रसीद भेजें'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setExitedResultPass(null)}
              className="min-h-[44px] px-4 py-2 rounded-xl bg-white border border-emerald-300 text-emerald-900 text-xs font-bold cursor-pointer"
            >
              {isEn ? 'Done / Next Pass' : 'अगला पास जांचें'}
            </button>
          </div>
        </div>
      )}

      {/* Preview Card before Confirm Exit */}
      {previewPass && (
        <div className="bg-white rounded-2xl border-2 border-[#0c2340] p-4 sm:p-6 shadow-sm space-y-4">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100">
            <span className="text-xs font-extrabold uppercase tracking-wider text-emerald-700">
              {isEn ? 'Step 2 · Confirm Student & Pickup Identity' : 'कदम 2 · विद्यार्थी व लेने वाले की पुष्टि करें'}
            </span>
            <span className="font-mono text-xs font-bold text-slate-600 tabular-nums">{previewPass.id}</span>
          </div>

          <div className="flex items-center gap-4">
            <StudentAvatar
              student={findStudentObject(previewPass.studentId)}
              photoUrl={
                previewPass.studentPhoto ||
                (findStudentObject(previewPass.studentId) && getStudentPhoto
                  ? getStudentPhoto(findStudentObject(previewPass.studentId)!)
                  : '')
              }
              size="xl"
              className="ring-2 ring-amber-400 shadow-sm shrink-0"
              altText={previewPass.studentName}
            />
            <div className="min-w-0">
              <h3 className="text-lg font-extrabold text-slate-900 truncate">{previewPass.studentName}</h3>
              <p className="text-xs sm:text-sm font-semibold text-slate-600">
                {getClassName(previewPass.className) || previewPass.className}
                {previewPass.fatherName ? ` · S/o / D/o ${previewPass.fatherName}` : ''}
              </p>
              <p className="text-xs text-slate-500 mt-1">{previewPass.reason}</p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-slate-50 border border-slate-200 rounded-xl p-3.5 text-xs">
            <div>
              <span className="text-slate-500 block">{isEn ? 'Authorized Pickup Person' : 'अधिकृत लेने वाले'}</span>
              <span className="text-sm font-extrabold text-slate-900">
                {previewPass.pickupPersonName} ({previewPass.pickupRelation})
              </span>
            </div>
            <div>
              <span className="text-slate-500 block">{isEn ? 'Approved By' : 'स्वीकृतकर्ता'}</span>
              <span className="text-sm font-bold text-slate-800">{previewPass.approvedBy || 'School Authority'}</span>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-2.5">
            <button
              type="button"
              onClick={handleConfirmExit}
              disabled={verifying}
              className="flex-1 min-h-[48px] px-5 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-extrabold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
            >
              <CheckCircle2 className="w-5 h-5" />
              <span>
                {verifying
                  ? isEn
                    ? 'Marking Exit...'
                    : 'दर्ज हो रहा है...'
                  : isEn
                  ? 'Confirm & Mark Child Exited'
                  : 'पुष्टि करें व छुट्टी दर्ज करें'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                setPreviewPass(null);
                setLastScannedQr('');
              }}
              className="min-h-[48px] px-5 py-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-sm font-bold cursor-pointer"
            >
              {isEn ? 'Cancel' : 'रद्द करें'}
            </button>
          </div>
        </div>
      )}

      {/* OTP Input + Camera QR Trigger */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-6 space-y-4">
        <div>
          <h3 className="text-sm sm:text-base font-extrabold text-slate-900">
            {isEn ? 'Verify 6-Digit OTP or Scan Gate Pass QR' : '6-अंकीय OTP डालें या Gate Pass QR स्कैन करें'}
          </h3>
          {targetPassId && (
            <p className="text-xs font-bold text-indigo-700 mt-1 tabular-nums">
              {isEn ? 'Verifying Pass:' : 'पास जांच रहे हैं:'} {targetPassId}{' '}
              <button
                type="button"
                onClick={() => setTargetPassId('')}
                className="underline ml-2 text-slate-500 cursor-pointer"
              >
                {isEn ? 'Clear' : 'हटाएं'}
              </button>
            </p>
          )}
        </div>

        {verifyError && (
          <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-900 text-xs font-bold flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            <span>{verifyError}</span>
          </div>
        )}
        {scannerError && (
          <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-bold">
            {scannerError}
          </div>
        )}

        <form onSubmit={(e) => handlePreviewOtp(e)} className="flex flex-col sm:flex-row gap-3">
          <input
            type="text"
            inputMode="numeric"
            maxLength={6}
            value={otpInput}
            onChange={(e) => setOtpInput(e.target.value.replace(/\D/g, '').slice(0, 6))}
            placeholder="000000"
            className="flex-1 min-h-[52px] px-4 rounded-xl border-2 border-slate-300 focus:border-[#0c2340] bg-slate-50 focus:bg-white text-center font-mono text-2xl font-black tracking-[0.35em] text-slate-900 tabular-nums focus:outline-none"
          />
          <button
            type="submit"
            disabled={verifying || otpInput.replace(/\D/g, '').length !== 6}
            className="min-h-[52px] px-6 rounded-xl bg-[#0c2340] hover:bg-[#10316b] text-amber-300 text-sm font-extrabold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
          >
            <KeyRound className="w-4 h-4" />
            <span>{isEn ? 'Verify OTP' : 'OTP जांचें'}</span>
          </button>
          <button
            type="button"
            onClick={() => (scannerOpen ? stopCameraScanner() : startCameraScanner())}
            className={`min-h-[52px] px-5 rounded-xl border text-sm font-extrabold flex items-center justify-center gap-2 cursor-pointer ${
              scannerOpen
                ? 'bg-rose-50 border-rose-300 text-rose-800'
                : 'bg-amber-400 hover:bg-amber-300 border-amber-400 text-[#0c2340]'
            }`}
          >
            <Camera className="w-4 h-4" />
            <span>
              {scannerOpen
                ? isEn
                  ? 'Stop Camera'
                  : 'कैमरा बंद करें'
                : isEn
                ? 'Scan QR Code'
                : 'QR स्कैन करें'}
            </span>
          </button>
        </form>

        {scannerOpen && (
          <div className="rounded-2xl overflow-hidden border-2 border-[#0c2340] bg-slate-950 relative max-w-md mx-auto">
            <video ref={videoRef} playsInline muted className="w-full h-64 object-cover" />
            <canvas ref={canvasRef} className="hidden" />
            <div className="p-2.5 text-center text-xs font-bold text-amber-300 bg-[#0c2340]">
              {isEn ? 'Point camera at Parent Gate Pass QR Code' : 'पैरेंट्स के Gate Pass QR कोड पर कैमरा रखें'}
            </div>
          </div>
        )}
      </div>

      {/* Approved Passes Ready at Gate */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-6">
        <h3 className="text-sm font-extrabold text-slate-900 mb-3">
          {isEn ? 'Active Approved Passes Waiting at Gate' : 'गेट पर प्रतीक्षारत स्वीकृत पास'} ({approvedPasses.length})
        </h3>
        {approvedPasses.length === 0 ? (
          <p className="text-xs text-slate-500 py-4 text-center">
            {isEn ? 'No active passes waiting at the gate right now.' : 'इस समय कोई सक्रिय गेट पास प्रतीक्षा में नहीं है।'}
          </p>
        ) : (
          <div className="divide-y divide-slate-100">
            {approvedPasses.map((p) => (
              <div key={p.id} className="py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-extrabold text-slate-900 tabular-nums">{p.id}</span>
                    {p.locked && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-bold text-rose-700">
                        <Lock className="w-3 h-3" /> {isEn ? 'Locked' : 'लॉक'}
                      </span>
                    )}
                  </div>
                  <div className="text-sm font-bold text-slate-900">
                    {p.studentName} · {getClassName(p.className) || p.className}
                  </div>
                  <div className="text-xs text-slate-600">
                    {isEn ? 'Pickup:' : 'लेने वाले:'} {p.pickupPersonName} ({p.pickupRelation}) · {p.reason}
                  </div>
                </div>
                <div className="flex flex-wrap gap-2 shrink-0">
                  {!isGuard && !p.otpHiddenForGuard && p.parentMobile && (
                    <button
                      type="button"
                      onClick={() => sendGatePassOtpViaWhatsapp(p, currentUserName)}
                      className="min-h-[40px] px-3 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-800 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                    >
                      <MessageCircle className="w-3.5 h-3.5" />
                      <span>{isEn ? 'WhatsApp OTP' : 'WhatsApp OTP'}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleResendOtp(p.id)}
                    disabled={busyPassId === p.id}
                    className="min-h-[40px] px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold cursor-pointer disabled:opacity-50"
                  >
                    {isEn ? 'Resend OTP' : 'नया OTP भेजें'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setTargetPassId(p.id);
                      setVerifyError(null);
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                    className="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-[#0c2340] text-amber-300 text-xs font-extrabold cursor-pointer"
                  >
                    {isEn ? 'Enter OTP' : 'OTP डालें'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );

  // Shared Issue / Walk-in View
  const renderIssueOrWalkInPanel = () => (
    <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-6 space-y-4">
      <div>
        <h3 className="text-base font-extrabold text-slate-900">
          {isGuard
            ? isEn
              ? 'Walk-in Visitor Pickup (Verify via Parent OTP)'
              : 'वॉक-इन विज़िटर पिकअप (अभिभावक OTP सत्यापन)'
            : isEn
            ? 'Issue Direct Early Gate Pass'
            : 'सीधा अर्ली गेट पास जारी करें'}
        </h3>
        <p className="text-xs text-slate-500 mt-0.5">
          {isGuard
            ? isEn
              ? 'OTP is sent ONLY to the registered parent app/mobile — ask visitor for the OTP from parent.'
              : 'OTP केवल पंजीकृत अभिभावक के ऐप/फोन पर जाएगा — विज़िटर से वही OTP लेकर नीचे सत्यापित करें।'
            : isEn
            ? 'For walk-in parents at school office without smartphone request.'
            : 'कार्यालय में सीधे आए अभिभावकों के लिए तुरंत OTP व पास बनाएं।'}
        </p>
      </div>

      {issueFeedback && (
        <div
          className={`p-3.5 rounded-xl border text-xs font-bold ${
            issueFeedback.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-rose-50 border-rose-200 text-rose-900'
          }`}
        >
          {issueFeedback.text}
        </div>
      )}

      {/* Active Walk-in Card awaiting OTP */}
      {activeWalkInPass && (
        <div className="p-4 rounded-2xl border-2 border-amber-400 bg-amber-50/70 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-extrabold text-amber-950">
              {isEn ? 'OTP Sent to Parent App' : 'अभिभावक ऐप पर OTP भेजा गया'} ({activeWalkInPass.id})
            </span>
            {!isGuard && activeWalkInPass.otpCode && (
              <span className="font-mono text-sm font-black text-[#0c2340] tabular-nums">
                OTP: {activeWalkInPass.otpCode}
              </span>
            )}
          </div>
          <p className="text-xs text-slate-700">
            <strong>{activeWalkInPass.studentName}</strong> · {isEn ? 'Visitor:' : 'आगंतुक:'}{' '}
            {activeWalkInPass.pickupPersonName} ({activeWalkInPass.pickupRelation})
          </p>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              inputMode="numeric"
              maxLength={6}
              value={walkInOtpInput}
              onChange={(e) => setWalkInOtpInput(e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder={isEn ? 'Enter 6-digit OTP from Parent' : 'अभिभावक से मिला 6-अंकीय OTP'}
              className="flex-1 min-h-[46px] px-3.5 rounded-xl border border-slate-300 bg-white font-mono text-lg font-extrabold tracking-widest text-center tabular-nums"
            />
            <button
              type="button"
              onClick={handleVerifyWalkInInline}
              disabled={issuing}
              className="min-h-[46px] px-5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold cursor-pointer"
            >
              {isEn ? 'Verify & Proceed to Exit' : 'OTP जांचें व छुट्टी दें'}
            </button>
            <button
              type="button"
              onClick={() => handleResendOtp(activeWalkInPass.id)}
              className="min-h-[46px] px-4 rounded-xl bg-white border border-slate-300 text-slate-700 text-xs font-bold cursor-pointer"
            >
              {isEn ? 'Resend OTP' : 'दोबारा भेजें'}
            </button>
          </div>
          {!isGuard && !activeWalkInPass.otpHiddenForGuard && activeWalkInPass.parentMobile && (
            <button
              type="button"
              onClick={() => sendGatePassOtpViaWhatsapp(activeWalkInPass, currentUserName)}
              className="min-h-[40px] px-3.5 py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <MessageCircle className="w-4 h-4" />
              <span>{isEn ? 'Send OTP via 1-Click WhatsApp' : 'WhatsApp पर OTP भेजें'}</span>
            </button>
          )}
        </div>
      )}

      {/* Student Selector */}
      <div>
        <label className="block text-xs font-bold text-slate-700 mb-1.5">
          {isEn ? '1. Search & Select Student *' : '1. विद्यार्थी खोजें और चुनें *'}
        </label>
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={studentSearch}
            onChange={(e) => setStudentSearch(e.target.value)}
            placeholder={isEn ? 'Type student name, ID, class or mobile...' : 'नाम, ID, क्लास या मोबाइल नंबर लिखें...'}
            className="w-full min-h-[44px] pl-10 pr-3.5 py-2 rounded-xl border border-slate-200 bg-slate-50/70 text-sm font-medium focus:bg-white focus:border-[#0c2340] focus:outline-none"
          />
        </div>
        <div className="mt-2 max-h-48 overflow-y-auto border border-slate-200 rounded-xl divide-y divide-slate-100">
          {matchingStudents.map((stu) => {
            const isSel = String(stu.Student_ID || '') === selectedStudentId;
            return (
              <button
                key={String(stu.Student_ID)}
                type="button"
                onClick={() => handleSelectStudentForIssue(stu)}
                className={`w-full px-3.5 py-2.5 text-left flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                  isSel ? 'bg-[#0c2340] text-white' : 'hover:bg-slate-50 text-slate-900'
                }`}
              >
                <div className="min-w-0">
                  <div className="text-xs sm:text-sm font-bold truncate">{stu.Student_Name}</div>
                  <div className={`text-[11px] truncate ${isSel ? 'text-blue-100' : 'text-slate-500'}`}>
                    {getClassName(stu.Class) || stu.Class} · {stu.Father_Name ? `F: ${stu.Father_Name}` : stu.Student_ID}
                  </div>
                </div>
                <span className={`font-mono text-[11px] tabular-nums shrink-0 ${isSel ? 'text-amber-300' : 'text-slate-500'}`}>
                  {stu.Student_ID}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {selectedStudentObj && (
        <form onSubmit={handleIssueOrWalkInSubmit} className="space-y-3 pt-2 border-t border-slate-100">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                {isEn ? 'Pickup Person Name *' : 'लेने वाले का नाम *'}
              </label>
              <input
                type="text"
                value={pickupName}
                onChange={(e) => setPickupName(e.target.value)}
                required
                className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-slate-200 text-sm font-semibold"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                {isEn ? 'Relation *' : 'संबंध *'}
              </label>
              <input
                type="text"
                value={pickupRelation}
                onChange={(e) => setPickupRelation(e.target.value)}
                required
                className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-slate-200 text-sm font-semibold"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                {isEn ? 'Visitor Mobile' : 'मोबाइल नंबर'}
              </label>
              <input
                type="tel"
                value={pickupMobile}
                onChange={(e) => setPickupMobile(e.target.value)}
                className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-slate-200 text-sm font-semibold tabular-nums"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">
              {isEn ? 'Pickup Reason *' : 'ले जाने का कारण *'}
            </label>
            <input
              type="text"
              value={walkinReason}
              onChange={(e) => setWalkinReason(e.target.value)}
              placeholder={isEn ? 'e.g. Parent arrived at gate for doctor visit' : 'जैसे: डॉक्टर के पास ले जाने हेतु गेट पर आए'}
              required
              className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-slate-200 text-sm font-medium"
            />
          </div>

          <button
            type="submit"
            disabled={issuing}
            className="min-h-[48px] px-6 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-extrabold flex items-center gap-2 cursor-pointer disabled:opacity-50"
          >
            <Send className="w-4 h-4" />
            <span>
              {issuing
                ? isEn
                  ? 'Sending OTP...'
                  : 'OTP भेजा जा रहा है...'
                : isGuard
                ? isEn
                  ? 'Send Walk-in OTP to Parent'
                  : 'अभिभावक को सत्यापन OTP भेजें'
                : isEn
                ? 'Generate Approved Pass & OTP'
                : 'पास मंजूर करें व OTP बनाएं'}
            </span>
          </button>
        </form>
      )}
    </div>
  );

  // Shared Daily Register View
  const renderRegisterPanel = () => (
    <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-6 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <h3 className="text-base font-extrabold text-slate-900">
          {isEn ? 'Daily Gate Pass Register' : 'दैनिक गेट पास रजिस्टर'} ({filteredRegister.length})
        </h3>
        {!isGuard && (
          <button
            type="button"
            onClick={exportRegisterCsv}
            className="min-h-[40px] px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold flex items-center gap-2 cursor-pointer self-start"
          >
            <FileSpreadsheet className="w-4 h-4 text-emerald-700" />
            <span>{isEn ? 'Export CSV' : 'CSV डाउनलोड करें'}</span>
          </button>
        )}
      </div>

      <div className="flex flex-col sm:flex-row gap-2.5">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={registerSearch}
            onChange={(e) => setRegisterSearch(e.target.value)}
            placeholder={isEn ? 'Search student, class, pickup person...' : 'छात्र, क्लास या लेने वाले से खोजें...'}
            className="w-full min-h-[42px] pl-9 pr-3 rounded-xl border border-slate-200 text-xs font-medium"
          />
        </div>
        <div className="flex flex-wrap gap-1.5">
          {(['all', 'Pending', 'Approved', 'Exited', 'Rejected'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setRegisterFilter(st)}
              className={`min-h-[42px] px-3 rounded-xl border text-xs font-bold cursor-pointer ${
                registerFilter === st
                  ? 'bg-[#0c2340] border-[#0c2340] text-amber-300'
                  : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
              }`}
            >
              {st === 'all' ? (isEn ? 'All' : 'सभी') : st}
            </button>
          ))}
        </div>
      </div>

      {filteredRegister.length === 0 ? (
        <div className="py-10 text-center text-xs text-slate-500">
          {isEn ? 'No gate passes match this filter.' : 'इस फ़िल्टर में कोई गेट पास रिकॉर्ड नहीं मिला।'}
        </div>
      ) : (
        <div className="divide-y divide-slate-100">
          {filteredRegister.map((p) => (
            <div key={p.id} className="py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs font-extrabold text-slate-900 tabular-nums">{p.id}</span>
                  <span className="text-xs text-slate-500 tabular-nums">{p.requestedAt}</span>
                </div>
                <div className="text-sm font-bold text-slate-900 mt-0.5">
                  {p.studentName} · {getClassName(p.className) || p.className}
                </div>
                <div className="text-xs text-slate-600">
                  {p.pickupPersonName} ({p.pickupRelation}) · {p.reason}
                </div>
                {p.exitTime && (
                  <div className="text-xs font-semibold text-blue-900 mt-1 tabular-nums">
                    {isEn ? 'Exited:' : 'बाहर समय:'} {p.exitTime} · {p.verifiedBy || 'Staff'}
                  </div>
                )}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {renderStatusTag(p.status)}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );

  return (
    <div className="space-y-5">
      {/* Top Header */}
      <div className="bg-[#0c2340] text-white rounded-2xl p-4 sm:p-5 border border-slate-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-11 h-11 rounded-xl bg-amber-400 text-[#0c2340] flex items-center justify-center shrink-0">
            <ShieldCheck className="w-6 h-6" />
          </div>
          <div>
            <h2 className="text-base sm:text-lg font-extrabold text-white">
              {isGuard
                ? isEn
                  ? 'School Gatekeeper Security Desk'
                  : 'स्कूल गेटकीपर (Guard) सुरक्षा डेस्क'
                : isEn
                ? 'Gate Pass & Hybrid OTP Control'
                : 'अर्ली गेट पास व हाइब्रिड OTP प्रबंधन'}
            </h2>
            <p className="text-xs text-blue-100/90 mt-0.5">
              {currentUserName} ·{' '}
              <span className="tabular-nums">
                {pendingPasses.length} {isEn ? 'Pending' : 'प्रतीक्षारत'} · {approvedPasses.length}{' '}
                {isEn ? 'Active at Gate' : 'गेट पर सक्रिय'}
              </span>
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {!isGuard && isManager && (
            <button
              type="button"
              onClick={() => setStaffTab(staffTab === 'settings' ? 'pending' : 'settings')}
              className={`min-h-[44px] px-3.5 py-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer border transition-colors ${
                staffTab === 'settings'
                  ? 'bg-amber-400 border-amber-300 text-[#0c2340] font-extrabold'
                  : 'bg-white/10 hover:bg-white/20 border-white/15 text-amber-200'
              }`}
            >
              <Settings className="w-4 h-4" />
              <span>{isEn ? 'OTP & Guard Settings' : 'OTP व गार्ड सेटिंग'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => onRefresh()}
            disabled={isRefreshing}
            className="min-h-[44px] px-4 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 shrink-0"
          >
            <RefreshCw className={`w-4 h-4 ${isRefreshing ? 'animate-spin' : ''}`} />
            <span>{isEn ? 'Refresh' : 'रिफ्रेश करें'}</span>
          </button>
        </div>
      </div>

      {/* Navigation Tabs */}
      {isGuard ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
          <button
            type="button"
            onClick={() => setGuardTab('verify')}
            className={`min-h-[48px] px-3 py-2.5 rounded-xl border text-xs sm:text-sm font-extrabold flex items-center justify-center gap-2 cursor-pointer ${
              guardTab === 'verify'
                ? 'bg-[#0c2340] border-[#0c2340] text-amber-300'
                : 'bg-white border-slate-200 text-slate-800 hover:bg-slate-50'
            }`}
          >
            <QrCode className="w-4 h-4" />
            <span>{isEn ? '1. Verify Exit (OTP / QR)' : '1. OTP / QR जांचें'}</span>
          </button>
          {config.allowWalkInAtGate && (
            <button
              type="button"
              onClick={() => setGuardTab('walkin')}
              className={`min-h-[48px] px-3 py-2.5 rounded-xl border text-xs sm:text-sm font-extrabold flex items-center justify-center gap-2 cursor-pointer ${
                guardTab === 'walkin'
                  ? 'bg-[#0c2340] border-[#0c2340] text-amber-300'
                  : 'bg-white border-slate-200 text-slate-800 hover:bg-slate-50'
              }`}
            >
              <UserPlus className="w-4 h-4" />
              <span>{isEn ? '2. Walk-in Pickup' : '2. वॉक-इन पिकअप'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setGuardTab('register')}
            className={`min-h-[48px] px-3 py-2.5 rounded-xl border text-xs sm:text-sm font-extrabold flex items-center justify-center gap-2 cursor-pointer ${
              guardTab === 'register'
                ? 'bg-[#0c2340] border-[#0c2340] text-amber-300'
                : 'bg-white border-slate-200 text-slate-800 hover:bg-slate-50'
            }`}
          >
            <LogOut className="w-4 h-4" />
            <span>{isEn ? '3. Today Register' : '3. आज का रजिस्टर'}</span>
          </button>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setStaffTab('pending')}
            className={`min-h-[44px] px-4 py-2 rounded-xl border text-xs sm:text-sm font-bold flex items-center gap-2 cursor-pointer ${
              staffTab === 'pending'
                ? 'bg-[#0c2340] border-[#0c2340] text-amber-300'
                : 'bg-white border-slate-200 text-slate-800 hover:bg-slate-50'
            }`}
          >
            <Clock className="w-4 h-4" />
            <span>
              {isEn ? 'Requests & Active' : 'अनुरोध व सक्रिय'} ({pendingPasses.length + approvedPasses.length})
            </span>
          </button>
          {canVerifyExit && (
            <button
              type="button"
              onClick={() => setStaffTab('verify')}
              className={`min-h-[44px] px-4 py-2 rounded-xl border text-xs sm:text-sm font-bold flex items-center gap-2 cursor-pointer ${
                staffTab === 'verify'
                  ? 'bg-[#0c2340] border-[#0c2340] text-amber-300'
                  : 'bg-white border-slate-200 text-slate-800 hover:bg-slate-50'
              }`}
            >
              <QrCode className="w-4 h-4" />
              <span>{isEn ? 'Verify Exit (OTP/QR)' : 'छुट्टी सत्यापित (OTP/QR)'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setStaffTab('issue')}
            className={`min-h-[44px] px-4 py-2 rounded-xl border text-xs sm:text-sm font-bold flex items-center gap-2 cursor-pointer ${
              staffTab === 'issue'
                ? 'bg-[#0c2340] border-[#0c2340] text-amber-300'
                : 'bg-white border-slate-200 text-slate-800 hover:bg-slate-50'
            }`}
          >
            <UserPlus className="w-4 h-4" />
            <span>{isEn ? 'Issue Direct Pass' : 'सीधा पास बनाएं'}</span>
          </button>
          <button
            type="button"
            onClick={() => setStaffTab('register')}
            className={`min-h-[44px] px-4 py-2 rounded-xl border text-xs sm:text-sm font-bold flex items-center gap-2 cursor-pointer ${
              staffTab === 'register'
                ? 'bg-[#0c2340] border-[#0c2340] text-amber-300'
                : 'bg-white border-slate-200 text-slate-800 hover:bg-slate-50'
            }`}
          >
            <FileSpreadsheet className="w-4 h-4" />
            <span>{isEn ? 'Exit Register' : 'रजिस्टर'}</span>
          </button>
        </div>
      )}

      {/* Guard Active Tab */}
      {isGuard && guardTab === 'verify' && renderVerifyExitPanel()}
      {isGuard && guardTab === 'walkin' && config.allowWalkInAtGate && renderIssueOrWalkInPanel()}
      {isGuard && guardTab === 'register' && renderRegisterPanel()}

      {/* Staff Active Tab */}
      {!isGuard && staffTab === 'pending' && (
        <div className="space-y-4">
          {/* Pending Queue */}
          <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-6">
            <h3 className="text-base font-extrabold text-slate-900 mb-3">
              {isEn ? 'Pending Parent Requests' : 'अभिभावक के प्रतीक्षारत अनुरोध'} ({pendingPasses.length})
            </h3>
            {pendingPasses.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-500">
                {isEn ? 'No pending gate pass requests right now.' : 'अभी कोई नया गेट पास अनुरोध लंबित नहीं है।'}
              </p>
            ) : (
              <div className="divide-y divide-slate-100">
                {pendingPasses.map((p) => (
                  <div key={p.id} className="py-4 space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs font-extrabold text-slate-900 tabular-nums">{p.id}</span>
                          <span className="text-xs text-slate-500 tabular-nums">{p.requestedAt}</span>
                        </div>
                        <div className="text-sm sm:text-base font-extrabold text-slate-900 mt-0.5">
                          {p.studentName} · {getClassName(p.className) || p.className}
                        </div>
                        <div className="text-xs text-slate-700 mt-0.5">
                          {isEn ? 'Pickup:' : 'लेने वाले:'}{' '}
                          <strong>
                            {p.pickupPersonName} ({p.pickupRelation})
                          </strong>
                          {p.pickupMobile ? ` · ${p.pickupMobile}` : ''}
                        </div>
                        <div className="text-xs text-slate-600 mt-0.5">
                          {isEn ? 'Reason:' : 'कारण:'} {p.reason}
                        </div>
                      </div>

                      {canApprove ? (
                        <div className="flex flex-wrap gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleApprove(p)}
                            disabled={busyPassId === p.id}
                            className="min-h-[42px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                          >
                            <CheckCircle2 className="w-4 h-4" />
                            <span>{isEn ? 'Approve & Issue OTP' : 'Approve करें (OTP भेजें)'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setRejectingId(p.id);
                              setRejectReason('');
                            }}
                            className="min-h-[42px] px-4 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-800 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                          >
                            <XCircle className="w-4 h-4" />
                            <span>{isEn ? 'Reject' : 'अस्वीकार'}</span>
                          </button>
                        </div>
                      ) : (
                        <span className="text-xs font-semibold text-amber-700">
                          {isEn ? 'Manager approval required' : 'मैनेजर स्वीकृति आवश्यक'}
                        </span>
                      )}
                    </div>

                    {rejectingId === p.id && (
                      <div className="flex flex-col sm:flex-row gap-2 bg-rose-50/70 p-3 rounded-xl border border-rose-200">
                        <input
                          type="text"
                          value={rejectReason}
                          onChange={(e) => setRejectReason(e.target.value)}
                          placeholder={isEn ? 'Optional reason for decline...' : 'अस्वीकृति का कारण लिखें...'}
                          className="flex-1 min-h-[40px] px-3 rounded-lg border border-rose-200 bg-white text-xs"
                        />
                        <button
                          type="button"
                          onClick={() => handleConfirmReject(p.id)}
                          disabled={busyPassId === p.id}
                          className="min-h-[40px] px-4 rounded-lg bg-rose-600 text-white text-xs font-bold cursor-pointer"
                        >
                          {isEn ? 'Confirm Decline' : 'पक्का अस्वीकार करें'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setRejectingId(null)}
                          className="min-h-[40px] px-3 rounded-lg bg-white border border-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
                        >
                          {isEn ? 'Cancel' : 'रद्द'}
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Active Approved List with OTP + 1-Click WhatsApp */}
          <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-6">
            <h3 className="text-base font-extrabold text-slate-900 mb-3">
              {isEn ? 'Approved Passes (Live OTP Active)' : 'स्वीकृत गेट पास (लाइव OTP सक्रिय)'} ({approvedPasses.length})
            </h3>
            {approvedPasses.length === 0 ? (
              <p className="py-5 text-center text-xs text-slate-500">
                {isEn ? 'No active approved passes right now.' : 'अभी कोई सक्रिय स्वीकृत गेट पास नहीं है।'}
              </p>
            ) : (
              <div className="divide-y divide-slate-100">
                {approvedPasses.map((p) => (
                  <div key={p.id} className="py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-extrabold text-slate-900 tabular-nums">{p.id}</span>
                        {p.otpCode && (
                          <span className="font-mono text-xs font-black px-2 py-0.5 rounded bg-[#0c2340] text-amber-300 tabular-nums">
                            OTP: {p.otpCode}
                          </span>
                        )}
                      </div>
                      <div className="text-sm font-bold text-slate-900 mt-1">
                        {p.studentName} · {getClassName(p.className) || p.className}
                      </div>
                      <div className="text-xs text-slate-600">
                        {p.pickupPersonName} ({p.pickupRelation}) · {isEn ? 'Valid till:' : 'वैध:'} {p.otpExpiresAt}
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2 shrink-0">
                      {p.parentMobile && (
                        <button
                          type="button"
                          onClick={() => sendGatePassOtpViaWhatsapp(p, currentUserName)}
                          className="min-h-[40px] px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                        >
                          <MessageCircle className="w-3.5 h-3.5" />
                          <span>{isEn ? 'WhatsApp OTP' : 'WhatsApp OTP'}</span>
                        </button>
                      )}
                      {canVerifyExit && (
                        <button
                          type="button"
                          onClick={() => {
                            setTargetPassId(p.id);
                            setOtpInput(p.otpCode || '');
                            setStaffTab('verify');
                            handlePreviewOtp(undefined, p.otpCode || '', p.id);
                          }}
                          className="min-h-[40px] px-3.5 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-[#0c2340] text-xs font-extrabold cursor-pointer"
                        >
                          {isEn ? 'Verify Exit' : 'छुट्टी दर्ज करें'}
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {!isGuard && staffTab === 'verify' && canVerifyExit && renderVerifyExitPanel()}
      {!isGuard && staffTab === 'issue' && renderIssueOrWalkInPanel()}
      {!isGuard && staffTab === 'register' && renderRegisterPanel()}

      {/* Manager-only Hybrid OTP & Guard Portal Settings */}
      {isManager && staffTab === 'settings' && (
        <form onSubmit={handleSaveSettings} className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-6 space-y-5">
          <div>
            <h3 className="text-base font-extrabold text-slate-900">
              {isEn ? 'Hybrid OTP & Guard Portal Configuration' : 'हाइब्रिड OTP व गार्ड पोर्टल सेटिंग्स'}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              {isEn
                ? 'Choose between zero-cost in-app OTP or automatic server SMS/WhatsApp API with free fallback.'
                : 'बिना खर्च वाला Free इन-ऐप OTP चुनें या Paid SMS/WhatsApp API (फ्री फॉलबैक सहित) सक्रिय करें।'}
            </p>
          </div>

          {cfgMessage && (
            <div
              className={`p-3 rounded-xl border text-xs font-bold ${
                cfgMessage.type === 'success'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-rose-50 border-rose-200 text-rose-900'
              }`}
            >
              {cfgMessage.text}
            </div>
          )}

          {/* Mode Selection Cards */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <label
              className={`p-4 rounded-2xl border-2 cursor-pointer transition-colors ${
                cfgDraft.otpMode === 'free_hybrid'
                  ? 'border-[#0c2340] bg-blue-50/40'
                  : 'border-slate-200 hover:bg-slate-50'
              }`}
            >
              <div className="flex items-start gap-2.5">
                <input
                  type="radio"
                  name="otpMode"
                  checked={cfgDraft.otpMode === 'free_hybrid'}
                  onChange={() => setCfgDraft((d) => ({ ...d, otpMode: 'free_hybrid' }))}
                  className="mt-1"
                />
                <div>
                  <div className="text-sm font-extrabold text-slate-900">
                    {isEn ? 'Free Hybrid Mode (₹0 Cost)' : 'फ्री हाइब्रिड मोड (₹0 खर्च)'}
                  </div>
                  <p className="text-xs text-slate-600 mt-1">
                    {isEn
                      ? 'Parent sees live OTP & QR inside Parent App + instant Web Push notification + 1-click staff WhatsApp.'
                      : 'अभिभावक ऐप में लाइव OTP + QR + तुरंत पुश नोटिफिकेशन + टीचर/मैनेजर द्वारा 1-क्लिक WhatsApp शेयर।'}
                  </p>
                </div>
              </div>
            </label>

            <label
              className={`p-4 rounded-2xl border-2 cursor-pointer transition-colors ${
                cfgDraft.otpMode === 'auto_sms_with_fallback'
                  ? 'border-[#0c2340] bg-blue-50/40'
                  : 'border-slate-200 hover:bg-slate-50'
              }`}
            >
              <div className="flex items-start gap-2.5">
                <input
                  type="radio"
                  name="otpMode"
                  checked={cfgDraft.otpMode === 'auto_sms_with_fallback'}
                  onChange={() => setCfgDraft((d) => ({ ...d, otpMode: 'auto_sms_with_fallback' }))}
                  className="mt-1"
                />
                <div>
                  <div className="text-sm font-extrabold text-slate-900">
                    {isEn ? 'Auto SMS / WhatsApp API + Free Fallback' : 'ऑटो SMS / WhatsApp API + फ्री फॉलबैक'}
                  </div>
                  <p className="text-xs text-slate-600 mt-1">
                    {isEn
                      ? 'Automatically sends OTP via Fast2SMS / MSG91 / Meta WhatsApp configured in server environment, with Free In-App + Push fallback.'
                      : 'सर्वर पर सेट Fast2SMS / MSG91 / WhatsApp API से स्वतः OTP भेजता है, और न होने पर स्वतः Free ऐप + Push से भेजता है।'}
                  </p>
                  <p className="text-[11px] font-bold mt-2 text-slate-700">
                    {config.smsProviderConfigured
                      ? `✓ ${isEn ? 'Server Provider Active:' : 'सर्वर प्रोवाइडर सक्रिय:'} ${config.smsProviderName}`
                      : isEn
                      ? 'Server SMS/WhatsApp provider env not configured yet — auto-uses Free Mode.'
                      : 'सर्वर पर SMS API Key अभी सेट नहीं है — स्वतः फ्री मोड चलेगा।'}
                  </p>
                </div>
              </div>
            </label>
          </div>

          {/* Role & Security Toggles */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-100">
            <label className="flex items-center justify-between gap-3 p-3.5 rounded-xl border border-slate-200 cursor-pointer">
              <div>
                <div className="text-xs sm:text-sm font-bold text-slate-900">
                  {isEn ? 'Enable Dedicated Guard Portal' : 'गार्ड (Gatekeeper) पोर्टल चालू रखें'}
                </div>
                <div className="text-[11px] text-slate-500">
                  {isEn
                    ? 'Turn OFF if your school has no guard (Teachers/Manager handle gate).'
                    : 'यदि स्कूल में गार्ड न हो तो बंद करें (टीचर व मैनेजर स्वयं संभालेंगे)।'}
                </div>
              </div>
              <input
                type="checkbox"
                checked={cfgDraft.guardPortalEnabled}
                onChange={(e) => setCfgDraft((d) => ({ ...d, guardPortalEnabled: e.target.checked }))}
                className="w-5 h-5 accent-[#0c2340]"
              />
            </label>

            <label className="flex items-center justify-between gap-3 p-3.5 rounded-xl border border-slate-200 cursor-pointer">
              <div>
                <div className="text-xs sm:text-sm font-bold text-slate-900">
                  {isEn ? 'Allow Walk-in Pickup at Gate' : 'गेट पर वॉक-इन पिकअप की अनुमति'}
                </div>
                <div className="text-[11px] text-slate-500">
                  {isEn ? 'Guard can trigger parent OTP for unscheduled visitors.' : 'बिना पूर्व-अनुरोध आए अभिभावक को OTP भेजने की अनुमति।'}
                </div>
              </div>
              <input
                type="checkbox"
                checked={cfgDraft.allowWalkInAtGate}
                onChange={(e) => setCfgDraft((d) => ({ ...d, allowWalkInAtGate: e.target.checked }))}
                className="w-5 h-5 accent-[#0c2340]"
              />
            </label>

            <label className="flex items-center justify-between gap-3 p-3.5 rounded-xl border border-slate-200 cursor-pointer">
              <div>
                <div className="text-xs sm:text-sm font-bold text-slate-900">
                  {isEn ? 'Allow Teachers to Approve Passes' : 'शिक्षकों को पास Approve करने की अनुमति'}
                </div>
                <div className="text-[11px] text-slate-500">
                  {isEn ? 'Class teachers can approve & generate OTPs.' : 'कक्षा अध्यापक भी अनुरोध स्वीकृत कर सकेंगे।'}
                </div>
              </div>
              <input
                type="checkbox"
                checked={cfgDraft.allowTeacherApproval}
                onChange={(e) => setCfgDraft((d) => ({ ...d, allowTeacherApproval: e.target.checked }))}
                className="w-5 h-5 accent-[#0c2340]"
              />
            </label>

            <label className="flex items-center justify-between gap-3 p-3.5 rounded-xl border border-slate-200 cursor-pointer">
              <div>
                <div className="text-xs sm:text-sm font-bold text-slate-900">
                  {isEn ? 'Allow Teachers to Verify Gate Exit' : 'शिक्षकों को गेट पर OTP सत्यापित करने की अनुमति'}
                </div>
                <div className="text-[11px] text-slate-500">
                  {isEn ? 'Essential when Guard Portal is turned OFF.' : 'गार्ड न होने पर शिक्षक स्वयं छुट्टी सत्यापित करेंगे।'}
                </div>
              </div>
              <input
                type="checkbox"
                checked={cfgDraft.allowTeacherVerifyExit}
                onChange={(e) => setCfgDraft((d) => ({ ...d, allowTeacherVerifyExit: e.target.checked }))}
                className="w-5 h-5 accent-[#0c2340]"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                {isEn ? 'OTP Validity Window (Minutes: 5–60)' : 'OTP वैधता समय (मिनट: 5–60)'}
              </label>
              <input
                type="number"
                min={5}
                max={60}
                value={cfgDraft.otpExpiryMinutes}
                onChange={(e) =>
                  setCfgDraft((d) => ({ ...d, otpExpiryMinutes: Math.min(60, Math.max(5, Number(e.target.value) || 15)) }))
                }
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 text-sm font-bold tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                {isEn ? 'Max Wrong OTP Attempts Lock (3–10)' : 'गलत OTP लॉक सीमा (3–10)'}
              </label>
              <input
                type="number"
                min={3}
                max={10}
                value={cfgDraft.maxWrongAttempts}
                onChange={(e) =>
                  setCfgDraft((d) => ({ ...d, maxWrongAttempts: Math.min(10, Math.max(3, Number(e.target.value) || 5)) }))
                }
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 text-sm font-bold tabular-nums"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={savingCfg}
            className="min-h-[46px] px-6 py-2.5 rounded-xl bg-[#0c2340] hover:bg-[#10316b] text-amber-300 text-sm font-extrabold cursor-pointer disabled:opacity-50"
          >
            {savingCfg
              ? isEn
                ? 'Saving Settings...'
                : 'सेव हो रहा है...'
              : isEn
              ? 'Save Gate Pass Settings'
              : 'गेट पास सेटिंग्स सेव करें'}
          </button>
        </form>
      )}
    </div>
  );
};

export default StaffGatePassManager;
