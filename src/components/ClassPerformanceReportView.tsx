import React, { useEffect, useMemo, useState } from 'react';
import { getSchoolConfig } from '../config/schoolConfig';
import {
  AcademicsConfigSnapshot,
  ExamMarkRecord,
  Student,
  WeeklyTestRecord,
} from '../types';
import {
  AssessmentStageKey,
  buildClassPerformanceReport,
  normalizeClassToken,
  resolveStudentSection,
} from '../utils/classPerformanceReportHelper';
import { CURRENT_ACADEMIC_SESSION } from '../utils/reportCardHelper';

interface ClassPerformanceReportViewProps {
  students: Student[];
  examMarks: ExamMarkRecord[];
  pendingMarks?: ExamMarkRecord[];
  weeklyTests: WeeklyTestRecord[];
  classMap?: Record<string, string>;
  academicsConfig?: AcademicsConfigSnapshot;
  isManager: boolean;
  assignedClass?: string;
  onJumpToEnterMarks?: (classKey: string) => void;
}

const getClassSortOrder = (cls: string): number => {
  const t = normalizeClassToken(cls);
  if (!t) return 999;
  if (t.includes('play') || t.includes('pn') || t.includes('pre')) return 0;
  if (t.includes('nur')) return 1;
  if (t.includes('lkg')) return 2;
  if (t.includes('ukg')) return 3;
  const m = t.match(/\d+/);
  if (m) return 10 + parseInt(m[0], 10);
  return 500;
};

const getSubjectIcon = (subjectKey: string): { icon: string; tone: string } => {
  const k = subjectKey.toLowerCase();
  if (k.includes('english')) return { icon: 'fa-book-open', tone: 'text-blue-600' };
  if (k.includes('hindi')) return { icon: 'fa-language', tone: 'text-indigo-600' };
  if (k.includes('math')) return { icon: 'fa-calculator', tone: 'text-emerald-600' };
  if (k.includes('science')) return { icon: 'fa-flask', tone: 'text-teal-600' };
  if (k.includes('social') || k.includes('sst')) return { icon: 'fa-globe', tone: 'text-sky-600' };
  if (k.includes('computer')) return { icon: 'fa-laptop', tone: 'text-violet-600' };
  if (k.includes('urdu') || k.includes('arabic')) return { icon: 'fa-pen-nib', tone: 'text-amber-700' };
  if (k.includes('evs')) return { icon: 'fa-leaf', tone: 'text-green-600' };
  if (k.includes('gk')) return { icon: 'fa-lightbulb', tone: 'text-amber-600' };
  return { icon: 'fa-book', tone: 'text-slate-600' };
};

type StudentDrillFilter = 'all' | 'improved' | 'declined' | 'needs_support' | 'excellent';

