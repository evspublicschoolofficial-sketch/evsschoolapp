import React, { useEffect, useState } from 'react';
import { getStaffAuthHeaders } from '../utils/feeRecoveryHelper';

interface TableHealth {
  key: string;
  label: string;
  sheetTabHint: string;
  exists: boolean;
  rowCount: number;
  error?: string;
}

interface SupabaseStatus {
  configured: boolean;
  ok: boolean;
  host: string;
  schoolId: string;
  tables: TableHealth[];
  error?: string;
}

interface TableImportResult {
  key: string;
  label: string;
  sourceCount: number;
  importedCount: number;
  skippedCount: number;
  ok: boolean;
  error?: string;
}

export const SupabasePhase1Panel: React.FC = () => {
  const [status, setStatus] = useState<SupabaseStatus | null>(null);
  const [loadingStatus, setLoadingStatus] = useState<boolean>(false);
  const [schemaSql, setSchemaSql] = useState<string>('');
  const [copiedSql, setCopiedSql] = useState<boolean>(false);
  const [importingKey, setImportingKey] = useState<string | null>(null);
  const [importResults, setImportResults] = useState<TableImportResult[] | null>(null);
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
      const res = await fetch('/api/supabase/schema-sql', {
        headers: getStaffAuthHeaders(false),
        credentials: 'include',
        cache: 'no-store',
      });
      if (res.ok) {
        const data = await res.json();
        if (data?.sql) setSchemaSql(String(data.sql));
      }
    } catch {}
  };

  useEffect(() => {
    fetchStatus();
    fetchSqlSchema();
  }, []);

  const handleCopySql = async () => {
    if (!schemaSql) return;
    try {
      await navigator.clipboard.writeText(schemaSql);
      setCopiedSql(true);
      setTimeout(() => setCopiedSql(false), 3000);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = schemaSql;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      setCopiedSql(true);
      setTimeout(() => setCopiedSql(false), 3000);
    }
  };

  const handleRunImport = async (tableKey?: string) => {
    setImportingKey(tableKey || 'ALL');
    setPanelError(null);
    if (!tableKey) setImportResults(null);
    try {
      const res = await fetch('/api/supabase/import-phase1', {
        method: 'POST',
        headers: getStaffAuthHeaders(true),
        credentials: 'include',
        body: JSON.stringify(tableKey ? { table: tableKey } : { tables: 'all' }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data) {
        setPanelError(data?.error || 'Import विफल रहा।');
        return;
      }
      if (Array.isArray(data.results)) {
        setImportResults((prev) => {
          if (!tableKey || !prev) return data.results;
          const byKey = new Map(prev.map((r) => [r.key, r]));
          for (const r of data.results) byKey.set(r.key, r);
          return Array.from(byKey.values());
        });
      }
      await fetchStatus();
    } catch (e: any) {
      setPanelError(e?.message || 'Import के दौरान नेटवर्क त्रुटि');
    } finally {
      setImportingKey(null);
    }
  };

  const allTablesExist = Boolean(status?.configured && status.tables.length > 0 && status.tables.every((t) => t.exists));

  return (
    <div className="space-y-4 text-xs sm:text-sm">
      {/* Status Banner */}
      <div
        className={`rounded-2xl border p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
          status?.ok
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
                status?.ok
                  ? 'fa-circle-check text-emerald-600'
                  : status?.configured
                  ? 'fa-triangle-exclamation text-amber-600'
                  : 'fa-database text-slate-600'
              }`}
            ></i>
            <span>
              {status?.ok
                ? 'Supabase Phase 1 कनेक्टेड और तैयार है ✓'
                : status?.configured
                ? 'Supabase जुड़ा है — टेबल्स की जाँच करें'
                : 'Supabase Credentials जोड़ना बाकी है'}
            </span>
          </div>
          <p className="text-xs text-slate-600">
            {status?.host
              ? `प्रोजेक्ट: ${status.host} · School ID: ${status.schoolId}`
              : 'आपकी Google Sheet पूरी तरह सुरक्षित और लाइव है — Phase 1 केवल पढ़कर कॉपी करता है।'}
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

      {/* Step 1: Copy SQL Schema */}
      <div className="rounded-2xl border border-blue-200 bg-blue-50/60 p-3.5 sm:p-4 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="font-black text-blue-950 text-xs sm:text-sm">
              चरण 1: Supabase में 5 मुख्य टेबल्स बनाएँ (SQL Editor)
            </h4>
            <p className="text-[11px] text-slate-700 mt-0.5">
              Supabase Dashboard → <strong>SQL Editor</strong> → New Query → नीचे का कोड पेस्ट करके <strong>Run</strong> दबाएँ। (RLS अपने-आप ON रहेगा)
            </p>
          </div>
          <button
            type="button"
            onClick={handleCopySql}
            disabled={!schemaSql}
            className={`px-3.5 py-2 rounded-xl text-xs font-black inline-flex items-center gap-1.5 cursor-pointer transition-colors disabled:opacity-50 ${
              copiedSql ? 'bg-emerald-600 text-white' : 'bg-blue-900 hover:bg-blue-800 text-white'
            }`}
          >
            <i className={`fa-solid ${copiedSql ? 'fa-check' : 'fa-copy'}`}></i>
            <span>{copiedSql ? 'SQL कॉपी हो गया ✓' : 'SQL स्क्रिप्ट कॉपी करें'}</span>
          </button>
        </div>
        {schemaSql && (
          <pre className="bg-slate-900 text-emerald-300 rounded-xl p-3 text-[10px] font-mono max-h-36 overflow-y-auto whitespace-pre-wrap border border-slate-800">
            {schemaSql}
          </pre>
        )}
      </div>

      {/* Step 2: Env Vars Guidance */}
      {!status?.configured && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-3.5 sm:p-4 space-y-2">
          <h4 className="font-black text-amber-950 text-xs sm:text-sm">
            चरण 2: Environment Variables जोड़ें (चैट में कभी न भेजें)
          </h4>
          <p className="text-[11px] text-amber-900 leading-relaxed">
            Supabase Dashboard → <strong>Project Settings → API</strong> से ये दो मान लेकर <strong>Vercel / AI Studio Secrets</strong> में जोड़ें:
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] font-mono">
            <div className="bg-white border border-amber-200 rounded-xl px-3 py-2 text-slate-900 font-bold">
              SUPABASE_URL
            </div>
            <div className="bg-white border border-amber-200 rounded-xl px-3 py-2 text-slate-900 font-bold">
              SUPABASE_SERVICE_ROLE_KEY
            </div>
          </div>
          <p className="text-[11px] text-slate-600">
            ये मान केवल सर्वर पर सुरक्षित रहते हैं — ब्राउज़र या पेरेंट्स/टीचर को कभी नहीं दिखते।
          </p>
        </div>
      )}

      {/* Step 3: Live 5 Tables Status + 1-Click Safe Import */}
      <div className="rounded-2xl border border-slate-200 bg-white p-3.5 sm:p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="font-black text-slate-900 text-xs sm:text-sm">
              चरण 3: Google Sheet → Supabase डेटा Import (सुरक्षित कॉपी)
            </h4>
            <p className="text-[11px] text-slate-600">
              Google Sheet से कुछ भी डिलीट नहीं होता। दोबारा चलाने पर डुप्लिकेट भी नहीं बनते।
            </p>
          </div>
          <button
            type="button"
            onClick={() => handleRunImport()}
            disabled={!allTablesExist || Boolean(importingKey)}
            className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-black inline-flex items-center gap-1.5 cursor-pointer shadow-xs"
          >
            <i className={`fa-solid ${importingKey === 'ALL' ? 'fa-spinner fa-spin' : 'fa-cloud-arrow-up'}`}></i>
            <span>{importingKey === 'ALL' ? 'Import हो रहा...' : 'सभी 5 टेबल्स Import करें'}</span>
          </button>
        </div>

        <div className="space-y-2">
          {(status?.tables || []).map((t) => {
            const lastRes = importResults?.find((r) => r.key === t.key);
            const busyThis = importingKey === t.key || importingKey === 'ALL';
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
                        ? `✓ Sheet से ${lastRes.importedCount}/${lastRes.sourceCount} रिकॉर्ड कॉपी हुए${lastRes.skippedCount ? ` (${lastRes.skippedCount} खाली छोड़ें)` : ''}`
                        : `⚠️ एरर: ${lastRes.error || 'Import विफल'}`}
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => handleRunImport(t.key)}
                  disabled={!t.exists || Boolean(importingKey)}
                  className="px-3 py-1.5 rounded-lg bg-white hover:bg-blue-50 border border-blue-200 text-blue-900 text-[11px] font-bold disabled:opacity-40 cursor-pointer inline-flex items-center gap-1"
                >
                  <i className={`fa-solid ${busyThis ? 'fa-spinner fa-spin' : 'fa-download'}`}></i>
                  <span>Import</span>
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
