import React, { useState, useMemo, useEffect } from 'react';
import QRCode from 'qrcode';
import { Student } from '../types';
import { useSchoolConfig } from '../hooks/useSchoolConfig';
import { StudentAvatar } from './StudentAvatar';

interface BulkCsvStudentImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  existingStudents: Student[];
  classMap: Record<string, string>;
  getClassName: (c: string | undefined | null) => string;
  onBatchImportStudents: (newStudents: Student[]) => Promise<void> | void;
}

interface ParsedCsvStudentRow {
  Student_Name: string;
  Class: string;
  Father_Name: string;
  Mother_Name: string;
  Parent_Mobile: string;
  Village: string;
  Roll_Number: string;
  Admission_Number: string;
  duplicateNote?: string;
}

const SAMPLE_CSV = `Student_Name,Class,Father_Name,Mother_Name,Parent_Mobile,Village,Roll_Number,Admission_Number
Aarav Sharma,C5,Rajesh Sharma,Sunita Sharma,9876543210,Nayabans,1,1051
Ananya Verma,C3,Suresh Verma,Pooja Verma,9876501234,Chaura Khurd,4,1052`;

function normalizeClassCode(raw: string, classMap: Record<string, string>, getClassName: (c: string) => string): string {
  const clean = String(raw || '').trim();
  if (!clean) return 'C1';
  const low = clean.toLowerCase();
  for (const k of Object.keys(classMap)) {
    if (k.toLowerCase() === low || getClassName(k).toLowerCase() === low) return k;
  }
  const numMatch = low.match(/\d+/);
  if (numMatch) {
    const n = parseInt(numMatch[0], 10);
    if (n >= 1 && n <= 8 && classMap[`C${n + 4}`]) return `C${n + 4}`;
  }
  if (/nursery/i.test(low)) return 'C2';
  if (/l\.?k\.?g/i.test(low)) return 'C3';
  if (/u\.?k\.?g/i.test(low)) return 'C4';
  if (/play/i.test(low)) return 'C1';
  return clean;
}

