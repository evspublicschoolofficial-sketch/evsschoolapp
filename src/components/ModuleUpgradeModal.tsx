import React, { useState } from 'react';
import {
  MODULE_PACKAGE_INFO,
  type ModuleFeatureKey,
  type SchoolLicenseState,
} from '../config/licenseConfig';
import { useLanguage } from '../contexts/LanguageContext';

interface ModuleUpgradeModalProps {
  moduleKey: ModuleFeatureKey | null;
  license: SchoolLicenseState;
  schoolDisplayName: string;
  onClose: () => void;
  onRefresh: (forceRefresh?: boolean) => Promise<SchoolLicenseState>;
}

function buildWhatsappUrl(rawPhone: string, message: string): string {
  const digits = String(rawPhone || '').replace(/\D/g, '');
  if (!digits) return '';
  const clean = digits.length === 10 ? `91${digits}` : digits;
  return `https://wa.me/${clean}?text=${encodeURIComponent(message)}`;
}

export const ModuleUpgradeModal: React.FC<ModuleUpgradeModalProps> = ({
  moduleKey,
  license,
  schoolDisplayName,
  onClose,
  onRefresh,
}) => {
  const { isEn, bi } = useLanguage();
  const [checking, setChecking] = useState(false);
  const [feedback, setFeedback] = useState<string>('');

  if (!moduleKey) return null;
  const meta = MODULE_PACKAGE_INFO[moduleKey];
  if (!meta) return null;

  const title = isEn ? meta.titleEn : meta.titleHi;
  const subtitle = isEn ? meta.subtitleEn : meta.subtitleHi;
  const includedItems = isEn ? meta.includedItemsEn : meta.includedItemsHi;

  const schoolName = license.schoolName || schoolDisplayName || 'School';
  const waTarget = license.supportWhatsapp || license.supportPhone;
  const waHref = buildWhatsappUrl(
    waTarget,
    bi(
      `Hello ${license.supportName || 'Admin'}, we would like to unlock / upgrade to Pro for "${meta.titleEn}" at our school (${schoolName}, School ID: ${license.schoolId}).`,
      `नमस्ते ${license.supportName || 'Admin'}, हमें अपने विद्यालय (${schoolName}, School ID: ${license.schoolId}) के लिए "${meta.titleEn}" (${meta.titleHi}) अनलॉक / Pro अपग्रेड कराना है।`
    )
  );

  const handleCheckStatus = async () => {
    setChecking(true);
    setFeedback('');
    try {
      const updated = await onRefresh(true);
      if (!updated.isLocked && updated.modules[moduleKey] !== false) {
        onClose();
      } else {
        setFeedback(
          bi(
            'This module is not yet unlocked in the Master Control sheet. Press Refresh once the admin activates it.',
            'अभी यह मॉड्यूल मास्टर कंट्रोल शीट में अनलॉक नहीं हुआ है। एडमिन के चालू करते ही रीफ़्रेश दबाएं।'
          )
        );
      }
    } finally {
      setChecking(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={onClose}
      className="no-print fixed inset-0 z-[130] bg-slate-950/70 backdrop-blur-[2px] flex items-center justify-center p-4 animate-fadeIn"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md bg-white rounded-3xl border border-slate-200 shadow-2xl overflow-hidden"
      >
        {/* Header */}
        <div className="bg-[#0c2340] px-5 py-4 text-white flex items-center justify-between gap-3 border-b border-amber-400/30">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-amber-400 text-[#0c2340] flex items-center justify-center text-base font-black shrink-0">
              <i className={meta.iconClass} aria-hidden="true"></i>
            </div>
            <div className="min-w-0">
              <div className="text-[11px] font-bold text-amber-300 flex items-center gap-1.5">
                <i className="fa-solid fa-lock text-[10px]" aria-hidden="true"></i>
                <span>{bi('Pro Module · Plan Upgrade Required', 'Pro Module · प्लान अपग्रेड आवश्यक')}</span>
              </div>
              <h3 className="text-base font-extrabold text-white truncate">{title}</h3>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={bi('Close', 'बंद करें')}
            className="w-9 h-9 rounded-xl bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer shrink-0 transition-colors"
          >
            <i className="fa-solid fa-xmark" aria-hidden="true"></i>
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4 text-xs text-slate-700">
          <p className="text-sm font-semibold text-slate-800 leading-relaxed">{subtitle}</p>

          <div className="rounded-2xl bg-slate-50 border border-slate-200 p-4 space-y-2.5">
            <div className="text-xs font-extrabold text-slate-900">
              {bi('Features Included in This Package:', 'इस पैकेज में मिलने वाली सुविधाएं:')}
            </div>
            <ul className="space-y-2">
              {includedItems.map((item, idx) => (
                <li key={idx} className="flex items-start gap-2 text-xs text-slate-700 leading-snug">
                  <i className="fa-solid fa-circle-check text-emerald-600 mt-0.5 shrink-0" aria-hidden="true"></i>
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-[11px] text-slate-500 font-medium">
            <span>
              {bi('School:', 'स्कूल:')} <strong className="text-slate-800">{schoolName}</strong>
            </span>
            <span className="tabular-nums">
              ID: <strong className="text-slate-800">{license.schoolId}</strong> · {bi('Plan:', 'प्लान:')}{' '}
              <strong className="text-slate-800">{license.plan}</strong>
            </span>
          </div>

          {feedback && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-semibold">
              {feedback}
            </div>
          )}

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-1">
            {waHref && (
              <a
                href={waHref}
                target="_blank"
                rel="noopener noreferrer"
                className="flex-1 min-h-[42px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center justify-center gap-2 whitespace-nowrap transition-colors"
              >
                <i className="fa-brands fa-whatsapp text-sm" aria-hidden="true"></i>
                <span>{bi('Contact Admin to Unlock', 'अनलॉक करने हेतु संपर्क करें')}</span>
              </a>
            )}
            <button
              type="button"
              onClick={handleCheckStatus}
              disabled={checking}
              className="min-h-[42px] px-4 py-2 rounded-xl bg-[#0c2340] hover:bg-[#13315c] text-amber-300 text-xs font-bold flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors disabled:opacity-60"
            >
              <i className={`fa-solid fa-rotate-right text-xs ${checking ? 'fa-spin' : ''}`} aria-hidden="true"></i>
              <span>
                {checking
                  ? bi('Checking...', 'जांच जारी...')
                  : bi('Refresh Status', 'स्टेटस रीफ़्रेश करें')}
              </span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="min-h-[42px] px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold whitespace-nowrap cursor-pointer transition-colors"
            >
              {bi('Close', 'बंद करें')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default ModuleUpgradeModal;
