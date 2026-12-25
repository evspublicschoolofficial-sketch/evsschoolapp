import React, { useEffect, useState } from 'react';
import type { Student } from '../types';
import { getLocalDateYMD } from '../utils/localTime';
import {
  StudentLeaveRequest,
  fetchStudentLeavesFromServer,
  submitStudentLeaveToServer,
} from '../utils/parentExtrasHelper';

interface ParentLeaveRequestPanelProps {
  student: Student;
  getClassName: (c?: string | null) => string;
  currentLang: 'en' | 'hi';
}

const LEAVE_PRESETS = [
  { en: 'Fever / Unwell', hi: 'बुखार / तबीयत खराब' },
  { en: 'Family Function', hi: 'पारिवारिक कार्यक्रम / शादी' },
  { en: 'Urgent Home Work', hi: 'घर पर ज़रूरी काम' },
  { en: 'Outstation Visit', hi: 'बाहर यात्रा पर' },
];

export const ParentLeaveRequestPanel: React.FC<ParentLeaveRequestPanelProps> = ({
  student,
  getClassName,
  currentLang,
}) => {
  const isEn = currentLang === 'en';
  const today = getLocalDateYMD();
  const [leaves, setLeaves] = useState<StudentLeaveRequest[]>([]);
  const [fromDate, setFromDate] = useState(today);
  const [toDate, setToDate] = useState(today);
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    fetchStudentLeavesFromServer(student.Student_ID).then(setLeaves).catch(() => {});
  }, [student.Student_ID]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    if (!fromDate || !reason.trim()) {
      setFeedback({
        type: 'error',
        text: isEn ? 'Please select date and enter a reason.' : 'कृपया तारीख और छुट्टी का कारण लिखें।',
      });
      return;
    }
    if (toDate < fromDate) {
      setFeedback({
        type: 'error',
        text: isEn ? 'End date cannot be before start date.' : 'अंतिम तारीख शुरुआती तारीख से पहले नहीं हो सकती।',
      });
      return;
    }
    setSubmitting(true);
    const res = await submitStudentLeaveToServer({
      studentId: student.Student_ID,
      studentName: student.Student_Name,
      className: getClassName(student.Class) || student.Class,
      parentMobile: String(student.Parent_Mobile || ''),
      fromDate,
      toDate: toDate || fromDate,
      reason: reason.trim(),
    });
    setSubmitting(false);

    if (res.ok) {
      if (res.leaves) setLeaves(res.leaves);
      setReason('');
      setFeedback({
        type: 'success',
        text: isEn
          ? 'Leave application sent to the school office!'
          : 'छुट्टी की अर्ज़ी स्कूल ऑफिस में सफलतापूर्वक पहुँच गई!',
      });
    } else {
      setFeedback({
        type: 'error',
        text: res.error || (isEn ? 'Could not submit leave request.' : 'अर्ज़ी भेजने में समस्या आई।'),
      });
    }
  };

  return (
    <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 space-y-4">
      <div className="flex items-center gap-2.5 pb-3 border-b border-slate-100">
        <span className="w-9 h-9 rounded-xl bg-amber-100 text-amber-900 flex items-center justify-center text-sm shrink-0">
          <i className="fa-solid fa-envelope-open-text" aria-hidden="true"></i>
        </span>
        <div>
          <h4 className="text-sm sm:text-base font-black text-[#0c2340]">
            {isEn ? 'Apply for Leave' : 'ऑनलाइन छुट्टी की अर्ज़ी भेजें'}
          </h4>
          <p className="text-xs text-slate-500">
            {isEn
              ? `Inform the school in advance if ${student.Student_Name} will be absent.`
              : `अगर ${student.Student_Name} किसी दिन स्कूल न आएँ, तो पहले ही सूचित करें।`}
          </p>
        </div>
      </div>

      {feedback && (
        <div
          className={`p-3 rounded-xl text-xs font-bold border ${
            feedback.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-rose-50 border-rose-200 text-rose-900'
          }`}
        >
          {feedback.text}
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-3 text-xs">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block font-bold text-slate-700 mb-1">
              {isEn ? 'From Date *' : 'कब से (तारीख) *'}
            </label>
            <input
              type="date"
              required
              value={fromDate}
              onChange={(e) => {
                setFromDate(e.target.value);
                if (toDate < e.target.value) setToDate(e.target.value);
              }}
              className="w-full px-3 py-2 rounded-xl border border-slate-300 font-semibold text-slate-900"
            />
          </div>
          <div>
            <label className="block font-bold text-slate-700 mb-1">
              {isEn ? 'To Date *' : 'कब तक (तारीख) *'}
            </label>
            <input
              type="date"
              required
              min={fromDate}
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-300 font-semibold text-slate-900"
            />
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {LEAVE_PRESETS.map((p) => (
            <button
              key={p.en}
              type="button"
              onClick={() => setReason(isEn ? p.en : p.hi)}
              className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold text-[11px] cursor-pointer"
            >
              {isEn ? p.en : p.hi}
            </button>
          ))}
        </div>

        <div>
          <label className="block font-bold text-slate-700 mb-1">
            {isEn ? 'Reason *' : 'छुट्टी का कारण *'}
          </label>
          <textarea
            rows={2}
            required
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={isEn ? 'Write reason briefly...' : 'संक्षिप्त कारण लिखें...'}
            className="w-full px-3 py-2 rounded-xl border border-slate-300 text-slate-900"
          />
        </div>

        <button
          type="submit"
          disabled={submitting}
          className="px-4 py-2.5 rounded-xl bg-[#0c2340] hover:bg-[#10316b] text-amber-300 font-black text-xs flex items-center gap-2 cursor-pointer disabled:opacity-50"
        >
          <i className={`fa-solid ${submitting ? 'fa-spinner fa-spin' : 'fa-paper-plane'}`} aria-hidden="true"></i>
          <span>{submitting ? (isEn ? 'Sending...' : 'भेज रहे हैं...') : isEn ? 'Send Leave Application' : 'छुट्टी अर्ज़ी भेजें'}</span>
        </button>
      </form>

      {leaves.length > 0 && (
        <div className="pt-3 border-t border-slate-100 space-y-2">
          <div className="text-xs font-black text-slate-700">
            {isEn ? 'Recent Leave Applications' : 'पिछली छुट्टी अर्जियाँ'} ({leaves.length})
          </div>
          <div className="divide-y divide-slate-100">
            {leaves.slice(0, 6).map((lv) => (
              <div key={lv.id} className="py-2.5 flex items-start justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <div className="font-bold text-slate-900 tabular-nums">
                    {lv.fromDate === lv.toDate ? lv.fromDate : `${lv.fromDate} → ${lv.toDate}`}
                  </div>
                  <div className="text-slate-600 mt-0.5">{lv.reason}</div>
                  {lv.managerNote && (
                    <div className="text-[11px] text-indigo-700 mt-0.5 font-semibold">{lv.managerNote}</div>
                  )}
                </div>
                <span
                  className={`px-2 py-0.5 rounded-md text-[11px] font-bold shrink-0 ${
                    lv.status === 'Approved'
                      ? 'bg-emerald-100 text-emerald-800'
                      : lv.status === 'Rejected'
                      ? 'bg-rose-100 text-rose-800'
                      : 'bg-amber-100 text-amber-900'
                  }`}
                >
                  {lv.status === 'Approved'
                    ? isEn ? 'Approved' : 'स्वीकृत'
                    : lv.status === 'Rejected'
                    ? isEn ? 'Rejected' : 'अस्वीकृत'
                    : isEn ? 'Pending' : 'प्रतीक्षारत'}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

export default ParentLeaveRequestPanel;
