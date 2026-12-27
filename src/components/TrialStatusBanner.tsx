import React, { useState } from 'react';
import type { SchoolLicenseState } from '../config/licenseConfig';
import { getStaffAuthHeaders } from '../utils/feeRecoveryHelper';

interface TrialStatusBannerProps {
  license: SchoolLicenseState;
  onOpenSaasHub: (tab: 'signup' | 'referral' | 'super_admin') => void;
}

export const PUBLIC_PRODUCTION_ORIGIN = 'https://evsschoolapp.vercel.app';

export function getPublicShareOrigin(): string {
  try {
    const host = String(window.location.hostname || '').toLowerCase();
    if (!host || host === 'localhost' || host === '127.0.0.1' || host.endsWith('.run.app')) {
      return PUBLIC_PRODUCTION_ORIGIN;
    }
    return window.location.origin;
  } catch {
    return PUBLIC_PRODUCTION_ORIGIN;
  }
}

export async function downloadSchoolBackupZip(superAdminToken?: string): Promise<{ ok: boolean; error?: string }> {
  try {
    const headers: Record<string, string> = {
      ...getStaffAuthHeaders(),
    };
    if (superAdminToken) {
      headers.Authorization = `Bearer ${superAdminToken}`;
    }
    const res = await fetch('/api/export/school-backup.zip', {
      method: 'GET',
      headers,
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      return { ok: false, error: data?.error || `डाउनलोड विफल (HTTP ${res.status})` };
    }
    const blob = await res.blob();
    const disposition = res.headers.get('Content-Disposition') || '';
    const match = disposition.match(/filename="([^"]+)"/i);
    const fileName = match?.[1] || `school_backup_${new Date().toISOString().slice(0, 10)}.zip`;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    return { ok: true };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'नेटवर्क त्रुटि' };
  }
}

export const TrialStatusBanner: React.FC<TrialStatusBannerProps> = ({ license, onOpenSaasHub }) => {
  const [downloading, setDownloading] = useState(false);
  const [msg, setMsg] = useState('');

  const isReadOnly = Boolean(license.isReadOnly);
  const days = license.daysRemaining;
  const showWarning = !isReadOnly && days !== null && days >= 0 && days <= 7;

  if (!isReadOnly && !showWarning) {
    return null;
  }

  const handleDownload = async () => {
    setDownloading(true);
    setMsg('');
    const result = await downloadSchoolBackupZip();
    setDownloading(false);
    if (!result.ok) {
      setMsg(result.error || 'बैकअप डाउनलोड नहीं हो पाया');
    } else {
      setMsg('6 CSV फ़ाइलों वाला ZIP बैकअप डाउनलोड हो गया!');
    }
  };

  return (
    <div
      className={`rounded-2xl border-2 px-4 py-3 shadow-md flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
        isReadOnly
          ? 'bg-rose-50 border-rose-300 text-rose-950'
          : 'bg-amber-50 border-amber-300 text-amber-950'
      }`}
    >
      <div className="flex items-start gap-3">
        <div
          className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 text-white font-bold ${
            isReadOnly ? 'bg-rose-600' : 'bg-amber-500'
          }`}
        >
          <i className={`fa-solid ${isReadOnly ? 'fa-lock' : 'fa-clock'}`}></i>
        </div>
        <div className="text-xs sm:text-sm">
          <div className="font-extrabold">
            {isReadOnly
              ? 'Read-Only मोड सक्रिय — आपका फ्री ट्रायल समाप्त हो चुका है'
              : `फ्री ट्रायल समाप्त होने में ${days === 0 ? 'आज अंतिम दिन' : `${days} दिन`} शेष`}
          </div>
          <p className="text-xs opacity-90 mt-0.5">
            {isReadOnly
              ? 'आपका सारा डेटा सुरक्षित है। आप कभी भी सभी रिकॉर्ड देख व Excel/ZIP बैकअप डाउनलोड कर सकते हैं। नया बदलाव करने के लिए सुपर-एडमिन से प्लान बढ़वाएँ।'
              : 'डेटा सुरक्षित रखने के लिए नीचे से कभी भी CSV/ZIP बैकअप डाउनलोड करें या सुपर-एडमिन से ट्रायल बढ़वाएँ।'}
          </p>
          {msg && <div className="text-xs font-bold mt-1 text-emerald-700">{msg}</div>}
        </div>
      </div>

      <div className="flex items-center gap-2 flex-wrap shrink-0">
        <button
          type="button"
          onClick={handleDownload}
          disabled={downloading}
          className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
        >
          <i className={`fa-solid ${downloading ? 'fa-spinner fa-spin' : 'fa-file-zipper'}`}></i>
          <span>{downloading ? 'बन रहा है...' : 'बैकअप ZIP'}</span>
        </button>
        <button
          type="button"
          onClick={() => onOpenSaasHub('referral')}
          className="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-amber-300 text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
        >
          <i className="fa-solid fa-crown"></i>
          <span>रेफरल / प्लान</span>
        </button>
      </div>
    </div>
  );
};
