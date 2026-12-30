import React, { useState } from 'react';
import type { SchoolBillingSnapshot } from '../config/licenseConfig';
import { getStaffAuthHeaders } from '../utils/feeRecoveryHelper';

interface StudentUsageBannerProps {
  billing: SchoolBillingSnapshot;
  schoolId: string;
  schoolName?: string;
  supportPhone?: string;
  compact?: boolean;
  showAddonRequest?: boolean;
  onUpgradeClick?: () => void;
  currentLang?: 'en' | 'hi';
}

export const StudentUsageBanner: React.FC<StudentUsageBannerProps> = ({
  billing,
  schoolId,
  schoolName,
  supportPhone,
  compact = false,
  showAddonRequest = true,
  onUpgradeClick,
  currentLang = 'hi',
}) => {
  const isEn = currentLang === 'en';
  const [reqSent, setReqSent] = useState(false);
  const [reqBusy, setReqBusy] = useState(false);

  const pct = Math.min(100, Math.max(0, billing.studentUsagePct));
  const barColor =
    billing.usageStatus === 'over_limit' || billing.seatsRemaining === 0
      ? 'bg-rose-600'
      : billing.usageStatus === 'near_limit'
        ? 'bg-amber-500'
        : 'bg-emerald-500';

  const statusTone =
    billing.usageStatus === 'over_limit' || billing.seatsRemaining === 0
      ? 'bg-rose-50 border-rose-300 text-rose-950'
      : billing.usageStatus === 'near_limit'
        ? 'bg-amber-50 border-amber-300 text-amber-950'
        : 'bg-emerald-50/70 border-emerald-200 text-emerald-950';

  const handleRequestAddon = async (extraSeats = 20) => {
    setReqBusy(true);
    try {
      await fetch('/api/saas/addon-request', {
        method: 'POST',
        headers: getStaffAuthHeaders(true),
        body: JSON.stringify({
          schoolId,
          requestedSeats: extraSeats,
          activeStudents: billing.activeStudents,
          currentLimit: billing.effectiveStudentLimit,
        }),
      }).catch(() => {});
      setReqSent(true);
    } finally {
      setReqBusy(false);
    }

    const cleanPhone = String(supportPhone || '').replace(/\D/g, '');
    if (cleanPhone.length >= 10) {
      const msg = isEn
        ? `Hello, our school (${schoolName || schoolId}) currently has ${billing.activeStudents}/${billing.effectiveStudentLimit} students. Please add +${extraSeats} Extra Student Seats or share upgrade options.`
        : `नमस्ते, हमारे स्कूल (${schoolName || schoolId}) में ${billing.activeStudents}/${billing.effectiveStudentLimit} छात्र हो गए हैं। कृपया +${extraSeats} Extra Student Add-on जोड़ें या प्लान अपग्रेड बताएं।`;
      const wa = `https://wa.me/91${cleanPhone.slice(-10)}?text=${encodeURIComponent(msg)}`;
      const a = document.createElement('a');
      a.href = wa;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      document.body.appendChild(a);
      a.click();
      a.remove();
    }
  };

  return (
    <div
      className={`rounded-xl border ${compact ? 'p-2.5' : 'p-3.5'} ${statusTone} space-y-2`}
      title={
        isEn
          ? `Active: ${billing.activeStudents} | Total DB rows: ${billing.totalStudentRows} (${billing.inactiveExcludedCount} TC/Inactive excluded from billing)`
          : `सक्रिय छात्र: ${billing.activeStudents} | कुल रिकॉर्ड: ${billing.totalStudentRows} (${billing.inactiveExcludedCount} TC/Inactive गिनती से बाहर)`
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 font-extrabold flex-wrap">
          <i className="fa-solid fa-users text-[11px]"></i>
          <span>
            {billing.activeStudents} / {billing.effectiveStudentLimit}
          </span>
          <span className="text-[10px] font-bold opacity-80">
            ({billing.baseStudentLimit} Base
            {billing.extraStudentSeats > 0 ? ` + ${billing.extraStudentSeats} Add-on` : ''})
          </span>
          {billing.inactiveExcludedCount > 0 && (
            <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-white/70 border border-slate-200/80 text-slate-600">
              {billing.inactiveExcludedCount} TC/Inactive {isEn ? 'excl.' : 'अलग'}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 text-[10px] font-bold">
          <span className="px-1.5 py-0.5 rounded bg-white/80 border border-slate-200/80">
            {isEn ? 'Staff' : 'स्टाफ'}: ≤{billing.effectiveStaffLimit}
          </span>
          <span className="px-1.5 py-0.5 rounded bg-white/80 border border-slate-200/80">
            {isEn ? 'Vans' : 'वैन'}: ≤{billing.effectiveVanLimit}
          </span>
          {billing.seatsRemaining === 0 && (
            <span className="px-1.5 py-0.5 rounded bg-rose-600 text-white font-black">
              {isEn ? 'LIMIT FULL' : 'सीमा पूर्ण'}
            </span>
          )}
        </div>
      </div>

      <div className="w-full h-2 rounded-full bg-white/80 overflow-hidden border border-slate-200/70">
        <div className={`h-full transition-all duration-300 ${barColor}`} style={{ width: `${pct}%` }} />
      </div>

      {showAddonRequest && (billing.seatsRemaining === 0 || billing.usageStatus !== 'normal') && (
        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
          <span className="text-[11px] font-bold">
            {billing.seatsRemaining === 0
              ? isEn
                ? 'Limit reached — request Extra Student Add-on or upgrade plan.'
                : 'सीमा पूरी हो गई है — Extra Student Add-on लें या प्लान अपग्रेड करें।'
              : isEn
                ? `Only ${billing.seatsRemaining} seats left in your current plan.`
                : `आपके वर्तमान प्लान में केवल ${billing.seatsRemaining} सीटें शेष हैं।`}
          </span>
          <div className="flex items-center gap-1.5">
            {reqSent ? (
              <span className="text-[11px] font-extrabold text-emerald-700">
                ✓ {isEn ? 'Request logged' : 'रिक्वेस्ट भेजी गई'}
              </span>
            ) : (
              <button
                type="button"
                disabled={reqBusy}
                onClick={() => handleRequestAddon(20)}
                className="px-2.5 py-1 rounded-lg bg-[#0c2340] hover:bg-[#10316b] text-amber-300 text-[11px] font-extrabold cursor-pointer disabled:opacity-60"
              >
                +20 Add-on {isEn ? 'Request' : 'माँगें'}
              </button>
            )}
            {onUpgradeClick && (
              <button
                type="button"
                onClick={onUpgradeClick}
                className="px-2.5 py-1 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 text-[11px] font-bold cursor-pointer"
              >
                {isEn ? 'Plans' : 'प्लान देखें'}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
