import React, { useEffect, useState } from 'react';
import { getStaffAuthHeaders } from '../utils/feeRecoveryHelper';

interface TableHealth {
  key: string;
  label: string;
  sheetTabHint: string;
  phase?: 1 | 2;
  exists: boolean;
  rowCount: number;
  error?: string;
}

interface Phase3ModuleHealth {
  key: string;
  label: string;
  group: 'finance' | 'academics' | 'operations';
  rowCount: number;
}

interface Phase3Status {
  tableExists: boolean;
  totalRows: number;
  modules: Phase3ModuleHealth[];
  error?: string;
}

interface DualWriteStats {
  lastSyncAt: string;
  lastAction: string;
  lastTable: string;
  lastStatus: '' | 'ok' | 'error' | 'skipped';
  successCount: number;
  errorCount: number;
  lastError: string;
}

interface SupabaseStatus {
  configured: boolean;
  ok: boolean;
  host: string;
  schoolId: string;
  dataSourceMode?: 'supabase' | 'sheet';
  supabasePrimaryEnabled?: boolean;
  phaseATables?: string[];
  dualWriteEnabled?: boolean;
  dualWriteStats?: DualWriteStats;
  tables: TableHealth[];
  phase3?: Phase3Status;
  error?: string;
}

interface ImportResultItem {
  key: string;
  label: string;
  sourceCount: number;
  importedCount: number;
  skippedCount?: number;
  ok: boolean;
  error?: string;
}

const PHASE3_GROUP_META: Record<'finance' | 'academics' | 'operations', { title: string; icon: string }> = {
  finance: { title: 'फ़ाइनेंस व पेमेंट (6 मॉड्यूल)', icon: 'fa-indian-rupee-sign text-emerald-700' },
  academics: { title: 'परीक्षा व पढ़ाई (11 मॉड्यूल)', icon: 'fa-graduation-cap text-blue-700' },
  operations: { title: 'स्कूल ऑपरेशन (6 मॉड्यूल)', icon: 'fa-school text-indigo-700' },
};

