import React, { useState } from 'react';
import { type SchoolLicenseState } from '../config/licenseConfig';
import { type SchoolProfileConfig } from '../config/schoolConfig';
import { useLanguage } from '../contexts/LanguageContext';

interface LicenseLockScreenProps {
  license: SchoolLicenseState;
  schoolConfig: SchoolProfileConfig;
  onRefresh: (forceRefresh?: boolean) => Promise<SchoolLicenseState>;
}

function buildWhatsappUrl(rawPhone: string, message: string): string {
  const digits = String(rawPhone || '').replace(/\D/g, '');
  if (!digits) return '';
  const clean = digits.length === 10 ? `91${digits}` : digits;
  return `https://wa.me/${clean}?text=${encodeURIComponent(message)}`;
}

export const LicenseLockScreen: React.FC<LicenseLockScreenProps> = ({
  license,
  schoolConfig,
  onRefresh,
}) => {
  const { bi } = useLanguage();
  const [refreshing, setRefreshing] = useState(false);

  const displaySchool = license.schoolName || schoolConfig.schoolDisplayName || schoolConfig.schoolName;
  const isExpired = license.lockReason === 'expired';
  const isSuspended = license.lockReason === 'suspended';

  const heading = isExpired
    ? bi('Trial / Subscription Period Expired', 'ट्रायल / सब्सक्रिप्शन अवधि समाप्त')
    : isSuspended
    ? bi('School Access Temporarily Paused', 'स्कूल एक्सेस अस्थायी रूप से रोका गया')
    : bi('School Portal Inactive', 'स्कूल पोर्टल निष्क्रिय (Inactive)');

  const defaultBody = isExpired
    ? bi(
        'The free trial or annual license for this school has ended. Please contact your app administrator to reactivate the portal immediately.',
        'इस विद्यालय का निःशुल्क ट्रायल या वार्षिक लाइसेंस पूरा हो चुका है। पोर्टल को तुरंत पुनः सक्रिय करने के लिए अपने ऐप एडमिन से संपर्क करें।'
      )
    : isSuspended
    ? bi(
        'This school portal has been temporarily paused for administrative review. Please contact support for assistance.',
        'प्रशासनिक समीक्षा के कारण इस विद्यालय का पोर्टल अस्थायी रूप से रोका गया है। सहायता के लिए एडमिन से संपर्क करें।'
      )
    : bi(
        'This school status is currently set to Inactive in the Master Control panel. All logins will reopen automatically once activated.',
        'मास्टर कंट्रोल पैनल से इस विद्यालय का स्टेटस अभी Inactive सेट है। सक्रिय होते ही सभी लॉगिन पहले की तरह खुल जाएंगे।'
      );

  const waTarget = license.supportWhatsapp || license.supportPhone;
  const waHref = buildWhatsappUrl(
    waTarget,
    bi(
      `Hello ${license.supportName || 'Admin'}, please unlock / renew the portal for our school (${displaySchool}, School ID: ${license.schoolId}).`,
      `नमस्ते ${license.supportName || 'Admin'}, हमारे विद्यालय (${displaySchool}, School ID: ${license.schoolId}) का ऐप पोर्टल अनलॉक / रिन्यू कराना है।`
    )
  );
  const telDigits = String(license.supportPhone || '').replace(/\D/g, '');

  const handleCheckAgain = async () => {
    setRefreshing(true);
    try {
      await onRefresh(true);
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-lg bg-white rounded-3xl border border-slate-200 shadow-sm overflow-hidden">
        {/* Top Brand Bar */}
        <div className="bg-[#0c2340] px-6 py-5 text-white flex items-center justify-between gap-4 border-b border-amber-400/30">
          <div className="min-w-0">
            <div className="text-[11px] font-bold uppercase tracking-wider text-amber-300 truncate">
              {displaySchool}
            </div>
            <h1 className="text-lg sm:text-xl font-extrabold text-white mt-0.5 leading-snug">
              {heading}
            </h1>
          </div>
          <div className="w-12 h-12 rounded-2xl bg-amber-400/15 border border-amber-300/30 text-amber-300 flex items-center justify-center text-xl shrink-0">
            <i className={`fa-solid ${isExpired ? 'fa-hourglass-end' : 'fa-lock'}`} aria-hidden="true"></i>
          </div>
        </div>

        {/* Body */}
        <div className="p-6 space-y-5">
          <p className="text-sm text-slate-700 leading-relaxed font-medium">
            {license.lockMessage || defaultBody}
          </p>

          {/* Clean Unboxed Metadata Strip */}
          <div className="rounded-2xl bg-slate-50 border border-slate-200 p-4 grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
            <div>
              <div className="text-slate-500 font-medium">{bi('School ID', 'स्कूल ID')}</div>
              <div className="font-extrabold text-slate-900 tabular-nums mt-0.5">{license.schoolId}</div>
            </div>
            <div>
              <div className="text-slate-500 font-medium">{bi('Plan · Status', 'प्लान · स्टेटस')}</div>
              <div className="font-extrabold text-slate-900 mt-0.5">
                {license.plan} · {license.status}
              </div>
            </div>
            <div>
              <div className="text-slate-500 font-medium">{bi('Expiry Date', 'अंतिम तिथि')}</div>
              <div className="font-extrabold text-slate-900 tabular-nums mt-0.5">
                {license.expiryDate || '—'}
              </div>
            </div>
          </div>

          {/* Data Ownership Guarantee */}
          <div className="rounded-2xl bg-emerald-50/70 border border-emerald-200 p-4 flex items-start gap-3">
            <i className="fa-solid fa-shield-check text-emerald-700 text-base mt-0.5 shrink-0" aria-hidden="true"></i>
            <div className="text-xs text-emerald-950 leading-relaxed">
              <strong className="block font-extrabold">
                {bi('Your School Data is 100% Safe', 'आपका पूरा स्कूल डेटा 100% सुरक्षित है')}
              </strong>
              <span>
                {bi(
                  'All student records, fee receipts, homework, and attendance remain safely stored in your school’s own Google Sheet. Everything becomes available immediately upon reactivation.',
                  'छात्रों, फीस रसीदों, होमवर्क और हाजिरी का सारा रिकॉर्ड आपके विद्यालय की अपनी Google Sheet में पूरी तरह सुरक्षित है। एक्सेस चालू होते ही सब कुछ तुरंत उपलब्ध हो जाएगा।'
                )}
              </span>
            </div>
          </div>

          {/* Support & Refresh CTAs */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 pt-1">
            {waHref && (
              <a
                href={waHref}
                target="_blank"
                rel="noopener noreferrer"
                className="flex-1 min-h-[44px] px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-bold flex items-center justify-center gap-2 whitespace-nowrap transition-colors"
              >
                <i className="fa-brands fa-whatsapp text-base" aria-hidden="true"></i>
                <span>{bi('Chat with Admin on WhatsApp', 'एडमिन से WhatsApp पर बात करें')}</span>
              </a>
            )}
            {telDigits && (
              <a
                href={`tel:${telDigits}`}
                className="min-h-[44px] px-4 py-2.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-300 text-slate-800 text-xs sm:text-sm font-bold flex items-center justify-center gap-2 whitespace-nowrap transition-colors"
              >
                <i className="fa-solid fa-phone text-xs" aria-hidden="true"></i>
                <span>{bi('Call', 'कॉल करें')}</span>
              </a>
            )}
            <button
              type="button"
              onClick={handleCheckAgain}
              disabled={refreshing}
              className={`${
                waHref || telDigits ? '' : 'w-full'
              } min-h-[44px] px-4 py-2.5 rounded-xl bg-[#0c2340] hover:bg-[#13315c] text-amber-300 text-xs sm:text-sm font-bold flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer transition-colors disabled:opacity-60`}
            >
              <i className={`fa-solid fa-rotate-right text-xs ${refreshing ? 'fa-spin' : ''}`} aria-hidden="true"></i>
              <span>
                {refreshing
                  ? bi('Checking...', 'जांचा जा रहा है...')
                  : bi('Refresh Status', 'स्टेटस रीफ़्रेश करें')}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default LicenseLockScreen;
