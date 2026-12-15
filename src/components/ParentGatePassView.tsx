import React, { useEffect, useMemo, useState } from 'react';
import {
  ShieldCheck,
  QrCode,
  Clock,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  RefreshCw,
  Send,
  UserCheck,
  Phone,
  Lock,
  Sparkles,
} from 'lucide-react';
import type { GatePassConfig, GatePassRecord } from '../types/gatePass';
import { requestGatePass } from '../utils/gatePassHelper';

export interface ParentGatePassViewProps {
  studentId: string;
  studentName: string;
  className: string;
  fatherName?: string;
  parentMobile: string;
  currentLang: 'en' | 'hi';
  passes: GatePassRecord[];
  config: GatePassConfig;
  isRefreshing: boolean;
  onRefresh: () => Promise<void> | void;
  onPassChanged: (updatedPass?: GatePassRecord) => Promise<void> | void;
}

const RELATION_PRESETS = [
  { en: 'Father', hi: 'पिता (Father)' },
  { en: 'Mother', hi: 'माता (Mother)' },
  { en: 'Uncle / Chacha', hi: 'चाचा / ताऊ / मामा' },
  { en: 'Aunt / Bua', hi: 'बुआ / मौसी / चाची' },
  { en: 'Grandparent', hi: 'दादा / दादी / नाना' },
  { en: 'Elder Sibling', hi: 'बड़ा भाई / बहन' },
];

const REASON_PRESETS = [
  { en: 'Doctor / Medical Visit', hi: 'डॉक्टर / मेडिकल अपॉइंटमेंट' },
  { en: 'Urgent Family Work', hi: 'ज़रूरी पारिवारिक कार्य' },
  { en: 'Outstation Travel', hi: 'शहर से बाहर यात्रा' },
  { en: 'Feeling Unwell', hi: 'तबीयत ठीक न होना' },
];