export const SupabasePhase1Panel: React.FC = () => {
  const [status, setStatus] = useState<SupabaseStatus | null>(null);
  const [loadingStatus, setLoadingStatus] = useState<boolean>(false);
  const [togglingDualWrite, setTogglingDualWrite] = useState<boolean>(false);
  const [togglingPrimaryMode, setTogglingPrimaryMode] = useState<boolean>(false);
  const [sqlScope, setSqlScope] = useState<'phase3' | 'phase2' | 'full'>('phase3');
  const [sqlMap, setSqlMap] = useState<{ phase2: string; phase3: string; full: string }>({
    phase2: '',
    phase3: '',
    full: '',
  });
  const [copiedSql, setCopiedSql] = useState<boolean>(false);
  const [importingKey, setImportingKey] = useState<string | null>(null);
  const [importResults, setImportResults] = useState<Record<string, ImportResultItem>>({});
  const [p3Results, setP3Results] = useState<Record<string, ImportResultItem>>({});
  const [panelError, setPanelError] = useState<string | null>(null);

  const fetchStatus = async () => {
    setLoadingStatus(true);
    setPanelError(null);
    try {
      const res = await fetch('/api/supabase/status', {
        headers: getStaffAuthHeaders(false),
        credentials: 'include',
        cache: 'no-store',
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setPanelError(data?.error || 'Supabase स्थिति लोड नहीं हो सकी (Admin लॉगिन जाँचें)।');
        return;
      }
      setStatus(data);
    } catch (e: any) {
      setPanelError(e?.message || 'नेटवर्क त्रुटि');
    } finally {
      setLoadingStatus(false);
    }
  };

  const fetchSqlSchema = async () => {
    try {
      const res = await fetch('/api/supabase/schema-sql?scope=phase3', {
        headers: getStaffAuthHeaders(false),
        credentials: 'include',
        cache: 'no-store',
      });
      if (res.ok) {
        const data = await res.json();
        setSqlMap({
          phase2: String(data?.phase2Sql || ''),
          phase3: String(data?.phase3Sql || data?.sql || ''),
          full: String(data?.fullSql || ''),
        });
      }
    } catch {}
  };

  useEffect(() => {
    fetchStatus();
    fetchSqlSchema();
  }, []);

  const activeSql = sqlMap[sqlScope] || '';

  const handleCopySql = async () => {
    if (!activeSql) return;
    try {
      await navigator.clipboard.writeText(activeSql);
      setCopiedSql(true);
      setTimeout(() => setCopiedSql(false), 3000);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = activeSql;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      setCopiedSql(true);
      setTimeout(() => setCopiedSql(false), 3000);
    }
  };

  const handleToggleDualWrite = async () => {
    if (!status?.configured || togglingDualWrite) return;
    const nextEnabled = !status.dualWriteEnabled;
    setTogglingDualWrite(true);
    setPanelError(null);
    try {
      const res = await fetch('/api/supabase/dual-write', {
        method: 'POST',
        headers: getStaffAuthHeaders(true),
        credentials: 'include',
        body: JSON.stringify({ enabled: nextEnabled }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        setPanelError(data?.error || 'Auto-sync स्थिति बदलने में त्रुटि आई।');
        return;
      }
      setStatus((prev) =>
        prev
          ? {
              ...prev,
              dualWriteEnabled: Boolean(data.dualWriteEnabled),
              dualWriteStats: data.dualWriteStats || prev.dualWriteStats,
            }
          : prev
      );
    } catch (e: any) {
      setPanelError(e?.message || 'नेटवर्क त्रुटि');
    } finally {
      setTogglingDualWrite(false);
    }
  };

  const handleTogglePrimaryMode = async () => {
    if (!status?.configured || togglingPrimaryMode) return;
    const nextMode: 'supabase' | 'sheet' = status.supabasePrimaryEnabled ? 'sheet' : 'supabase';
    setTogglingPrimaryMode(true);
    setPanelError(null);
    try {
      const res = await fetch('/api/supabase/data-source', {
        method: 'POST',
        headers: getStaffAuthHeaders(true),
        credentials: 'include',
        body: JSON.stringify({ mode: nextMode }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        setPanelError(data?.error || 'प्राइमरी डेटाबेस मोड बदलने में त्रुटि आई।');
        return;
      }
      setStatus((prev) =>
        prev
          ? {
              ...prev,
              dataSourceMode: data.dataSourceMode,
              supabasePrimaryEnabled: Boolean(data.supabasePrimaryEnabled),
              phaseATables: data.phaseATables || prev.phaseATables,
            }
          : prev
      );
    } catch (e: any) {
      setPanelError(e?.message || 'नेटवर्क त्रुटि');
    } finally {
      setTogglingPrimaryMode(false);
    }
  };

  const handleRunImport = async (opts: { tableKey?: string; phase?: '1' | '2' | 'all' }) => {
    const busyTag = opts.tableKey || `PHASE_${opts.phase || '2'}`;
    setImportingKey(busyTag);
    setPanelError(null);
    try {
      const bodyPayload = opts.tableKey
        ? { table: opts.tableKey }
        : { phase: opts.phase || '2' };
      const res = await fetch('/api/supabase/import', {
        method: 'POST',
        headers: getStaffAuthHeaders(true),
        credentials: 'include',
        body: JSON.stringify(bodyPayload),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data) {
        setPanelError(data?.error || 'Import विफल रहा।');
        return;
      }
      if (Array.isArray(data.results)) {
        setImportResults((prev) => {
          const next = { ...prev };
          for (const r of data.results as ImportResultItem[]) {
            next[r.key] = r;
          }
          return next;
        });
      }
      await fetchStatus();
    } catch (e: any) {
      setPanelError(e?.message || 'Import के दौरान नेटवर्क त्रुटि');
    } finally {
      setImportingKey(null);
    }
  };

  const handleRunPhase3Import = async (moduleKey?: string) => {
    const busyTag = moduleKey ? `P3_${moduleKey}` : 'P3_ALL';
    setImportingKey(busyTag);
    setPanelError(null);
    try {
      const res = await fetch('/api/supabase/import-phase3', {
        method: 'POST',
        headers: getStaffAuthHeaders(true),
        credentials: 'include',
        body: JSON.stringify(moduleKey ? { module: moduleKey } : { all: true }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data) {
        setPanelError(data?.error || 'Phase 3 Import विफल रहा।');
        return;
      }
      if (Array.isArray(data.results)) {
        setP3Results((prev) => {
          const next = { ...prev };
          for (const r of data.results as ImportResultItem[]) {
            next[r.key] = r;
          }
          return next;
        });
      }
      await fetchStatus();
    } catch (e: any) {
      setPanelError(e?.message || 'Phase 3 Import नेटवर्क त्रुटि');
    } finally {
      setImportingKey(null);
    }
  };

  const allTables = status?.tables || [];
  const phase1Tables = allTables.filter((t) => (t.phase || 1) === 1);
  const phase2Tables = allTables.filter((t) => t.phase === 2);
  const allPhase1Ready = phase1Tables.length > 0 && phase1Tables.every((t) => t.exists);
  const allPhase2Ready = phase2Tables.length > 0 && phase2Tables.every((t) => t.exists);
  const existingCount = allTables.filter((t) => t.exists).length;

  const p3 = status?.phase3;
  const p3Ready = Boolean(p3?.tableExists);
  const p3Modules = p3?.modules || [];
  const allReady = Boolean(status?.ok && p3Ready);

  const dwStats = status?.dualWriteStats;
  const lastSyncFormatted = dwStats?.lastSyncAt
    ? new Date(dwStats.lastSyncAt).toLocaleString('en-IN', {
        hour: '2-digit',
        minute: '2-digit',
        day: '2-digit',
        month: 'short',
      })
    : '';

  const renderTableRow = (t: TableHealth, phaseTag: '1' | '2') => {
    const lastRes = importResults[t.key];
    const busyThis =
      importingKey === t.key ||
      importingKey === `PHASE_${phaseTag}` ||
      importingKey === 'PHASE_all';
    return (
      <div
        key={t.key}
        className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl border border-slate-200 bg-slate-50/70"
      >
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-bold text-slate-900 text-xs">{t.label}</span>
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-black tabular-nums ${
                t.exists
                  ? 'bg-emerald-100 text-emerald-900 border border-emerald-300'
                  : 'bg-slate-200 text-slate-700'
              }`}
            >
              {t.exists ? `${t.rowCount} rows` : 'टेबल नहीं बनी'}
            </span>
          </div>
          {t.error && (
            <div className="text-[10px] text-rose-700 font-semibold mt-0.5">{t.error}</div>
          )}
          {lastRes && (
            <div
              className={`text-[10px] font-bold mt-0.5 ${
                lastRes.ok ? 'text-emerald-700' : 'text-rose-700'
              }`}
            >
              {lastRes.ok
                ? `✓ Sheet से ${lastRes.importedCount}/${lastRes.sourceCount} रिकॉर्ड कॉपी हुए${
                    lastRes.skippedCount ? ` (${lastRes.skippedCount} खाली छोड़ें)` : ''
                  }`
                : `⚠️ एरर: ${lastRes.error || 'Import विफल'}`}
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={() => handleRunImport({ tableKey: t.key })}
          disabled={!t.exists || Boolean(importingKey)}
          className="px-3 py-1.5 rounded-lg bg-white hover:bg-blue-50 border border-blue-200 text-blue-900 text-[11px] font-bold disabled:opacity-40 cursor-pointer inline-flex items-center gap-1"
        >
          <i className={`fa-solid ${busyThis ? 'fa-spinner fa-spin' : 'fa-download'}`}></i>
          <span>{phaseTag === '1' ? 'Sync' : 'Import'}</span>
        </button>
      </div>
    );
  };

  return (
    <div className="space-y-4 text-xs sm:text-sm">
      {/* Status Banner */}
      <div
        className={`rounded-2xl border p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
          allReady
            ? 'bg-emerald-50 border-emerald-300 text-emerald-950'
            : status?.configured
            ? 'bg-amber-50 border-amber-300 text-amber-950'
            : 'bg-slate-50 border-slate-300 text-slate-800'
        }`}
      >
        <div className="space-y-0.5 min-w-0">
          <div className="font-black text-sm flex items-center gap-2">
            <i
              className={`fa-solid ${
                allReady
                  ? 'fa-circle-check text-emerald-600'
                  : status?.configured
                  ? 'fa-triangle-exclamation text-amber-600'
                  : 'fa-database text-slate-600'
              }`}
            ></i>
            <span>
              {allReady
                ? `100% तैयार — ${existingCount}/${allTables.length} कोर टेबल्स + 23 एडवांस्ड मॉड्यूल्स ✓`
                : status?.configured
                ? `कोर: ${existingCount}/${allTables.length} टेबल्स · Phase 3: ${p3Ready ? 'तैयार ✓' : 'SQL चलाएँ'}`
                : 'Supabase Credentials जोड़ना बाकी है'}
            </span>
          </div>
          <p className="text-xs text-slate-600">
            {status?.host
              ? `प्रोजेक्ट: ${status.host} · School ID: ${status.schoolId}${
                  p3Ready ? ` · Phase 3 रिकॉर्ड: ${p3?.totalRows || 0}` : ''
                }`
              : 'आपकी Google Sheet पूरी तरह सुरक्षित और लाइव है।'}
          </p>
        </div>

        <button
          type="button"
          onClick={fetchStatus}
          disabled={loadingStatus}
          className="px-3.5 py-2 rounded-xl bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shrink-0 disabled:opacity-50"
        >
          <i className={`fa-solid fa-arrows-rotate ${loadingStatus ? 'fa-spin' : ''}`}></i>
          <span>{loadingStatus ? 'जाँच हो रही...' : 'कनेक्शन जाँचें'}</span>
        </button>
      </div>

      {panelError && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-300 text-rose-900 text-xs font-bold flex items-start gap-2">
          <i className="fa-solid fa-triangle-exclamation text-rose-600 mt-0.5 shrink-0"></i>
          <span>{panelError}</span>
        </div>
      )}

      {/* Phase A: Primary Database Mode Switch */}
      <div
        className={`rounded-2xl border p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
          status?.supabasePrimaryEnabled
            ? 'bg-emerald-50/90 border-emerald-300 text-emerald-950'
            : 'bg-amber-50/70 border-amber-300 text-amber-950'
        }`}
      >
        <div className="space-y-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-black text-xs sm:text-sm flex items-center gap-1.5">
              <i className="fa-solid fa-database text-emerald-700"></i>
              प्राइमरी डेटाबेस मोड (Phase A + B + C · 100%)
            </span>
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-black ${
                status?.supabasePrimaryEnabled
                  ? 'bg-emerald-600 text-white'
                  : 'bg-amber-200 text-amber-950'
              }`}
            >
              {status?.supabasePrimaryEnabled ? 'Supabase Primary चालू ✓' : 'Google Sheet मोड'}
            </span>
          </div>
          <p className="text-[11px] text-slate-700 leading-relaxed">
            <strong>पूरा ऐप (Login + सभी 16 कोर टेबल्स + 23 एडवांस्ड मॉड्यूल्स)</strong> अब सीधे <strong>Supabase</strong> से चलता है। <strong>Google Sheet</strong> में आपका बैकअप अपने-आप जारी रहता है।
          </p>
        </div>

        <button
          type="button"
          onClick={handleTogglePrimaryMode}
          disabled={!status?.configured || togglingPrimaryMode}
          className={`px-3.5 py-2 rounded-xl text-xs font-black shrink-0 cursor-pointer disabled:opacity-50 inline-flex items-center gap-1.5 ${
            status?.supabasePrimaryEnabled
              ? 'bg-white hover:bg-amber-50 border border-amber-300 text-amber-900'
              : 'bg-emerald-600 hover:bg-emerald-700 text-white'
          }`}
        >
          <i className={`fa-solid ${togglingPrimaryMode ? 'fa-spinner fa-spin' : 'fa-right-left'}`}></i>
          <span>{status?.supabasePrimaryEnabled ? 'Sheet मोड पर जाएँ' : 'Supabase Primary चालू करें'}</span>
        </button>
      </div>

      {/* Dual-Write Live Auto-Sync Card */}
      <div
        className={`rounded-2xl border p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
          status?.dualWriteEnabled
            ? 'bg-indigo-50/80 border-indigo-300 text-indigo-950'
            : 'bg-slate-50 border-slate-200 text-slate-800'
        }`}
      >
        <div className="space-y-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-black text-xs sm:text-sm flex items-center gap-1.5">
              <i className="fa-solid fa-repeat text-indigo-600"></i>
              ऑटो-सिंक (Dual-Write: Google Sheet + Supabase)
            </span>
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-black ${
                status?.dualWriteEnabled
                  ? 'bg-emerald-100 text-emerald-900 border border-emerald-300'
                  : 'bg-slate-200 text-slate-700'
              }`}
            >
              {status?.dualWriteEnabled ? 'चालू है' : 'बंद है'}
            </span>
          </div>
          <p className="text-[11px] text-slate-700 leading-relaxed">
            अब एडमिशन, फ़ीस, हाज़िरी, परीक्षा अंक, रिपोर्ट कार्ड, छुट्टियाँ, सिलेबस व बाक़ी सभी बदलाव अपने-आप <strong>दोनों जगह</strong> सेव होते हैं।
          </p>
          {dwStats && (dwStats.successCount > 0 || dwStats.errorCount > 0) && (
            <p className="text-[10px] font-bold text-slate-600">
              सफल सिंक: {dwStats.successCount} · त्रुटि: {dwStats.errorCount}
              {lastSyncFormatted ? ` · आख़िरी: ${lastSyncFormatted} (${dwStats.lastTable})` : ''}
              {dwStats.lastError ? ` · ⚠️ ${dwStats.lastError}` : ''}
            </p>
          )}
        </div>

        <button
          type="button"
          onClick={handleToggleDualWrite}
          disabled={!status?.configured || togglingDualWrite}
          className={`px-3.5 py-2 rounded-xl text-xs font-black shrink-0 cursor-pointer disabled:opacity-50 inline-flex items-center gap-1.5 ${
            status?.dualWriteEnabled
              ? 'bg-white hover:bg-rose-50 border border-rose-300 text-rose-800'
              : 'bg-indigo-700 hover:bg-indigo-800 text-white'
          }`}
        >
          <i className={`fa-solid ${togglingDualWrite ? 'fa-spinner fa-spin' : status?.dualWriteEnabled ? 'fa-pause' : 'fa-play'}`}></i>
          <span>{status?.dualWriteEnabled ? 'रोकें (Pause)' : 'चालू करें'}</span>
        </button>
      </div>

      {/* Step 1: SQL Schema (Phase 3 / Phase 2 / Full) */}
      <div className="rounded-2xl border border-blue-200 bg-blue-50/60 p-3.5 sm:p-4 space-y-2.5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="space-y-1">
            <h4 className="font-black text-blue-950 text-xs sm:text-sm">
              चरण 1: Supabase SQL Editor में स्क्रिप्ट चलाएँ
            </h4>
            <p className="text-[11px] text-slate-700">
              Phase 3 में केवल <strong>1 नई सुरक्षित टेबल</strong> बनती है जो बाकी सभी <strong>23 मॉड्यूल्स</strong> का डेटा सहेजती है—पुरानी 16 टेबल्स बिल्कुल टच नहीं होतीं।
            </p>
            <div className="flex items-center gap-1.5 pt-0.5 flex-wrap">
              <button
                type="button"
                onClick={() => setSqlScope('phase3')}
                className={`px-2.5 py-1 rounded-lg text-[10px] font-black cursor-pointer border ${
                  sqlScope === 'phase3'
                    ? 'bg-blue-900 text-white border-blue-900'
                    : 'bg-white text-slate-700 border-slate-300'
                }`}
              >
                Phase 3 (1 टेबल = 23 मॉड्यूल)
              </button>
              <button
                type="button"
                onClick={() => setSqlScope('phase2')}
                className={`px-2.5 py-1 rounded-lg text-[10px] font-black cursor-pointer border ${
                  sqlScope === 'phase2'
                    ? 'bg-blue-900 text-white border-blue-900'
                    : 'bg-white text-slate-700 border-slate-300'
                }`}
              >
                Phase 2 (11 टेबल्स)
              </button>
              <button
                type="button"
                onClick={() => setSqlScope('full')}
                className={`px-2.5 py-1 rounded-lg text-[10px] font-black cursor-pointer border ${
                  sqlScope === 'full'
                    ? 'bg-blue-900 text-white border-blue-900'
                    : 'bg-white text-slate-700 border-slate-300'
                }`}
              >
                All (नए स्कूल के लिए)
              </button>
            </div>
          </div>
          <button
            type="button"
            onClick={handleCopySql}
            disabled={!activeSql}
            className={`px-3.5 py-2 rounded-xl text-xs font-black inline-flex items-center gap-1.5 cursor-pointer transition-colors disabled:opacity-50 ${
              copiedSql ? 'bg-emerald-600 text-white' : 'bg-blue-900 hover:bg-blue-800 text-white'
            }`}
          >
            <i className={`fa-solid ${copiedSql ? 'fa-check' : 'fa-copy'}`}></i>
            <span>{copiedSql ? 'SQL कॉपी हो गया ✓' : 'SQL कॉपी करें'}</span>
          </button>
        </div>
        {activeSql && (
          <pre className="bg-slate-900 text-emerald-300 rounded-xl p-3 text-[10px] font-mono max-h-32 overflow-y-auto whitespace-pre-wrap border border-slate-800">
            {activeSql}
          </pre>
        )}
      </div>

      {/* Phase 3: All 23 Remaining Modules */}
      <div className="rounded-2xl border border-indigo-200 bg-white p-3.5 sm:p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="font-black text-indigo-950 text-xs sm:text-sm">
              Phase 3: बाक़ी सभी 23 एडवांस्ड मॉड्यूल्स (1-क्लिक Import)
            </h4>
            <p className="text-[11px] text-slate-600">
              {p3Ready
                ? 'Exam Marks, Report Cards, Salary, UPI, Fee Promises, Gate Passes, Holidays व बाक़ी सब सुरक्षित कॉपी करें।'
                : p3?.error || 'पहले ऊपर से Phase 3 SQL कॉपी करके Supabase SQL Editor में Run दबाएँ।'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => handleRunPhase3Import()}
            disabled={!p3Ready || Boolean(importingKey)}
            className="px-4 py-2 rounded-xl bg-indigo-700 hover:bg-indigo-800 disabled:opacity-50 text-white text-xs font-black inline-flex items-center gap-1.5 cursor-pointer shadow-xs"
          >
            <i className={`fa-solid ${importingKey === 'P3_ALL' ? 'fa-spinner fa-spin' : 'fa-cloud-arrow-up'}`}></i>
            <span>{importingKey === 'P3_ALL' ? 'Import हो रहा...' : 'सभी 23 मॉड्यूल्स Import करें'}</span>
          </button>
        </div>

        {(['finance', 'academics', 'operations'] as const).map((groupKey) => {
          const items = p3Modules.filter((m) => m.group === groupKey);
          if (items.length === 0) return null;
          const gMeta = PHASE3_GROUP_META[groupKey];
          return (
            <div key={groupKey} className="space-y-1.5">
              <div className="text-[11px] font-black text-slate-700 flex items-center gap-1.5 pt-1">
                <i className={`fa-solid ${gMeta.icon}`}></i>
                <span>{gMeta.title}</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {items.map((m) => {
                  const lastRes = p3Results[m.key];
                  const busyThis = importingKey === `P3_${m.key}` || importingKey === 'P3_ALL';
                  return (
                    <div
                      key={m.key}
                      className="flex items-center justify-between gap-2 p-2.5 rounded-xl border border-slate-200 bg-slate-50/70"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-bold text-slate-900 text-[11px] truncate">{m.label}</span>
                          <span
                            className={`px-1.5 py-0.5 rounded-full text-[9px] font-black tabular-nums ${
                              m.rowCount > 0
                                ? 'bg-emerald-100 text-emerald-900 border border-emerald-300'
                                : 'bg-slate-200 text-slate-700'
                            }`}
                          >
                            {m.rowCount}
                          </span>
                        </div>
                        {lastRes && (
                          <div
                            className={`text-[10px] font-bold mt-0.5 ${
                              lastRes.ok ? 'text-emerald-700' : 'text-rose-700'
                            }`}
                          >
                            {lastRes.ok
                              ? lastRes.sourceCount === 0
                                ? 'कोई रिकॉर्ड नहीं (खाली)'
                                : `✓ ${lastRes.importedCount}/${lastRes.sourceCount} कॉपी हुए`
                              : `⚠️ ${lastRes.error || 'विफल'}`}
                          </div>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRunPhase3Import(m.key)}
                        disabled={!p3Ready || Boolean(importingKey)}
                        className="px-2.5 py-1 rounded-lg bg-white hover:bg-indigo-50 border border-indigo-200 text-indigo-900 text-[10px] font-bold disabled:opacity-40 cursor-pointer shrink-0 inline-flex items-center gap-1"
                      >
                        <i className={`fa-solid ${busyThis ? 'fa-spinner fa-spin' : 'fa-download'}`}></i>
                        <span>Sync</span>
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      {/* Phase 2 (11 Core Remaining Sheets) */}
      <div className="rounded-2xl border border-emerald-200 bg-white p-3.5 sm:p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="font-black text-slate-900 text-xs sm:text-sm">
              Phase 2: 11 अतिरिक्त शीट टेबल्स
            </h4>
            <p className="text-[11px] text-slate-600">
              Fee Master, Exam Datesheet, Social Links आदि कभी भी री-सिंक करें।
            </p>
          </div>
          <button
            type="button"
            onClick={() => handleRunImport({ phase: '2' })}
            disabled={!allPhase2Ready || Boolean(importingKey)}
            className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-black inline-flex items-center gap-1.5 cursor-pointer"
          >
            <i className={`fa-solid ${importingKey === 'PHASE_2' ? 'fa-spinner fa-spin' : 'fa-arrows-rotate'}`}></i>
            <span>{importingKey === 'PHASE_2' ? 'Sync हो रहा...' : 'सभी 11 री-सिंक करें'}</span>
          </button>
        </div>

        <div className="space-y-2">
          {phase2Tables.map((t) => renderTableRow(t, '2'))}
        </div>
      </div>

      {/* Phase 1 (5 Core Sheets) */}
      <div className="rounded-2xl border border-slate-200 bg-white p-3.5 sm:p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="font-black text-slate-900 text-xs sm:text-sm">
              Phase 1: मुख्य 5 शीट्स (पहले से सेटअप ✓)
            </h4>
            <p className="text-[11px] text-slate-600">
              ज़रूरत पड़ने पर इन्हें कभी भी सुरक्षित री-सिंक कर सकते हैं।
            </p>
          </div>
          <button
            type="button"
            onClick={() => handleRunImport({ phase: '1' })}
            disabled={!allPhase1Ready || Boolean(importingKey)}
            className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-900 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <i className={`fa-solid ${importingKey === 'PHASE_1' ? 'fa-spinner fa-spin' : 'fa-arrows-rotate'}`}></i>
            <span>{importingKey === 'PHASE_1' ? 'Sync हो रहा...' : 'सभी 5 री-सिंक करें'}</span>
          </button>
        </div>

        <div className="space-y-2">
          {phase1Tables.map((t) => renderTableRow(t, '1'))}
        </div>
      </div>
    </div>
  );
};
