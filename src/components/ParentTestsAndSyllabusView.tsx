import React, { useEffect, useMemo, useState } from 'react';
import type { Student, SyllabusTopicRecord, WeeklyTestRecord } from '../types';

interface ParentTestsAndSyllabusViewProps {
  student: Student;
  weeklyTests: WeeklyTestRecord[];
  getClassName: (c?: string | null) => string;
  currentLang: 'en' | 'hi';
}

const norm = (v?: string | number | null) => String(v || '').trim().toLowerCase();

export const ParentTestsAndSyllabusView: React.FC<ParentTestsAndSyllabusViewProps> = ({
  student,
  weeklyTests,
  getClassName,
  currentLang,
}) => {
  const isEn = currentLang === 'en';
  const [subTab, setSubTab] = useState<'tests' | 'syllabus'>('tests');
  const [syllabusList, setSyllabusList] = useState<SyllabusTopicRecord[]>([]);
  const [loadingSyl, setLoadingSyl] = useState(false);

  const classDisplay = getClassName(student.Class) || student.Class;

  useEffect(() => {
    let active = true;
    setLoadingSyl(true);
    fetch('/api/syllabus-tracker', { headers: { 'Cache-Control': 'no-cache' } })
      .then((r) => (r.ok ? r.json() : []))
      .then((data) => {
        if (active && Array.isArray(data)) {
          setSyllabusList(data as SyllabusTopicRecord[]);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingSyl(false);
      });
    return () => {
      active = false;
    };
  }, [student.Student_ID]);

  const myTests = useMemo(() => {
    const sid = norm(student.Student_ID);
    const sname = norm(student.Student_Name);
    return (weeklyTests || [])
      .filter((t) => {
        const tid = norm(t.student_id);
        const tname = norm(t.student_name);
        return (sid && tid === sid) || (sname && tname === sname);
      })
      .sort((a, b) => String(b.test_date || '').localeCompare(String(a.test_date || '')));
  }, [weeklyTests, student.Student_ID, student.Student_Name]);

  const testSummary = useMemo(() => {
    const present = myTests.filter((t) => t.attendance_status !== 'Absent' && Number(t.max_marks) > 0);
    const totalGot = present.reduce((s, t) => s + Number(t.marks_obtained || 0), 0);
    const totalMax = present.reduce((s, t) => s + Number(t.max_marks || 0), 0);
    const avgPct = totalMax > 0 ? Math.round((totalGot / totalMax) * 100) : 0;
    return { count: myTests.length, presentCount: present.length, avgPct };
  }, [myTests]);

  const mySyllabus = useMemo(() => {
    const rawCls = norm(student.Class);
    const dispCls = norm(classDisplay);
    return syllabusList
      .filter((s) => {
        const c = norm(s.class_name);
        if (!c) return false;
        return c === rawCls || c === dispCls || c.includes(dispCls) || dispCls.includes(c);
      })
      .sort((a, b) => String(b.planned_date || b.month || '').localeCompare(String(a.planned_date || a.month || '')));
  }, [syllabusList, student.Class, classDisplay]);

  const sylSummary = useMemo(() => {
    const total = mySyllabus.length;
    const completed = mySyllabus.filter((s) => s.status === 'Completed').length;
    const inProgress = mySyllabus.filter((s) => s.status === 'In_Progress').length;
    const pct = total > 0 ? Math.round((completed / total) * 100) : 0;
    return { total, completed, inProgress, pct };
  }, [mySyllabus]);

  return (
    <div className="space-y-4">
      {/* Sub Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
        <div>
          <h3 className="text-base sm:text-lg font-black text-[#0c2340]">
            {isEn ? 'Weekly Tests & Syllabus Progress' : 'साप्ताहिक टेस्ट अंक व सिलेबस'}
          </h3>
          <p className="text-xs text-slate-500">
            {student.Student_Name} · {classDisplay}
          </p>
        </div>

        <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl text-xs font-bold">
          <button
            type="button"
            onClick={() => setSubTab('tests')}
            className={`px-3 py-1.5 rounded-lg cursor-pointer ${
              subTab === 'tests' ? 'bg-[#0c2340] text-amber-300' : 'text-slate-700'
            }`}
          >
            {isEn ? `Weekly Tests (${myTests.length})` : `वीकली टेस्ट (${myTests.length})`}
          </button>
          <button
            type="button"
            onClick={() => setSubTab('syllabus')}
            className={`px-3 py-1.5 rounded-lg cursor-pointer ${
              subTab === 'syllabus' ? 'bg-[#0c2340] text-amber-300' : 'text-slate-700'
            }`}
          >
            {isEn ? `Syllabus (${mySyllabus.length})` : `सिलेबस (${mySyllabus.length})`}
          </button>
        </div>
      </div>

      {subTab === 'tests' ? (
        <div className="space-y-4">
          <div className="grid grid-cols-3 gap-2.5 text-center">
            <div className="p-3 rounded-xl bg-indigo-50 border border-indigo-200">
              <div className="text-[11px] font-bold text-indigo-800">{isEn ? 'Total Tests' : 'कुल टेस्ट'}</div>
              <div className="text-lg font-black text-[#0c2340] tabular-nums">{testSummary.count}</div>
            </div>
            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200">
              <div className="text-[11px] font-bold text-emerald-800">{isEn ? 'Appeared' : 'उपस्थित'}</div>
              <div className="text-lg font-black text-emerald-900 tabular-nums">{testSummary.presentCount}</div>
            </div>
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200">
              <div className="text-[11px] font-bold text-amber-900">{isEn ? 'Average Score' : 'औसत अंक'}</div>
              <div className="text-lg font-black text-amber-950 tabular-nums">{testSummary.avgPct}%</div>
            </div>
          </div>

          {myTests.length === 0 ? (
            <div className="p-8 rounded-2xl bg-slate-50 border border-slate-200 text-center text-xs text-slate-500">
              {isEn
                ? 'No weekly test marks have been uploaded for this student yet.'
                : 'अभी इस छात्र के किसी साप्ताहिक टेस्ट के अंक दर्ज नहीं हुए हैं।'}
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {myTests.map((t) => {
                const isAbsent = t.attendance_status === 'Absent';
                const max = Number(t.max_marks || 0);
                const got = Number(t.marks_obtained || 0);
                const pct = !isAbsent && max > 0 ? Math.round((got / max) * 100) : 0;
                return (
                  <div key={t.id} className="p-3.5 rounded-xl bg-white border border-slate-200 space-y-1.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-black text-[#0c2340]">{t.subject}</span>
                      <span className="text-[11px] text-slate-500 tabular-nums">{t.test_date}</span>
                    </div>
                    <div className="text-slate-700 font-semibold">{t.topic_name}</div>
                    <div className="flex items-center justify-between pt-1 border-t border-slate-100">
                      <span className="text-[11px] text-slate-500">
                        {isEn ? `Week ${t.week_number}` : `सप्ताह ${t.week_number}`}
                      </span>
                      {isAbsent ? (
                        <span className="px-2 py-0.5 rounded bg-rose-100 text-rose-800 font-bold text-[11px]">
                          {isEn ? 'Absent' : 'अनुपस्थित'}
                        </span>
                      ) : (
                        <span
                          className={`font-black tabular-nums ${
                            pct >= 75 ? 'text-emerald-700' : pct >= 45 ? 'text-amber-700' : 'text-rose-700'
                          }`}
                        >
                          {got}/{max} ({pct}%)
                        </span>
                      )}
                    </div>
                    {t.remarks && <div className="text-[11px] text-indigo-700 italic">{t.remarks}</div>}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
            <div className="flex items-center justify-between text-xs font-bold">
              <span className="text-slate-800">
                {isEn ? 'Class Syllabus Completion' : 'कक्षा सिलेबस प्रगति'}
              </span>
              <span className="text-[#0c2340] tabular-nums">
                {sylSummary.completed}/{sylSummary.total} ({sylSummary.pct}%)
              </span>
            </div>
            <div className="w-full h-2 bg-slate-200 rounded-full overflow-hidden">
              <div className="h-full bg-emerald-600 transition-all" style={{ width: `${sylSummary.pct}%` }} />
            </div>
          </div>

          {loadingSyl ? (
            <div className="p-8 text-center text-xs text-slate-500">
              {isEn ? 'Loading syllabus...' : 'सिलेबस लोड हो रहा है...'}
            </div>
          ) : mySyllabus.length === 0 ? (
            <div className="p-8 rounded-2xl bg-slate-50 border border-slate-200 text-center text-xs text-slate-500">
              {isEn
                ? 'No syllabus topics uploaded for this class yet.'
                : 'अभी इस कक्षा का सिलेबस अपलोड नहीं हुआ है।'}
            </div>
          ) : (
            <div className="divide-y divide-slate-200 rounded-2xl border border-slate-200 overflow-hidden bg-white">
              {mySyllabus.map((s) => (
                <div key={s.id} className="p-3.5 flex items-start justify-between gap-3 text-xs">
                  <div className="min-w-0 space-y-0.5">
                    <div className="font-black text-[#0c2340]">
                      {s.subject} · {s.chapter_title}
                    </div>
                    {s.topic_description && <div className="text-slate-600">{s.topic_description}</div>}
                    <div className="text-[11px] text-slate-400 tabular-nums">
                      {s.month} · {isEn ? `Week ${s.week_number}` : `सप्ताह ${s.week_number}`}
                    </div>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-md text-[11px] font-bold shrink-0 ${
                      s.status === 'Completed'
                        ? 'bg-emerald-100 text-emerald-800'
                        : s.status === 'In_Progress'
                        ? 'bg-amber-100 text-amber-900'
                        : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {s.status === 'Completed'
                      ? isEn ? 'Completed' : 'पूरा'
                      : s.status === 'In_Progress'
                      ? isEn ? 'Running' : 'चल रहा है'
                      : isEn ? 'Upcoming' : 'बाकी'}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default ParentTestsAndSyllabusView;