export const ClassPerformanceReportView: React.FC<ClassPerformanceReportViewProps> = ({
  students,
  examMarks,
  pendingMarks = [],
  weeklyTests,
  classMap = {},
  academicsConfig,
  isManager,
  assignedClass,
  onJumpToEnterMarks,
}) => {
  const getDisplayClassName = (rawCls: string): string => {
    const clean = String(rawCls || '').trim();
    if (!clean) return 'Unknown';
    if (classMap[clean]) return classMap[clean];
    const upper = clean.toUpperCase();
    if (classMap[upper]) return classMap[upper];
    return clean;
  };

  const classOptions = useMemo(() => {
    const map = new Map<string, string>();
    students.forEach((s) => {
      const raw = String(s.Class || '').trim();
      if (!raw) return;
      const norm = normalizeClassToken(raw);
      if (!map.has(norm)) {
        map.set(norm, raw);
      }
    });
    Object.keys(classMap || {}).forEach((k) => {
      const norm = normalizeClassToken(k);
      if (norm && !map.has(norm)) {
        map.set(norm, k);
      }
    });

    let list = Array.from(map.values()).sort((a, b) => getClassSortOrder(a) - getClassSortOrder(b));

    if (!isManager && assignedClass) {
      const assignedTokens = String(assignedClass)
        .split(/[,/|]+/)
        .map((x) => normalizeClassToken(x))
        .filter(Boolean);
      const filtered = list.filter((c) => assignedTokens.includes(normalizeClassToken(c)));
      if (filtered.length > 0) {
        list = filtered;
      }
    }
    return list;
  }, [students, classMap, isManager, assignedClass]);

  const [selectedClassKey, setSelectedClassKey] = useState<string>(() => classOptions[0] || 'C1');
  const [selectedSection, setSelectedSection] = useState<string>('ALL');
  const [includeWeekly, setIncludeWeekly] = useState<boolean>(true);
  const [includePendingDrafts, setIncludePendingDrafts] = useState<boolean>(false);
  const [studentDrillFilter, setStudentDrillFilter] = useState<StudentDrillFilter>('all');
  const [showStudentTable, setShowStudentTable] = useState<boolean>(true);
  const [isPrinting, setIsPrinting] = useState<boolean>(false);

  useEffect(() => {
    if (classOptions.length > 0 && !classOptions.includes(selectedClassKey)) {
      setSelectedClassKey(classOptions[0]);
    }
  }, [classOptions, selectedClassKey]);

  const availableSections = useMemo(() => {
    const normCls = normalizeClassToken(selectedClassKey);
    const set = new Set<string>();

    const cfgSections = academicsConfig?.classSections?.[selectedClassKey];
    if (Array.isArray(cfgSections)) {
      cfgSections.forEach((sec) => {
        if (sec && String(sec).trim()) set.add(String(sec).trim().toUpperCase());
      });
    }

    students.forEach((st) => {
      if (normalizeClassToken(st.Class) !== normCls) return;
      const sec = resolveStudentSection(st, academicsConfig);
      if (sec) set.add(sec);
    });

    return Array.from(set).sort();
  }, [students, selectedClassKey, academicsConfig]);

  useEffect(() => {
    if (selectedSection !== 'ALL' && !availableSections.includes(selectedSection)) {
      setSelectedSection('ALL');
    }
  }, [availableSections, selectedSection]);

  const session = academicsConfig?.activeSession || CURRENT_ACADEMIC_SESSION;

  const report = useMemo(() => {
    return buildClassPerformanceReport({
      students,
      examMarks,
      pendingMarks,
      weeklyTests,
      classKey: selectedClassKey,
      classDisplayName: getDisplayClassName(selectedClassKey),
      sectionFilter: selectedSection,
      session,
      includeWeekly,
      includePendingDrafts,
      passThresholdPct: 33,
      academicsConfig,
    });
  }, [
    students,
    examMarks,
    pendingMarks,
    weeklyTests,
    selectedClassKey,
    selectedSection,
    session,
    includeWeekly,
    includePendingDrafts,
    academicsConfig,
  ]);

  const handlePrintA4 = () => {
    setIsPrinting(true);
    document.body.classList.add('printing-performance-report');
    const cleanup = () => {
      document.body.classList.remove('printing-performance-report');
      setIsPrinting(false);
    };
    const afterPrintHandler = () => {
      cleanup();
      window.removeEventListener('afterprint', afterPrintHandler);
    };
    window.addEventListener('afterprint', afterPrintHandler);
    setTimeout(() => {
      window.print();
      setTimeout(cleanup, 1500);
    }, 120);
  };

  // Filtered rows for interactive Student Drill-down Table
  const filteredStudentRows = useMemo(() => {
    return report.studentRows.filter((r) => {
      if (studentDrillFilter === 'improved') return r.trendStatus === 'improved';
      if (studentDrillFilter === 'declined') return r.trendStatus === 'declined';
      if (studentDrillFilter === 'needs_support') return r.band === 'needs_support';
      if (studentDrillFilter === 'excellent') return r.band === 'excellent';
      return true;
    });
  }, [report.studentRows, studentDrillFilter]);

  // SVG Donut Geometry (r = 44, circumference = 2 * Math.PI * 44 = 276.46)
  const donutRadius = 44;
  const donutCircumference = 2 * Math.PI * donutRadius;
  const donutSegments = useMemo(() => {
    const total = report.evaluatedStudents;
    if (total <= 0) return [];
    let accumulatedPct = 0;
    return report.bands
      .filter((b) => b.count > 0)
      .map((b) => {
        const fraction = b.count / total;
        const dashLen = fraction * donutCircumference;
        const dashOffset = -accumulatedPct * donutCircumference;
        accumulatedPct += fraction;
        return {
          ...b,
          dashLen,
          dashOffset,
        };
      });
  }, [report.bands, report.evaluatedStudents, donutCircumference]);

  // SVG Performance Trend Chart Geometry
  const trendChart = useMemo(() => {
    const pts = report.trendPoints;
    if (pts.length === 0) return null;
    const width = 340;
    const height = 148;
    const padLeft = 36;
    const padRight = 24;
    const padTop = 24;
    const padBottom = 26;
    const minVal = pts.every((p) => p.avgPct >= 50) ? 50 : 0;
    const maxVal = 100;
    const usableW = width - padLeft - padRight;
    const usableH = height - padTop - padBottom;

    const coords = pts.map((p, idx) => {
      const x =
        pts.length === 1
          ? padLeft + usableW / 2
          : padLeft + (idx / (pts.length - 1)) * usableW;
      const clamped = Math.max(minVal, Math.min(maxVal, p.avgPct));
      const y = padTop + usableH - ((clamped - minVal) / (maxVal - minVal)) * usableH;
      return { ...p, x, y };
    });

    const polylinePoints = coords.map((c) => `${c.x},${c.y}`).join(' ');
    const areaPath =
      coords.length >= 2
        ? `M ${coords[0].x},${padTop + usableH} L ${coords
            .map((c) => `${c.x},${c.y}`)
            .join(' L ')} L ${coords[coords.length - 1].x},${padTop + usableH} Z`
        : '';

    const yTicks = minVal === 50 ? [50, 60, 70, 80, 90, 100] : [0, 25, 50, 75, 100];

    return { width, height, padLeft, padRight, padTop, usableH, minVal, maxVal, coords, polylinePoints, areaPath, yTicks };
  }, [report.trendPoints]);

  const jumpToDrilldown = (filter: StudentDrillFilter) => {
    setStudentDrillFilter(filter);
    setShowStudentTable(true);
    setTimeout(() => {
      document.getElementById('class-perf-student-table')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
  };

  return (
    <div className="space-y-4">
      {/* =================================================================== */}
      {/* INTERACTIVE CONTROLS BAR (HIDDEN ON PRINT)                          */}
      {/* =================================================================== */}
      <div className="no-print bg-white rounded-2xl border border-slate-200 p-3.5 sm:p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-2">
            <label className="text-xs font-bold text-slate-700 whitespace-nowrap">कक्षा (Class):</label>
            <select
              value={selectedClassKey}
              onChange={(e) => setSelectedClassKey(e.target.value)}
              className="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-extrabold text-slate-900 outline-none focus:border-blue-900"
            >
              {classOptions.map((cKey) => (
                <option key={cKey} value={cKey}>
                  Class {getDisplayClassName(cKey)}
                </option>
              ))}
            </select>
          </div>

          {availableSections.length > 0 && (
            <div className="flex items-center gap-2">
              <label className="text-xs font-bold text-slate-700 whitespace-nowrap">Section:</label>
              <select
                value={selectedSection}
                onChange={(e) => setSelectedSection(e.target.value)}
                className="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-bold text-slate-900 outline-none focus:border-blue-900"
              >
                <option value="ALL">All Sections</option>
                {availableSections.map((sec) => (
                  <option key={sec} value={sec}>
                    Section {sec}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-xl">
            <button
              type="button"
              onClick={() => setIncludeWeekly(true)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                includeWeekly ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              साप्ताहिक + परीक्षाएँ
            </button>
            <button
              type="button"
              onClick={() => setIncludeWeekly(false)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                !includeWeekly ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              केवल मुख्य परीक्षाएँ
            </button>
          </div>

          {isManager && pendingMarks.length > 0 && (
            <button
              type="button"
              onClick={() => setIncludePendingDrafts((v) => !v)}
              className={`px-3 py-2 rounded-xl text-xs font-bold border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                includePendingDrafts
                  ? 'bg-amber-50 text-amber-900 border-amber-300'
                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
              }`}
            >
              {includePendingDrafts ? '✓ टीचर ड्राफ्ट शामिल हैं' : `+ टीचर ड्राफ्ट जोड़ें (${pendingMarks.length})`}
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setShowStudentTable((v) => !v)}
            className="px-3.5 py-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-800 text-xs font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <i className="fa-solid fa-users-viewfinder text-blue-800"></i>
            <span>{showStudentTable ? 'छात्र तालिका छुपाएं' : 'छात्र तालिका देखें'}</span>
          </button>

          <button
            type="button"
            onClick={handlePrintA4}
            disabled={isPrinting}
            className="px-4 py-2 rounded-xl bg-[#0c2340] hover:bg-slate-900 text-white text-xs font-black flex items-center gap-2 shadow-xs whitespace-nowrap shrink-0 cursor-pointer"
          >
            <i className="fa-solid fa-print text-amber-300"></i>
            <span>Print / Save A4 PDF</span>
          </button>
        </div>
      </div>

      {/* =================================================================== */}
      {/* PRINTABLE A4 LANDSCAPE REPORT SHEET                                 */}
      {/* =================================================================== */}
      <div
        id="printable-performance-report-sheet"
        className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-2xs"
      >
        {/* Top Navy-Blue Institutional Header */}
        <div className="bg-gradient-to-r from-[#0c2340] via-[#133362] to-[#1e40af] text-white px-4 sm:px-6 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-amber-400 text-[#0c2340] flex items-center justify-center text-lg font-black shrink-0">
              <i className="fa-solid fa-chart-line"></i>
            </div>
            <div className="min-w-0">
              <div className="text-[11px] font-bold text-amber-300 tracking-wide">
                {getSchoolConfig().schoolName} · Academic Analytics
              </div>
              <h2 className="text-base sm:text-lg font-black text-white leading-tight truncate">
                Class Performance Report
              </h2>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-100 tabular-nums">
            <span className="font-bold">Class {report.classDisplayName}</span>
            <span aria-hidden="true" className="text-amber-300">|</span>
            <span>{report.sectionLabel}</span>
            <span aria-hidden="true" className="text-amber-300">|</span>
            <span>Session {report.session}</span>
          </div>
        </div>

        <div className="p-3.5 sm:p-5 space-y-3.5 bg-slate-50/50">
          {/* ROW 1: Class Summary Roster + 6 KPI Cards */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-3">
            {/* Class Roster Box (3 cols) */}
            <div className="xl:col-span-3 bg-white rounded-xl border border-slate-200 p-3.5 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-11 h-11 rounded-xl bg-blue-50 text-blue-900 border border-blue-100 flex items-center justify-center text-lg shrink-0">
                  <i className="fa-solid fa-graduation-cap"></i>
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-black text-slate-900 truncate">
                    Class {report.classDisplayName}
                  </div>
                  <div className="text-xs text-slate-600 tabular-nums">
                    Total Students: <strong className="text-slate-900">{report.totalStudents}</strong>
                  </div>
                  <div className="text-[11px] text-slate-500 tabular-nums">
                    Evaluated: {report.evaluatedStudents}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-3 shrink-0 text-center tabular-nums">
                <div>
                  <div className="text-[10px] font-bold text-blue-700 flex items-center justify-center gap-1">
                    <i className="fa-solid fa-mars"></i>
                    <span>Boys</span>
                  </div>
                  <div className="text-base font-black text-slate-900">{report.boysCount}</div>
                </div>
                <div className="h-7 w-px bg-slate-200" />
                <div>
                  <div className="text-[10px] font-bold text-pink-600 flex items-center justify-center gap-1">
                    <i className="fa-solid fa-venus"></i>
                    <span>Girls</span>
                  </div>
                  <div className="text-base font-black text-slate-900">{report.girlsCount}</div>
                </div>
              </div>
            </div>

            {/* 6 KPI Metric Tiles (9 cols) */}
            <div className="xl:col-span-9 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 tabular-nums">
              <div className="bg-blue-50/70 rounded-xl border border-blue-200/80 p-3 flex flex-col items-center justify-center text-center">
                <span className="text-[11px] font-bold text-blue-900">Class Average</span>
                <span className="text-xl sm:text-2xl font-black text-blue-950 mt-0.5">
                  {report.classAveragePct}%
                </span>
              </div>

              <button
                type="button"
                onClick={() => jumpToDrilldown('improved')}
                className="bg-emerald-50/70 hover:bg-emerald-100/70 transition-colors rounded-xl border border-emerald-200/80 p-3 flex flex-col items-center justify-center text-center cursor-pointer"
                title="सुधार करने वाले छात्र देखें"
              >
                <span className="text-[11px] font-bold text-emerald-800">Improved ↑</span>
                <span className="text-xl sm:text-2xl font-black text-emerald-700 mt-0.5">
                  {report.improvedCount}
                </span>
              </button>

              <button
                type="button"
                onClick={() => jumpToDrilldown('declined')}
                className="bg-rose-50/70 hover:bg-rose-100/70 transition-colors rounded-xl border border-rose-200/80 p-3 flex flex-col items-center justify-center text-center cursor-pointer"
                title="जिन छात्रों के अंक घटे उन्हें देखें"
              >
                <span className="text-[11px] font-bold text-rose-800">Declined ↓</span>
                <span className="text-xl sm:text-2xl font-black text-rose-700 mt-0.5">
                  {report.declinedCount}
                </span>
              </button>

              <div className="bg-violet-50/70 rounded-xl border border-violet-200/80 p-3 flex flex-col items-center justify-center text-center">
                <span className="text-[11px] font-bold text-violet-900">Highest Score</span>
                <span className="text-xl sm:text-2xl font-black text-violet-800 mt-0.5">
                  {report.highestScorePct}%
                </span>
                {report.highestScorerName && (
                  <span className="text-[10px] text-violet-700 truncate max-w-full">
                    {report.highestScorerName}
                  </span>
                )}
              </div>

              <div className="bg-amber-50/70 rounded-xl border border-amber-200/80 p-3 flex flex-col items-center justify-center text-center">
                <span className="text-[11px] font-bold text-amber-900">≥ 70% (Merit)</span>
                <span className="text-xl sm:text-2xl font-black text-amber-800 mt-0.5">
                  {report.merit70Count} / {report.evaluatedStudents || report.totalStudents}
                </span>
              </div>

              <div className="bg-sky-50/70 rounded-xl border border-sky-200/80 p-3 flex flex-col items-center justify-center text-center">
                <span className="text-[11px] font-bold text-sky-900">Pass Percentage</span>
                <span className="text-xl sm:text-2xl font-black text-sky-800 mt-0.5">
                  {report.passPercentage}%
                </span>
              </div>
            </div>
          </div>

          {/* Empty State if no marks recorded yet for this class */}
          {report.subjects.length === 0 ? (
            <div className="bg-white rounded-xl border border-dashed border-slate-300 p-8 text-center space-y-2.5">
              <div className="w-12 h-12 mx-auto rounded-full bg-slate-100 text-slate-500 flex items-center justify-center text-xl">
                <i className="fa-solid fa-chart-bar"></i>
              </div>
              <h3 className="text-sm font-black text-slate-800">
                Class {report.classDisplayName} के परीक्षा अंक अभी दर्ज नहीं हैं
              </h3>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                जैसे ही आप साप्ताहिक टेस्ट या तिमाही / छमाही / सालाना परीक्षा के अंक दर्ज करेंगे, यहाँ विषय-वार ग्राफ व क्लास परफॉर्मेंस रिपोर्ट अपने-आप बन जाएगी।
              </p>
              {onJumpToEnterMarks && (
                <button
                  type="button"
                  onClick={() => onJumpToEnterMarks(selectedClassKey)}
                  className="no-print mt-1 px-4 py-2 rounded-xl bg-blue-950 hover:bg-blue-900 text-white text-xs font-bold cursor-pointer inline-flex items-center gap-1.5"
                >
                  <i className="fa-solid fa-pen-to-square"></i>
                  <span>अंक दर्ज करें (Enter Marks)</span>
                </button>
              )}
            </div>
          ) : (
            <>
              {/* ROW 2: Subject-wise Class Performance Cards */}
              <div className="bg-white rounded-xl border border-slate-200 p-3.5 sm:p-4 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="flex items-center gap-2 flex-wrap">
                    <i className="fa-solid fa-chart-column text-blue-700 text-sm"></i>
                    <h3 className="text-sm font-black text-slate-900">
                      Subject-wise Class Performance
                    </h3>
                    <span className="text-xs text-slate-500">
                      · {includeWeekly ? 'Weekly Tests + Term Exams' : 'Term Exams Only'}
                    </span>
                  </div>

                  {/* Stage Color Legend */}
                  <div className="flex flex-wrap items-center gap-3 text-[11px] font-bold text-slate-700">
                    {report.activeStages.map((st) => (
                      <div key={st.key} className="flex items-center gap-1.5">
                        <span
                          className="w-2.5 h-2.5 rounded-xs inline-block"
                          style={{ backgroundColor: st.color }}
                        />
                        <span>{st.shortLabel}</span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-7 gap-2.5">
                  {report.subjects.map((sub) => {
                    const iconMeta = getSubjectIcon(sub.subjectKey);
                    return (
                      <div
                        key={sub.subjectKey}
                        className="rounded-xl border border-slate-200 bg-slate-50/40 p-2.5 flex flex-col justify-between"
                      >
                        <div className="flex items-center justify-center gap-1.5 pb-1.5 border-b border-slate-200/70">
                          <i className={`fa-solid ${iconMeta.icon} ${iconMeta.tone} text-xs`}></i>
                          <span className="text-xs font-extrabold text-slate-900 truncate">
                            {sub.subjectLabel}
                          </span>
                        </div>

                        {/* Vertical Bars for Each Stage */}
                        <div className="h-24 flex items-end justify-around gap-1.5 pt-4 pb-1 px-1">
                          {sub.stages.map((st) => {
                            const hasVal = st.avgPct !== null;
                            const pctVal = hasVal ? Number(st.avgPct) : 0;
                            const barHeightPct = hasVal ? Math.max(12, Math.min(100, Math.round(pctVal))) : 4;
                            return (
                              <div
                                key={st.stageKey}
                                className="flex-1 flex flex-col items-center justify-end h-full min-w-0"
                                title={`${sub.subjectLabel} — ${st.label}: ${hasVal ? `${pctVal}%` : 'Not Entered'}`}
                              >
                                <span className="text-[10px] font-extrabold text-slate-800 tabular-nums mb-0.5 leading-none">
                                  {hasVal ? `${Math.round(pctVal * 10) / 10}%` : '—'}
                                </span>
                                <div className="w-full flex-1 flex items-end justify-center">
                                  <div
                                    className="w-full max-w-[24px] rounded-t-sm transition-all"
                                    style={{
                                      height: `${barHeightPct}%`,
                                      backgroundColor: hasVal ? st.color : '#e2e8f0',
                                    }}
                                  />
                                </div>
                                <span className="text-[9px] font-bold text-slate-500 mt-1 leading-none">
                                  {st.shortLabel}
                                </span>
                              </div>
                            );
                          })}
                        </div>

                        <div className="mt-1.5 pt-1.5 border-t border-slate-200/70 text-center text-[11px] font-bold text-slate-700 tabular-nums">
                          Class Avg:{' '}
                          <span className="font-black text-blue-950">{sub.classAvgPct}%</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* ROW 3: 3-Panel Analytics (Donut Result + Performance Trend + Key Insights) */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
                {/* Panel 1: Overall Class Result Donut (4 cols) */}
                <div className="lg:col-span-4 bg-white rounded-xl border border-slate-200 p-3.5 sm:p-4 flex flex-col justify-between">
                  <div className="flex items-center gap-2 mb-2">
                    <i className="fa-solid fa-chart-pie text-blue-700 text-sm"></i>
                    <h4 className="text-sm font-black text-slate-900">Overall Class Result</h4>
                  </div>

                  <div className="flex items-center justify-between gap-3 my-auto">
                    <div className="relative w-28 h-28 shrink-0 flex items-center justify-center">
                      <svg viewBox="0 0 112 112" className="w-full h-full -rotate-90">
                        <circle
                          cx="56"
                          cy="56"
                          r={donutRadius}
                          fill="none"
                          stroke="#e2e8f0"
                          strokeWidth="15"
                        />
                        {donutSegments.map((seg) => (
                          <circle
                            key={seg.key}
                            cx="56"
                            cy="56"
                            r={donutRadius}
                            fill="none"
                            stroke={seg.color}
                            strokeWidth="15"
                            strokeDasharray={`${seg.dashLen} ${donutCircumference}`}
                            strokeDashoffset={seg.dashOffset}
                          />
                        ))}
                      </svg>
                      <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none tabular-nums">
                        <span className="text-lg font-black text-slate-900 leading-none">
                          {report.passPercentage}%
                        </span>
                        <span className="text-[9px] font-bold text-slate-500 mt-0.5 leading-tight">
                          Pass %
                        </span>
                      </div>
                    </div>

                    <div className="flex-1 space-y-1.5 text-xs tabular-nums min-w-0">
                      {report.bands.map((b) => (
                        <button
                          key={b.key}
                          type="button"
                          onClick={() => {
                            if (b.key === 'excellent' || b.key === 'needs_support') {
                              jumpToDrilldown(b.key);
                            } else {
                              jumpToDrilldown('all');
                            }
                          }}
                          className="w-full flex items-center justify-between gap-2 text-left hover:bg-slate-50 rounded-md px-1 py-0.5 cursor-pointer"
                        >
                          <span className="flex items-center gap-1.5 min-w-0">
                            <span
                              className="w-2.5 h-2.5 rounded-xs shrink-0"
                              style={{ backgroundColor: b.color }}
                            />
                            <span className="text-[11px] font-semibold text-slate-700 truncate">
                              {b.rangeLabel} ({b.label})
                            </span>
                          </span>
                          <span className="text-[11px] font-black text-slate-900 shrink-0">
                            {b.count} <span className="text-slate-500 font-semibold">({b.pct}%)</span>
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Panel 2: Performance Trend Line/Area Chart (4 cols) */}
                <div className="lg:col-span-4 bg-white rounded-xl border border-slate-200 p-3.5 sm:p-4 flex flex-col justify-between">
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <div className="flex items-center gap-2">
                      <i className="fa-solid fa-arrow-trend-up text-blue-700 text-sm"></i>
                      <h4 className="text-sm font-black text-slate-900">Performance Trend</h4>
                    </div>
                    <span className="text-[11px] text-slate-500">Class Average %</span>
                  </div>

                  {trendChart ? (
                    <svg
                      viewBox={`0 0 ${trendChart.width} ${trendChart.height}`}
                      className="w-full h-36 overflow-visible"
                      role="img"
                      aria-label="Performance trend line chart"
                    >
                      <defs>
                        <linearGradient id="perfTrendFill" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="#2563eb" stopOpacity="0.28" />
                          <stop offset="100%" stopColor="#2563eb" stopOpacity="0.02" />
                        </linearGradient>
                      </defs>

                      {/* Horizontal gridlines + Y labels */}
                      {trendChart.yTicks.map((tick) => {
                        const y =
                          trendChart.padTop +
                          trendChart.usableH -
                          ((tick - trendChart.minVal) / (trendChart.maxVal - trendChart.minVal)) *
                            trendChart.usableH;
                        return (
                          <g key={tick}>
                            <line
                              x1={trendChart.padLeft}
                              y1={y}
                              x2={trendChart.width - trendChart.padRight}
                              y2={y}
                              stroke="#e2e8f0"
                              strokeWidth="1"
                            />
                            <text
                              x={trendChart.padLeft - 6}
                              y={y + 3}
                              textAnchor="end"
                              fontSize="9"
                              fill="#64748b"
                              fontWeight="600"
                            >
                              {tick}%
                            </text>
                          </g>
                        );
                      })}

                      {/* Gradient area */}
                      {trendChart.areaPath && (
                        <path d={trendChart.areaPath} fill="url(#perfTrendFill)" />
                      )}

                      {/* Line */}
                      {trendChart.coords.length >= 2 && (
                        <polyline
                          fill="none"
                          stroke="#2563eb"
                          strokeWidth="2.5"
                          points={trendChart.polylinePoints}
                        />
                      )}

                      {/* Vertices + Value Callouts + X labels */}
                      {trendChart.coords.map((pt) => (
                        <g key={pt.key}>
                          <rect
                            x={pt.x - 20}
                            y={Math.max(2, pt.y - 22)}
                            width="40"
                            height="16"
                            rx="4"
                            fill="#1d4ed8"
                          />
                          <text
                            x={pt.x}
                            y={Math.max(13, pt.y - 11)}
                            textAnchor="middle"
                            fontSize="9.5"
                            fontWeight="800"
                            fill="#ffffff"
                          >
                            {pt.avgPct}%
                          </text>
                          <circle
                            cx={pt.x}
                            cy={pt.y}
                            r="4"
                            fill="#ffffff"
                            stroke="#1d4ed8"
                            strokeWidth="2.5"
                          />
                          <text
                            x={pt.x}
                            y={trendChart.height - 6}
                            textAnchor="middle"
                            fontSize="10"
                            fontWeight="700"
                            fill="#334155"
                          >
                            {pt.shortLabel}
                          </text>
                        </g>
                      ))}
                    </svg>
                  ) : (
                    <div className="py-8 text-center text-xs text-slate-400">
                      ट्रेंड दिखाने हेतु कम से कम 1 परीक्षा डेटा आवश्यक है
                    </div>
                  )}
                </div>

                {/* Panel 3: Key Insights (4 cols) */}
                <div className="lg:col-span-4 bg-emerald-50/70 rounded-xl border border-emerald-200 p-3.5 sm:p-4 flex flex-col justify-between">
                  <div>
                    <div className="flex items-center gap-2 mb-2.5">
                      <i className="fa-solid fa-bullseye text-emerald-700 text-sm"></i>
                      <h4 className="text-sm font-black text-slate-900">Key Insights</h4>
                    </div>
                    <ul className="space-y-1.5">
                      {report.insights.slice(0, 5).map((line, i) => (
                        <li
                          key={i}
                          className="flex items-start gap-2 text-xs text-slate-800 leading-snug"
                        >
                          <i className="fa-solid fa-circle-check text-emerald-600 text-xs mt-0.5 shrink-0"></i>
                          <span>{line}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="mt-3 pt-2 border-t border-emerald-200/70 flex items-center justify-between text-[10px] text-emerald-900/80 font-semibold tabular-nums">
                    <span>{getSchoolConfig().schoolDisplayName} · Official Class Report</span>
                    <span>Session {report.session}</span>
                  </div>
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      {/* =================================================================== */}
      {/* ON-SCREEN STUDENT DRILL-DOWN TABLE (HIDDEN ON A4 SUMMARY PRINT)     */}
      {/* =================================================================== */}
      {showStudentTable && report.studentRows.length > 0 && (
        <div
          id="class-perf-student-table"
          className="no-print bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 space-y-3"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div>
              <h4 className="text-sm font-black text-slate-900">
                छात्र-वार तुलनात्मक प्रदर्शन (Student-wise Breakdown)
              </h4>
              <p className="text-xs text-slate-500">
                प्रत्येक छात्र का परीक्षा-वार प्रतिशत, पिछली परीक्षा से बदलाव व सहायता स्थिति
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-xl">
              {(
                [
                  { id: 'all', label: `सभी (${report.studentRows.length})` },
                  { id: 'improved', label: `सुधार ↑ (${report.improvedCount})` },
                  { id: 'declined', label: `गिरावट ↓ (${report.declinedCount})` },
                  {
                    id: 'needs_support',
                    label: `सहायता ज़रूरी <60% (${report.bands.find((b) => b.key === 'needs_support')?.count || 0})`,
                  },
                  {
                    id: 'excellent',
                    label: `उत्कृष्ट ≥90% (${report.bands.find((b) => b.key === 'excellent')?.count || 0})`,
                  },
                ] as Array<{ id: StudentDrillFilter; label: string }>
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStudentDrillFilter(tab.id)}
                  className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    studentDrillFilter === tab.id
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="overflow-x-auto border border-slate-200 rounded-xl">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-bold">
                <tr>
                  <th className="px-3 py-2.5">Roll</th>
                  <th className="px-3 py-2.5">Student Name</th>
                  <th className="px-3 py-2.5">Gender</th>
                  {report.activeStages.map((st) => (
                    <th key={st.key} className="px-3 py-2.5 text-right">
                      {st.shortLabel}
                    </th>
                  ))}
                  <th className="px-3 py-2.5 text-right">Overall %</th>
                  <th className="px-3 py-2.5 text-right">Change</th>
                  <th className="px-3 py-2.5 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 tabular-nums">
                {filteredStudentRows.length === 0 ? (
                  <tr>
                    <td
                      colSpan={6 + report.activeStages.length}
                      className="px-4 py-8 text-center text-slate-400 text-xs"
                    >
                      इस फ़िल्टर में कोई छात्र नहीं मिला।
                    </td>
                  </tr>
                ) : (
                  filteredStudentRows.map((row) => (
                    <tr key={row.studentId} className="hover:bg-slate-50/70">
                      <td className="px-3 py-2 font-mono text-slate-600">{row.rollNumber}</td>
                      <td className="px-3 py-2 font-bold text-slate-900">{row.studentName}</td>
                      <td className="px-3 py-2 text-slate-600">
                        {row.gender === 'Unspecified' ? '—' : row.gender}
                      </td>
                      {report.activeStages.map((st) => {
                        const val = row.stagePcts[st.key as AssessmentStageKey];
                        return (
                          <td key={st.key} className="px-3 py-2 text-right font-semibold text-slate-700">
                            {val !== undefined ? `${val}%` : '—'}
                          </td>
                        );
                      })}
                      <td className="px-3 py-2 text-right font-black text-slate-900">
                        {row.overallPct !== null ? `${row.overallPct}%` : '—'}
                      </td>
                      <td className="px-3 py-2 text-right font-bold">
                        {row.trendDelta !== null ? (
                          <span
                            className={
                              row.trendDelta > 0
                                ? 'text-emerald-700'
                                : row.trendDelta < 0
                                  ? 'text-rose-700'
                                  : 'text-slate-500'
                            }
                          >
                            {row.trendDelta > 0 ? `+${row.trendDelta}% ↑` : row.trendDelta < 0 ? `${row.trendDelta}% ↓` : '0%'}
                          </span>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right font-bold">
                        {row.overallPct === null ? (
                          <span className="text-slate-400">Unmarked</span>
                        ) : row.band === 'excellent' ? (
                          <span className="text-emerald-700">Excellent</span>
                        ) : row.band === 'good' ? (
                          <span className="text-blue-700">Good</span>
                        ) : row.band === 'average' ? (
                          <span className="text-amber-700">Average</span>
                        ) : (
                          <span className="text-rose-700">Needs Support</span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