export const BulkCsvStudentImportModal: React.FC<BulkCsvStudentImportModalProps> = ({
  isOpen,
  onClose,
  existingStudents,
  classMap,
  getClassName,
  onBatchImportStudents,
}) => {
  const [rawText, setRawText] = useState<string>('');
  const [importing, setImporting] = useState<boolean>(false);
  const [importError, setImportError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setRawText('');
      setImportError(null);
      setImporting(false);
    }
  }, [isOpen]);

  const parsedRows = useMemo<ParsedCsvStudentRow[]>(() => {
    const lines = rawText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) return [];

    const splitLine = (line: string): string[] => {
      if (line.includes('\t')) return line.split('\t').map((c) => c.trim());
      return line.split(',').map((c) => c.replace(/^"|"$/g, '').trim());
    };

    const firstCells = splitLine(lines[0]).map((c) => c.toLowerCase());
    const hasHeader =
      firstCells.some((c) => c.includes('name') || c.includes('नाम') || c.includes('class') || c.includes('mobile'));

    const colIdx = {
      name: hasHeader ? firstCells.findIndex((c) => c.includes('student') || c === 'name' || c.includes('नाम')) : 0,
      cls: hasHeader ? firstCells.findIndex((c) => c.includes('class') || c.includes('कक्षा')) : 1,
      father: hasHeader ? firstCells.findIndex((c) => c.includes('father') || c.includes('पिता')) : 2,
      mother: hasHeader ? firstCells.findIndex((c) => c.includes('mother') || c.includes('माता')) : 3,
      mobile: hasHeader ? firstCells.findIndex((c) => c.includes('mobile') || c.includes('phone') || c.includes('मोबाइल')) : 4,
      village: hasHeader ? firstCells.findIndex((c) => c.includes('village') || c.includes('route') || c.includes('गांव')) : 5,
      roll: hasHeader ? firstCells.findIndex((c) => c.includes('roll') || c.includes('रोल')) : 6,
      adm: hasHeader ? firstCells.findIndex((c) => c.includes('adm') || c.includes('प्रवेश')) : 7,
    };
    if (colIdx.name < 0) colIdx.name = 0;

    const dataLines = hasHeader ? lines.slice(1) : lines;
    const out: ParsedCsvStudentRow[] = [];

    for (const line of dataLines) {
      const cells = splitLine(line);
      const name = String(cells[colIdx.name] || '').trim();
      if (!name) continue;
      const clsRaw = colIdx.cls >= 0 ? cells[colIdx.cls] || 'C1' : 'C1';
      const cls = normalizeClassCode(clsRaw, classMap, getClassName);
      const father = colIdx.father >= 0 ? String(cells[colIdx.father] || '').trim() : '';
      const mother = colIdx.mother >= 0 ? String(cells[colIdx.mother] || '').trim() : '';
      const mobile = colIdx.mobile >= 0 ? String(cells[colIdx.mobile] || '').replace(/\D/g, '').slice(-10) : '';
      const village = colIdx.village >= 0 ? String(cells[colIdx.village] || '').trim() : '';
      const roll = colIdx.roll >= 0 ? String(cells[colIdx.roll] || '').trim() : '';
      const adm = colIdx.adm >= 0 ? String(cells[colIdx.adm] || '').trim() : '';

      let dupNote = '';
      if (adm && existingStudents.some((s) => String(s.Admission_Number || '').trim().toLowerCase() === adm.toLowerCase())) {
        dupNote = 'प्रवेश सं. पहले से मौजूद';
      } else if (
        mobile.length >= 10 &&
        existingStudents.some(
          (s) =>
            String(s.Parent_Mobile || '').replace(/\D/g, '').slice(-10) === mobile &&
            String(s.Student_Name || '').trim().toLowerCase() === name.toLowerCase()
        )
      ) {
        dupNote = 'संभावित डुप्लीकेट छात्र';
      }

      out.push({
        Student_Name: name,
        Class: cls,
        Father_Name: father,
        Mother_Name: mother,
        Parent_Mobile: mobile,
        Village: village,
        Roll_Number: roll,
        Admission_Number: adm,
        duplicateNote: dupNote || undefined,
      });
    }
    return out;
  }, [rawText, classMap, getClassName, existingStudents]);

  if (!isOpen) return null;

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      setRawText(String(ev.target?.result || ''));
    };
    reader.readAsText(f);
  };

  const handleDownloadSample = () => {
    const blob = new Blob([SAMPLE_CSV], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'students_import_sample.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleConfirmImport = async () => {
    if (parsedRows.length === 0) {
      setImportError('कृपया पहले CSV फ़ाइल चुनें या Excel से छात्र सूची पेस्ट करें।');
      return;
    }
    setImporting(true);
    setImportError(null);
    try {
      let maxNum = 1000;
      let maxAdm = 100;
      existingStudents.forEach((s) => {
        const sidN = parseInt(String(s.Student_ID || '').replace(/\D/g, ''), 10);
        if (!isNaN(sidN) && sidN > maxNum) maxNum = sidN;
        const admN = parseInt(String(s.Admission_Number || '').replace(/\D/g, ''), 10);
        if (!isNaN(admN) && admN > maxAdm) maxAdm = admN;
      });

      const batch: Student[] = parsedRows.map((row, idx) => {
        const sid = `S-${maxNum + idx + 1}`;
        const qrUrl = `https://api.qrserver.com/v1/create-qr-code/?data=${encodeURIComponent(sid)}&size=250x250`;
        return {
          Student_ID: sid,
          Admission_Number: row.Admission_Number || String(maxAdm + idx + 1),
          Roll_Number: row.Roll_Number || String(idx + 1),
          Student_Name: row.Student_Name,
          Class: row.Class,
          Father_Name: row.Father_Name,
          Mother_Name: row.Mother_Name,
          Parent_Mobile: row.Parent_Mobile,
          'Village/rRoute': row.Village,
          Village: row.Village,
          Balance_Amount: 0,
          Session_Start_Month: 'April',
          'QR code': qrUrl,
          QR_code: qrUrl,
          QRCode: qrUrl,
        };
      });

      await onBatchImportStudents(batch);
      onClose();
    } catch (err: any) {
      setImportError(err?.message || 'इंपोर्ट करने में त्रुटि आई।');
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[115] bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white w-full max-w-3xl rounded-3xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[90vh]">
        <div className="bg-[#0c2340] px-5 py-4 text-white flex items-center justify-between border-b-2 border-amber-400 shrink-0">
          <div>
            <h3 className="font-extrabold text-sm sm:text-base flex items-center gap-2">
              <i className="fa-solid fa-file-csv text-amber-300"></i>
              <span>CSV / Excel से एकसाथ छात्र जोड़ें (Bulk Import)</span>
            </h3>
            <p className="text-[11px] text-blue-100/80">फ़ाइल अपलोड करें या Excel से कॉपी करके नीचे पेस्ट करें</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer"
          >
            ✕
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto flex-1">
          <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-2xl p-3">
            <div className="flex flex-wrap items-center gap-2">
              <label className="px-3.5 py-2 rounded-xl bg-blue-900 hover:bg-blue-950 text-amber-300 text-xs font-extrabold cursor-pointer flex items-center gap-1.5">
                <i className="fa-solid fa-upload"></i>
                <span>CSV / TXT फ़ाइल चुनें</span>
                <input type="file" accept=".csv,.txt,.tsv" onChange={handleFileUpload} className="hidden" />
              </label>
              <button
                type="button"
                onClick={handleDownloadSample}
                className="px-3 py-2 rounded-xl bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 text-xs font-bold cursor-pointer flex items-center gap-1.5"
              >
                <i className="fa-solid fa-download text-emerald-600"></i>
                <span>सैंपल CSV डाउनलोड करें</span>
              </button>
            </div>
            <span className="text-[11px] text-slate-500 font-semibold">
              कॉलम: Name, Class, Father, Mother, Mobile, Village, Roll, Admission No
            </span>
          </div>

          <textarea
            rows={5}
            value={rawText}
            onChange={(e) => setRawText(e.target.value)}
            placeholder={`Excel से पंक्तियाँ कॉपी-पेस्ट करें या CSV लिखें:\nAarav Sharma, C5, Rajesh Sharma, Sunita, 9876543210, Nayabans, 1, 1051`}
            className="w-full px-3.5 py-2.5 rounded-2xl border border-slate-300 focus:border-blue-900 font-mono text-xs outline-none"
          />

          {parsedRows.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs font-bold text-slate-700">
                <span>प्रीव्यू ({parsedRows.length} छात्र मिले):</span>
                {parsedRows.some((r) => r.duplicateNote) && (
                  <span className="text-amber-700 bg-amber-50 px-2 py-0.5 rounded-md border border-amber-200 text-[11px]">
                    ⚠️ संभावित डुप्लीकेट चिह्नित हैं
                  </span>
                )}
              </div>
              <div className="border border-slate-200 rounded-2xl overflow-x-auto max-h-56">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-100 text-slate-700 font-bold text-[11px]">
                    <tr>
                      <th className="px-3 py-2">#</th>
                      <th className="px-3 py-2">नाम</th>
                      <th className="px-3 py-2">कक्षा</th>
                      <th className="px-3 py-2">पिता</th>
                      <th className="px-3 py-2">मोबाइल</th>
                      <th className="px-3 py-2">गांव</th>
                      <th className="px-3 py-2">स्थिति</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {parsedRows.map((row, idx) => (
                      <tr key={idx} className={row.duplicateNote ? 'bg-amber-50/60' : ''}>
                        <td className="px-3 py-1.5 text-slate-400">{idx + 1}</td>
                        <td className="px-3 py-1.5 font-bold text-slate-900">{row.Student_Name}</td>
                        <td className="px-3 py-1.5">{getClassName(row.Class)}</td>
                        <td className="px-3 py-1.5">{row.Father_Name || '-'}</td>
                        <td className="px-3 py-1.5 font-mono">{row.Parent_Mobile || '-'}</td>
                        <td className="px-3 py-1.5">{row.Village || '-'}</td>
                        <td className="px-3 py-1.5">
                          {row.duplicateNote ? (
                            <span className="text-[10px] font-bold text-amber-800">{row.duplicateNote}</span>
                          ) : (
                            <span className="text-[10px] font-bold text-emerald-700">✓ तैयार</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {importError && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-bold text-rose-800">
              {importError}
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-slate-100 bg-slate-50 flex items-center justify-end gap-2 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl border border-slate-300 bg-white text-xs font-bold text-slate-700 hover:bg-slate-100 cursor-pointer"
          >
            बंद करें
          </button>
          <button
            type="button"
            disabled={importing || parsedRows.length === 0}
            onClick={handleConfirmImport}
            className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
          >
            {importing && <i className="fa-solid fa-spinner fa-spin"></i>}
            <span>✅ {parsedRows.length} छात्र सेव व सिंक करें</span>
          </button>
        </div>
      </div>
    </div>
  );
};

interface BatchStudentIdCardPrintModalProps {
  isOpen: boolean;
  onClose: () => void;
  students: Student[];
  selectedClassFilter: string;
  getClassName: (c: string | undefined | null) => string;
}

export const BatchStudentIdCardPrintModal: React.FC<BatchStudentIdCardPrintModalProps> = ({
  isOpen,
  onClose,
  students,
  selectedClassFilter,
  getClassName,
}) => {
  const schoolCfg = useSchoolConfig();
  const [qrMap, setQrMap] = useState<Record<string, string>>({});

  const targetStudents = useMemo(() => {
    return students.slice(0, 60);
  }, [students]);

  useEffect(() => {
    if (!isOpen || targetStudents.length === 0) return;
    let active = true;
    Promise.all(
      targetStudents.map(async (s) => {
        const sid = String(s.Student_ID || '').trim();
        if (!sid) return [sid, ''] as const;
        try {
          const url = await QRCode.toDataURL(sid, {
            width: 120,
            margin: 1,
            color: { dark: '#0c2340', light: '#ffffff' },
          });
          return [sid, url] as const;
        } catch {
          return [sid, ''] as const;
        }
      })
    ).then((entries) => {
      if (!active) return;
      const map: Record<string, string> = {};
      entries.forEach(([k, v]) => {
        if (k && v) map[k] = v;
      });
      setQrMap(map);
    });
    return () => {
      active = false;
    };
  }, [isOpen, targetStudents]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[115] bg-slate-950/75 flex flex-col">
      <div className="bg-[#0c2340] px-5 py-3 text-white flex items-center justify-between border-b-2 border-amber-400 print:hidden shrink-0">
        <div>
          <h3 className="font-extrabold text-sm sm:text-base flex items-center gap-2">
            <i className="fa-solid fa-id-card text-amber-300"></i>
            <span>
              बैच स्टूडेंट QR व ID कार्ड प्रिंट (
              {selectedClassFilter === 'all' ? 'सभी कक्षाएं' : `Class ${getClassName(selectedClassFilter)}`} · {targetStudents.length} छात्र)
            </span>
          </h3>
          <p className="text-[11px] text-blue-100/80">A4 शीट पर एक साथ सुंदर ID व QR कार्ड प्रिंट करें</p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => window.print()}
            className="px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-black flex items-center gap-1.5 cursor-pointer shadow-sm"
          >
            <i className="fa-solid fa-print"></i>
            <span>प्रिंट करें (A4)</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold cursor-pointer"
          >
            बंद करें ✕
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto bg-slate-200 p-4 sm:p-6 print:p-0 print:bg-white">
        <div className="max-w-5xl mx-auto grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 print:grid-cols-3 print:gap-2">
          {targetStudents.map((s) => {
            const sid = String(s.Student_ID || '').trim();
            return (
              <div
                key={sid}
                className="bg-white rounded-xl border-2 border-[#0c2340] overflow-hidden shadow-sm break-inside-avoid print:shadow-none"
              >
                <div className="bg-[#0c2340] px-3 py-2 text-center border-b-2 border-amber-400">
                  <div className="text-[11px] font-black text-amber-300 tracking-wide truncate">
                    {schoolCfg.schoolName}
                  </div>
                  <div className="text-[9px] text-blue-100 truncate">
                    STUDENT IDENTITY & ATTENDANCE QR CARD
                  </div>
                </div>

                <div className="p-3 flex items-center gap-2.5">
                  <StudentAvatar student={s} size="md" className="border-2 border-slate-200 shrink-0" />
                  <div className="min-w-0 flex-1 text-[11px] space-y-0.5">
                    <div className="font-black text-slate-900 text-xs truncate">{s.Student_Name}</div>
                    <div className="font-bold text-blue-900">
                      Class: {getClassName(s.Class)} {s.Roll_Number ? `• Roll: ${s.Roll_Number}` : ''}
                    </div>
                    <div className="text-slate-600 truncate">पिता: {s.Father_Name || '-'}</div>
                    <div className="text-slate-600 font-mono">📱 {s.Parent_Mobile || '-'}</div>
                    <div className="text-[10px] text-slate-500 font-mono">ID: {sid}</div>
                  </div>
                  {qrMap[sid] && (
                    <img
                      src={qrMap[sid]}
                      alt={`QR ${sid}`}
                      className="w-16 h-16 border border-slate-200 rounded-md shrink-0 bg-white"
                    />
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