function formatCountdown(msRemaining: number, isEn: boolean): string {
  if (msRemaining <= 0) return isEn ? 'Expired' : 'समय समाप्त';
  const totalSec = Math.floor(msRemaining / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export const ParentGatePassView: React.FC<ParentGatePassViewProps> = ({
  studentId,
  studentName,
  className,
  fatherName,
  parentMobile,
  currentLang,
  passes,
  config,
  isRefreshing,
  onRefresh,
  onPassChanged,
}) => {
  const isEn = currentLang === 'en';
  const [pickupPersonName, setPickupPersonName] = useState(fatherName || '');
  const [pickupRelation, setPickupRelation] = useState('Father');
  const [pickupMobile, setPickupMobile] = useState(parentMobile || '');
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [qrMap, setQrMap] = useState<Record<string, string>>({});

  useEffect(() => {
    setPickupPersonName((prev) => prev || fatherName || '');
    setPickupMobile((prev) => prev || parentMobile || '');
  }, [fatherName, parentMobile]);

  const studentPasses = useMemo(() => {
    const sid = String(studentId || '').trim().toLowerCase();
    return passes
      .filter((p) => String(p.studentId || '').trim().toLowerCase() === sid)
      .sort((a, b) => String(b.requestedAt || '').localeCompare(String(a.requestedAt || '')));
  }, [passes, studentId]);

  const activeApprovedPass = useMemo(() => {
    return studentPasses.find((p) => p.status === 'Approved') || null;
  }, [studentPasses]);

  const activePendingPass = useMemo(() => {
    return studentPasses.find((p) => p.status === 'Pending') || null;
  }, [studentPasses]);

  // Live 1-second timer only while an Approved pass has an active countdown
  useEffect(() => {
    if (!activeApprovedPass) return;
    setNowMs(Date.now());
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [activeApprovedPass?.id, activeApprovedPass?.otpExpiresAtMs]);

  // Generate QR Data URLs for active approved passes
  useEffect(() => {
    let cancelled = false;
    const approvedList = studentPasses.filter((p) => p.status === 'Approved' && p.qrToken && !qrMap[p.id]);
    if (approvedList.length === 0) return;

    (async () => {
      try {
        const QRCodeLib = (await import('qrcode')).default || (await import('qrcode'));
        const nextEntries: Record<string, string> = {};
        for (const p of approvedList) {
          const url = await QRCodeLib.toDataURL(p.qrToken, {
            width: 240,
            margin: 1.5,
            color: { dark: '#0c2340', light: '#ffffff' },
            errorCorrectionLevel: 'M',
          });
          nextEntries[p.id] = url;
        }
        if (!cancelled && Object.keys(nextEntries).length > 0) {
          setQrMap((prev) => ({ ...prev, ...nextEntries }));
        }
      } catch {}
    })();

    return () => {
      cancelled = true;
    };
  }, [studentPasses, qrMap]);

  const handleSubmitRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    if (!pickupPersonName.trim()) {
      setFeedback({
        type: 'error',
        text: isEn ? 'Please enter the pickup person name.' : 'कृपया लेने आने वाले व्यक्ति का नाम लिखें।',
      });
      return;
    }
    if (!reason.trim()) {
      setFeedback({
        type: 'error',
        text: isEn ? 'Please enter a brief reason for early pickup.' : 'कृपया जल्दी छुट्टी का संक्षिप्त कारण लिखें।',
      });
      return;
    }

    setSubmitting(true);
    const res = await requestGatePass({
      studentId,
      studentName,
      className,
      pickupPersonName: pickupPersonName.trim(),
      pickupRelation: pickupRelation.trim() || 'Guardian',
      pickupMobile: pickupMobile.trim() || parentMobile,
      reason: reason.trim(),
      mode: 'parent_request',
    });
    setSubmitting(false);

    if (!res.ok || !res.pass) {
      setFeedback({
        type: 'error',
        text: res.error || (isEn ? 'Could not submit Gate Pass request.' : 'गेट पास अनुरोध भेजा नहीं जा सका।'),
      });
      return;
    }

    setReason('');
    setFeedback({
      type: 'success',
      text: isEn
        ? 'Gate Pass request sent! You will receive the live 6-digit OTP here once approved by Teacher/Manager.'
        : 'गेट पास अनुरोध सफलतापूर्वक भेज दिया गया! अध्यापक/प्रबंधक द्वारा स्वीकृत होते ही आपका लाइव 6-अंकीय OTP यहीं दिखेगा।',
    });
    await onPassChanged(res.pass);
  };

  const renderStatusLabel = (pass: GatePassRecord) => {
    switch (pass.status) {
      case 'Approved':
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-bold bg-emerald-50 text-emerald-800 border border-emerald-200">
            <CheckCircle2 className="w-3.5 h-3.5" />
            {isEn ? 'Active · Ready for Gate' : 'स्वीकृत · गेट पर दिखाएं'}
          </span>
        );
      case 'Pending':
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-bold bg-amber-50 text-amber-800 border border-amber-200">
            <Clock className="w-3.5 h-3.5" />
            {isEn ? 'Awaiting Approval' : 'स्वीकृति की प्रतीक्षा में'}
          </span>
        );
      case 'Exited':
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-bold bg-blue-50 text-blue-900 border border-blue-200">
            <UserCheck className="w-3.5 h-3.5" />
            {isEn ? 'Exited Safely' : 'सुरक्षित छुट्टी हो चुकी'}
          </span>
        );
      case 'Rejected':
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-bold bg-rose-50 text-rose-800 border border-rose-200">
            <XCircle className="w-3.5 h-3.5" />
            {isEn ? 'Declined' : 'अस्वीकृत'}
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-bold bg-slate-100 text-slate-700 border border-slate-200">
            <Clock className="w-3.5 h-3.5" />
            {isEn ? 'Expired' : 'समय समाप्त'}
          </span>
        );
    }
  };

  return (
    <div className="space-y-5">
      {/* Header Banner */}
      <div className="bg-[#0c2340] text-white rounded-2xl p-4 sm:p-5 border border-slate-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-11 h-11 rounded-xl bg-amber-400 text-[#0c2340] flex items-center justify-center shrink-0">
            <ShieldCheck className="w-6 h-6" />
          </div>
          <div>
            <h2 className="text-base sm:text-lg font-extrabold tracking-tight text-white">
              {isEn ? 'Early Gate Pass & Live OTP' : 'अर्ली गेट पास व लाइव OTP सुरक्षा'}
            </h2>
            <p className="text-xs text-blue-100/90 mt-0.5">
              {studentName} · {className} ·{' '}
              {isEn
                ? 'Child leaves school only after 6-digit OTP or QR verification.'
                : '6-अंकीय OTP या QR सत्यापन के बाद ही विद्यालय से छुट्टी मिलेगी।'}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => onRefresh()}
          disabled={isRefreshing}
          className="min-h-[44px] px-4 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50 shrink-0"
        >
          <RefreshCw className={`w-4 h-4 ${isRefreshing ? 'animate-spin' : ''}`} />
          <span>{isEn ? 'Refresh Pass Status' : 'पास स्टेटस रिफ्रेश करें'}</span>
        </button>
      </div>

      {/* Live Approved Gate Pass (OTP + QR Card) */}
      {activeApprovedPass && (
        <div className="bg-white rounded-2xl border-2 border-emerald-500 p-4 sm:p-6 shadow-sm">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pb-4 border-b border-slate-100">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-emerald-700">
                {activeApprovedPass.requestSource === 'guard_walkin'
                  ? isEn
                    ? 'Walk-in Gate Verification OTP'
                    : 'गेट पर वॉल्क-इन सत्यापन OTP'
                  : isEn
                  ? 'Active Early Gate Pass'
                  : 'सक्रिय गेट पास (Gate Pass Active)'}
              </p>
              <h3 className="text-base sm:text-lg font-extrabold text-slate-900 mt-0.5">
                {isEn ? 'Pass ID:' : 'पास आईडी:'}{' '}
                <span className="font-mono tabular-nums">{activeApprovedPass.id}</span>
              </h3>
            </div>
            {renderStatusLabel(activeApprovedPass)}
          </div>

          {activeApprovedPass.requestSource === 'guard_walkin' && (
            <div className="mt-4 p-3 rounded-xl bg-amber-50 border border-amber-200 flex items-start gap-2.5 text-xs text-amber-950">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <span className="font-bold">
                  {isEn ? 'Walk-in Pickup Alert at School Gate: ' : 'स्कूल गेट पर वॉक-इन पिकअप अलर्ट: '}
                </span>
                {activeApprovedPass.pickupPersonName} ({activeApprovedPass.pickupRelation})
                {isEn
                  ? ' is requesting to pick up your child. Share the OTP below ONLY if you know and authorize this person.'
                  : ' आपके बच्चे को लेने आए हैं। केवल यदि आप इन्हें जानते हैं और अनुमति देते हैं, तभी नीचे दिया OTP बताएं।'}
              </div>
            </div>
          )}

          {activeApprovedPass.locked && (
            <div className="mt-4 p-3 rounded-xl bg-rose-50 border border-rose-200 flex items-start gap-2.5 text-xs text-rose-900">
              <Lock className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <div>
                {isEn
                  ? 'This pass has been locked due to repeated wrong OTP attempts at the gate. Please request a fresh pass or contact the school office.'
                  : 'गेट पर बार-बार गलत OTP डालने के कारण यह पास लॉक हो गया है। कृपया स्कूल कार्यालय से संपर्क करें या नया पास बनाएं।'}
              </div>
            </div>
          )}

          <div className="mt-4 grid grid-cols-1 md:grid-cols-12 gap-4 items-center">
            {/* 6-Digit OTP Display */}
            <div className="md:col-span-7 bg-slate-50 border border-slate-200 rounded-xl p-4 sm:p-5">
              <div className="flex items-center justify-between gap-2 text-xs font-bold text-slate-600">
                <span>{isEn ? 'One-Time Gate OTP' : 'वन-टाइम गेट OTP'}</span>
                <span className="tabular-nums text-emerald-700 font-extrabold">
                  {isEn ? 'Expires in' : 'वैध समय:'}{' '}
                  {formatCountdown(activeApprovedPass.otpExpiresAtMs - nowMs, isEn)}
                </span>
              </div>
              <div className="mt-3 py-3 px-4 rounded-xl bg-[#0c2340] text-amber-300 text-center font-mono text-3xl sm:text-4xl font-black tracking-[0.28em] tabular-nums select-all">
                {activeApprovedPass.otpCode || '------'}
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2 text-xs text-slate-700">
                <div>
                  <span className="text-slate-500 block">{isEn ? 'Pickup By' : 'लेने वाले'}</span>
                  <span className="font-bold">
                    {activeApprovedPass.pickupPersonName} ({activeApprovedPass.pickupRelation})
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">{isEn ? 'Approved By' : 'स्वीकृतकर्ता'}</span>
                  <span className="font-bold">{activeApprovedPass.approvedBy || 'School Staff'}</span>
                </div>
              </div>
            </div>

            {/* Scannable QR Code */}
            <div className="md:col-span-5 flex flex-col items-center justify-center bg-slate-50 border border-slate-200 rounded-xl p-4">
              {qrMap[activeApprovedPass.id] ? (
                <img
                  src={qrMap[activeApprovedPass.id]}
                  alt={`Gate Pass QR ${activeApprovedPass.id}`}
                  className="w-40 h-40 rounded-lg border border-slate-200 bg-white p-1.5"
                />
              ) : (
                <div className="w-40 h-40 rounded-lg border border-slate-200 bg-white flex flex-col items-center justify-center text-slate-400 text-xs gap-2">
                  <QrCode className="w-8 h-8" />
                  <span>{isEn ? 'Generating QR...' : 'QR बन रहा है...'}</span>
                </div>
              )}
              <p className="mt-2 text-[11px] font-semibold text-slate-600 text-center">
                {isEn
                  ? 'Show this QR or share the 6-digit OTP at the school gate'
                  : 'स्कूल गेट पर यह QR स्कैन कराएं या 6-अंकीय OTP बताएं'}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Pending Notice Card */}
      {!activeApprovedPass && activePendingPass && (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 sm:p-5 flex items-start gap-3">
          <Clock className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
          <div className="text-xs sm:text-sm text-amber-950">
            <div className="font-bold">
              {isEn ? 'Gate Pass Request Pending Approval' : 'आपका गेट पास अनुरोध स्वीकृति की प्रतीक्षा में है'} (
              <span className="font-mono tabular-nums">{activePendingPass.id}</span>)
            </div>
            <p className="text-xs text-amber-900 mt-1">
              {isEn
                ? `Pickup: ${activePendingPass.pickupPersonName} (${activePendingPass.pickupRelation}) · Reason: ${activePendingPass.reason}. Once the Teacher or Manager approves, your live OTP & QR code will appear right here.`
                : `लेने वाले: ${activePendingPass.pickupPersonName} (${activePendingPass.pickupRelation}) · कारण: ${activePendingPass.reason}। टीचर या मैनेजर के Approve करते ही आपका लाइव OTP और QR कोड यहीं दिखने लगेगा।`}
            </p>
          </div>
        </div>
      )}

      {/* Request Early Gate Pass Form */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-6">
        <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100">
          <div>
            <h3 className="text-sm sm:text-base font-extrabold text-slate-900">
              {isEn ? 'Request Early Gate Pass' : 'नया अर्ली गेट पास अनुरोध भेजें'}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              {isEn
                ? `Valid for ${config.otpExpiryMinutes} minutes after approval`
                : `स्वीकृति के बाद ${config.otpExpiryMinutes} मिनट तक मान्य रहेगा`}
            </p>
          </div>
          <span className="text-[11px] font-bold text-slate-500 tabular-nums">
            {config.otpMode === 'auto_sms_with_fallback'
              ? isEn
                ? 'Auto SMS + In-App OTP'
                : 'SMS + इन-ऐप OTP'
              : isEn
              ? 'Free Live In-App + Push OTP'
              : 'फ्री लाइव ऐप + पुश OTP'}
          </span>
        </div>

        {feedback && (
          <div
            className={`mt-4 p-3 rounded-xl border text-xs font-semibold flex items-start gap-2 ${
              feedback.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-rose-50 border-rose-200 text-rose-900'
            }`}
          >
            {feedback.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-rose-700 shrink-0 mt-0.5" />
            )}
            <span>{feedback.text}</span>
          </div>
        )}

        <form onSubmit={handleSubmitRequest} className="mt-4 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5">
                {isEn ? 'Pickup Person Name *' : 'लेने आने वाले व्यक्ति का नाम *'}
              </label>
              <input
                type="text"
                value={pickupPersonName}
                onChange={(e) => setPickupPersonName(e.target.value)}
                placeholder={isEn ? 'e.g. Rajesh Kumar' : 'जैसे: राजेश कुमार'}
                className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-slate-200 bg-slate-50/70 text-sm font-semibold text-slate-900 focus:bg-white focus:border-[#0c2340] focus:outline-none"
                required
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5">
                {isEn ? 'Pickup Mobile Number' : 'लेने वाले का मोबाइल नंबर'}
              </label>
              <div className="relative">
                <Phone className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="tel"
                  value={pickupMobile}
                  onChange={(e) => setPickupMobile(e.target.value)}
                  placeholder="10-digit mobile"
                  className="w-full min-h-[44px] pl-10 pr-3.5 py-2.5 rounded-xl border border-slate-200 bg-slate-50/70 text-sm font-semibold text-slate-900 tabular-nums focus:bg-white focus:border-[#0c2340] focus:outline-none"
                />
              </div>
            </div>
          </div>

          {/* Quick Relation Selector */}
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">
              {isEn ? 'Relation with Student *' : 'विद्यार्थी से संबंध *'}
            </label>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 mb-2">
              {RELATION_PRESETS.map((rel) => {
                const active = pickupRelation.toLowerCase() === rel.en.toLowerCase();
                return (
                  <button
                    key={rel.en}
                    type="button"
                    onClick={() => setPickupRelation(rel.en)}
                    className={`min-h-[40px] px-3 py-1.5 rounded-lg border text-xs font-bold transition-colors cursor-pointer text-left truncate ${
                      active
                        ? 'bg-[#0c2340] border-[#0c2340] text-amber-300'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {isEn ? rel.en : rel.hi}
                  </button>
                );
              })}
            </div>
            <input
              type="text"
              value={pickupRelation}
              onChange={(e) => setPickupRelation(e.target.value)}
              placeholder={isEn ? 'Or type relation (e.g. Maternal Uncle)' : 'या संबंध लिखें'}
              className="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-800 focus:bg-white focus:border-[#0c2340] focus:outline-none"
            />
          </div>

          {/* Reason */}
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">
              {isEn ? 'Reason for Early Pickup *' : 'जल्दी ले जाने का कारण *'}
            </label>
            <div className="flex flex-wrap gap-2 mb-2">
              {REASON_PRESETS.map((r) => (
                <button
                  key={r.en}
                  type="button"
                  onClick={() => setReason(isEn ? r.en : r.hi)}
                  className="min-h-[36px] px-3 py-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-700 cursor-pointer"
                >
                  <Sparkles className="w-3 h-3 inline mr-1 text-amber-600" />
                  {isEn ? r.en : r.hi}
                </button>
              ))}
            </div>
            <textarea
              rows={2}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={
                isEn
                  ? 'Write reason clearly (e.g. Dental checkup at 12:30 PM)...'
                  : 'स्पष्ट कारण लिखें (जैसे: 12:30 बजे डॉक्टर के पास जाना है)...'
              }
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-slate-50/70 text-sm font-medium text-slate-900 focus:bg-white focus:border-[#0c2340] focus:outline-none"
              required
            />
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full sm:w-auto min-h-[46px] px-6 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-extrabold flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
          >
            <Send className="w-4 h-4" />
            <span>
              {submitting
                ? isEn
                  ? 'Sending Request...'
                  : 'अनुरोध भेजा जा रहा है...'
                : isEn
                ? 'Submit Gate Pass Request'
                : 'गेट पास अनुरोध भेजें'}
            </span>
          </button>
        </form>
      </div>

      {/* History List */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-6">
        <h3 className="text-sm sm:text-base font-extrabold text-slate-900 mb-3">
          {isEn ? 'Recent Gate Pass History' : 'पिछले गेट पास का रिकॉर्ड'} ({studentPasses.length})
        </h3>
        {studentPasses.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-500">
            {isEn
              ? 'No early gate passes requested yet for this student.'
              : 'इस विद्यार्थी के लिए अभी तक कोई गेट पास नहीं बना है।'}
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {studentPasses.map((p) => (
              <div key={p.id} className="py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-extrabold text-slate-900 tabular-nums">
                      {p.id}
                    </span>
                    <span className="text-xs text-slate-500 tabular-nums">{p.requestedAt}</span>
                  </div>
                  <div className="text-xs sm:text-sm font-bold text-slate-800 mt-1">
                    {p.pickupPersonName} ({p.pickupRelation})
                  </div>
                  <div className="text-xs text-slate-600 mt-0.5">{p.reason}</div>
                  {p.status === 'Exited' && p.exitTime && (
                    <div className="text-xs font-semibold text-blue-900 mt-1 tabular-nums">
                      {isEn ? 'Exited at:' : 'बाहर निकलने का समय:'} {p.exitTime} ·{' '}
                      {isEn ? 'Verified by' : 'सत्यापनकर्ता'} {p.verifiedBy || 'Staff'}
                    </div>
                  )}
                  {p.status === 'Rejected' && p.rejectedReason && (
                    <div className="text-xs font-semibold text-rose-700 mt-1">
                      {isEn ? 'Reason:' : 'अस्वीकृति कारण:'} {p.rejectedReason}
                    </div>
                  )}
                </div>
                <div className="shrink-0">{renderStatusLabel(p)}</div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

export default ParentGatePassView;
