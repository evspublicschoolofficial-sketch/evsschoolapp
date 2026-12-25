import React, { useEffect, useState } from 'react';
import type { Student } from '../types';
import {
  ProfileCorrectionRequest,
  fetchProfileCorrectionsFromServer,
  submitProfileCorrectionToServer,
} from '../utils/parentExtrasHelper';

interface ParentProfileCorrectionPanelProps {
  student: Student;
  getClassName: (c?: string | null) => string;
  currentLang: 'en' | 'hi';
}

const FIELD_OPTIONS = [
  { key: 'Student Name', hi: 'छात्र का नाम' },
  { key: "Father's Name", hi: 'पिता का नाम' },
  { key: "Mother's Name", hi: 'माता का नाम' },
  { key: 'Mobile Number', hi: 'मोबाइल नंबर' },
  { key: 'Date of Birth', hi: 'जन्मतिथि' },
  { key: 'Village / Address', hi: 'गाँव / पता' },
];

export const ParentProfileCorrectionPanel: React.FC<ParentProfileCorrectionPanelProps> = ({
  student,
  getClassName,
  currentLang,
}) => {
  const isEn = currentLang === 'en';
  const [open, setOpen] = useState(false);
  const [requests, setRequests] = useState<ProfileCorrectionRequest[]>([]);
  const [fieldName, setFieldName] = useState('Student Name');
  const [requestedValue, setRequestedValue] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    fetchProfileCorrectionsFromServer(student.Student_ID).then(setRequests).catch(() => {});
  }, [student.Student_ID]);

  const getCurrentVal = (field: string): string => {
    switch (field) {
      case 'Student Name': return String(student.Student_Name || '');
      case "Father's Name": return String(student.Father_Name || '');
      case "Mother's Name": return String(student.Mother_Name || '');
      case 'Mobile Number': return String(student.Mobile || student.Parent_Mobile || '');
      case 'Date of Birth': return String(student.DOB || student.Date_of_Birth || '');
      case 'Village / Address': return String(student['Village/rRoute'] || student.Village || '');
      default: return '';
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    if (!requestedValue.trim()) {
      setMsg({ type: 'error', text: isEn ? 'Please enter the correct value.' : 'कृपया सही विवरण लिखें।' });
      return;
    }
    setSaving(true);
    const res = await submitProfileCorrectionToServer({
      studentId: student.Student_ID,
      studentName: student.Student_Name,
      className: getClassName(student.Class) || student.Class,
      parentMobile: String(student.Parent_Mobile || ''),
      fieldName,
      currentValue: getCurrentVal(fieldName),
      requestedValue: requestedValue.trim(),
      note: note.trim(),
    });
    setSaving(false);
    if (res.ok) {
      if (res.requests) setRequests(res.requests);
      setRequestedValue('');
      setNote('');
      setOpen(false);
      setMsg({
        type: 'success',
        text: isEn
          ? 'Correction request sent to School Manager!'
          : 'सुधार अनुरोध स्कूल मैनेजर को भेज दिया गया है!',
      });
    } else {
      setMsg({ type: 'error', text: res.error || (isEn ? 'Could not send request.' : 'अनुरोध नहीं भेजा जा सका।') });
    }
  };

  return (
    <div className="bg-slate-50 rounded-2xl border border-slate-200 p-4 space-y-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="font-black text-slate-900">
            {isEn ? 'Spelling or Mobile Number Wrong?' : 'नाम, जन्मतिथि या नंबर में कोई गलती है?'}
          </div>
          <div className="text-[11px] text-slate-500">
            {isEn ? 'Send a correction request directly to the School Manager.' : 'सीधे स्कूल मैनेजर को सुधार का अनुरोध भेजें।'}
          </div>
        </div>
        <button
          type="button"
          onClick={() => {
            setOpen((v) => !v);
            setMsg(null);
          }}
          className="px-3 py-1.5 rounded-xl bg-[#0c2340] hover:bg-[#10316b] text-amber-300 font-bold cursor-pointer"
        >
          {open ? (isEn ? 'Close' : 'बंद करें') : isEn ? 'Request Correction' : 'सुधार अनुरोध भेजें'}
        </button>
      </div>

      {msg && (
        <div
          className={`p-2.5 rounded-xl font-bold border ${
            msg.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-rose-50 border-rose-200 text-rose-900'
          }`}
        >
          {msg.text}
        </div>
      )}

      {open && (
        <form onSubmit={handleSubmit} className="bg-white rounded-xl border border-slate-200 p-3.5 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-bold text-slate-700 mb-1">
                {isEn ? 'What needs correction?' : 'क्या सुधारना है?'}
              </label>
              <select
                value={fieldName}
                onChange={(e) => setFieldName(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-semibold"
              >
                {FIELD_OPTIONS.map((opt) => (
                  <option key={opt.key} value={opt.key}>
                    {isEn ? opt.key : opt.hi}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-bold text-slate-700 mb-1">
                {isEn ? 'Correct Value *' : 'सही जानकारी लिखें *'}
              </label>
              <input
                type="text"
                required
                value={requestedValue}
                onChange={(e) => setRequestedValue(e.target.value)}
                placeholder={isEn ? 'Enter correct detail' : 'सही नाम / नंबर लिखें'}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 font-semibold"
              />
            </div>
          </div>

          <input
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={isEn ? 'Optional note' : 'अतिरिक्त नोट (वैकल्पिक)'}
            className="w-full px-3 py-2 rounded-xl border border-slate-300"
          />

          <button
            type="submit"
            disabled={saving}
            className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold cursor-pointer disabled:opacity-50"
          >
            {saving ? (isEn ? 'Sending...' : 'भेज रहे हैं...') : isEn ? 'Submit Request' : 'मैनेजर को भेजें'}
          </button>
        </form>
      )}

      {requests.length > 0 && (
        <div className="space-y-1.5 pt-2 border-t border-slate-200/70">
          {requests.slice(0, 4).map((r) => (
            <div key={r.id} className="bg-white p-2.5 rounded-xl border border-slate-200 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="font-bold text-slate-800 truncate">
                  {r.fieldName}: <span className="text-emerald-700">{r.requestedValue}</span>
                </div>
                <div className="text-[11px] text-slate-400 tabular-nums">{r.createdAt}</div>
              </div>
              <span
                className={`px-2 py-0.5 rounded-md text-[10px] font-bold shrink-0 ${
                  r.status === 'Resolved'
                    ? 'bg-emerald-100 text-emerald-800'
                    : r.status === 'Rejected'
                    ? 'bg-rose-100 text-rose-800'
                    : 'bg-amber-100 text-amber-900'
                }`}
              >
                {r.status === 'Resolved' ? (isEn ? 'Updated' : 'अपडेट हुआ') : r.status === 'Rejected' ? (isEn ? 'Rejected' : 'अस्वीकृत') : isEn ? 'Pending' : 'प्रतीक्षारत'}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export default ParentProfileCorrectionPanel;
