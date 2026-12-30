import React, { useEffect, useState } from 'react';
import {
  DEFAULT_PROSPECTUS_RULES,
  type ProspectusRulesConfig,
} from '../types/ptm';
import { useSchoolConfig } from '../hooks/useSchoolConfig';
import { getStaffAuthHeaders } from '../utils/feeRecoveryHelper';

interface SchoolProspectusModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentLang: 'en' | 'hi';
  isManager?: boolean;
}

type RulesTab = 'parents' | 'staff' | 'terms';

export const SchoolProspectusModal: React.FC<SchoolProspectusModalProps> = ({
  isOpen,
  onClose,
  currentLang,
  isManager = false,
}) => {
  const isEn = currentLang === 'en';
  const schoolCfg = useSchoolConfig();
  const [tab, setTab] = useState<RulesTab>('parents');
  const [rules, setRules] = useState<ProspectusRulesConfig>(DEFAULT_PROSPECTUS_RULES);
  const [editOpen, setEditOpen] = useState(false);
  const [draft, setDraft] = useState<ProspectusRulesConfig>(DEFAULT_PROSPECTUS_RULES);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    fetch(`/api/prospectus?_t=${Date.now()}`, { cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => {
        if (d?.success && d.rules) {
          const merged = { ...DEFAULT_PROSPECTUS_RULES, ...d.rules };
          setRules(merged);
          setDraft(merged);
        }
      })
      .catch(() => {});
  }, [isOpen]);

  if (!isOpen) return null;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setMsg(null);
    try {
      const res = await fetch('/api/prospectus', {
        method: 'POST',
        credentials: 'include',
        headers: getStaffAuthHeaders(true),
        body: JSON.stringify(draft),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        setMsg({ kind: 'err', text: data?.error || (isEn ? 'Save failed.' : 'सेव नहीं हो सका।') });
        return;
      }
      setRules(data.rules);
      setDraft(data.rules);
      setEditOpen(false);
      setMsg({ kind: 'ok', text: isEn ? 'Prospectus rules updated!' : 'प्रॉस्पेक्टस नियम अपडेट हो गए!' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4">
      <div className="bg-white w-full max-w-4xl max-h-[92vh] rounded-3xl shadow-2xl border border-slate-200 flex flex-col overflow-hidden">
        {/* Header */}
        <div className="bg-[#0c2340] text-white px-5 py-4 flex items-center justify-between gap-3 border-b-4 border-amber-400">
          <div>
            <h2 className="text-base sm:text-lg font-extrabold text-amber-300 flex items-center gap-2">
              <i className="fa-solid fa-book-open"></i>
              <span>
                {isEn
                  ? `${schoolCfg.schoolDisplayName} — Prospectus, Rules & Terms`
                  : `${schoolCfg.schoolDisplayName} — प्रॉस्पेक्टस, नियम व शर्तें`}
              </span>
            </h2>
            <p className="text-xs text-slate-300 mt-0.5">{schoolCfg.schoolAddress}</p>
          </div>
          <div className="flex items-center gap-2 shrink-0 print:hidden">
            {isManager && (
              <button
                type="button"
                onClick={() => setEditOpen((v) => !v)}
                className="px-3 py-1.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-[#0c2340] text-xs font-extrabold cursor-pointer"
              >
                <i className="fa-solid fa-pen mr-1"></i>
                {isEn ? 'Edit Timings' : 'समय/नियम बदलें'}
              </button>
            )}
            <button
              type="button"
              onClick={() => window.print()}
              className="px-3 py-1.5 rounded-xl bg-white/15 hover:bg-white/25 text-white text-xs font-bold cursor-pointer hidden sm:flex items-center gap-1.5"
            >
              <i className="fa-solid fa-print"></i>
              <span>{isEn ? 'Print' : 'प्रिंट'}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="w-9 h-9 rounded-xl bg-white/10 hover:bg-white/20 flex items-center justify-center text-white cursor-pointer"
            >
              <i className="fa-solid fa-xmark"></i>
            </button>
          </div>
        </div>

        {/* Tabs */}
        <div className="flex border-b border-slate-200 bg-slate-50 px-3 pt-2 gap-1 overflow-x-auto print:hidden">
          {[
            { id: 'parents' as RulesTab, hi: 'अभिभावक नियम (Prospectus)', en: 'Parents Rules (Prospectus)', icon: 'fa-users' },
            { id: 'staff' as RulesTab, hi: 'स्टाफ आचार संहिता', en: 'Staff Guidelines', icon: 'fa-chalkboard-user' },
            { id: 'terms' as RulesTab, hi: 'ऐप शर्तें व गोपनीयता', en: 'App Terms & Privacy', icon: 'fa-shield-halved' },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`px-4 py-2.5 text-xs sm:text-sm font-bold rounded-t-xl flex items-center gap-2 whitespace-nowrap cursor-pointer border-b-2 transition-colors ${
                tab === t.id
                  ? 'bg-white text-blue-900 border-blue-900'
                  : 'text-slate-600 border-transparent hover:text-slate-900'
              }`}
            >
              <i className={`fa-solid ${t.icon}`}></i>
              <span>{isEn ? t.en : t.hi}</span>
            </button>
          ))}
        </div>

        {msg && (
          <div
            className={`mx-5 mt-3 px-4 py-2 rounded-xl text-xs font-bold border ${
              msg.kind === 'ok' ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : 'bg-rose-50 text-rose-800 border-rose-200'
            }`}
          >
            {msg.text}
          </div>
        )}

        {/* Manager Edit Panel */}
        {isManager && editOpen && (
          <form onSubmit={handleSave} className="mx-5 mt-3 p-4 rounded-2xl bg-amber-50/70 border border-amber-200 space-y-3 print:hidden">
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  {isEn ? 'Summer Timing' : 'गर्मी का समय'}
                </label>
                <input
                  type="text"
                  value={draft.summerTiming}
                  onChange={(e) => setDraft({ ...draft, summerTiming: e.target.value })}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold bg-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  {isEn ? 'Winter Timing' : 'सर्दी का समय'}
                </label>
                <input
                  type="text"
                  value={draft.winterTiming}
                  onChange={(e) => setDraft({ ...draft, winterTiming: e.target.value })}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold bg-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  {isEn ? 'Fee Due Day (of month)' : 'फीस की अंतिम तारीख़'}
                </label>
                <input
                  type="text"
                  value={draft.feeDueDay}
                  onChange={(e) => setDraft({ ...draft, feeDueDay: e.target.value })}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold bg-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  {isEn ? 'TC Notice (days)' : 'TC सूचना (दिन)'}
                </label>
                <input
                  type="text"
                  value={draft.tcNoticeDays}
                  onChange={(e) => setDraft({ ...draft, tcNoticeDays: e.target.value })}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold bg-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  {isEn ? 'Transport Notice (days)' : 'वैन छोड़ने की सूचना (दिन)'}
                </label>
                <input
                  type="text"
                  value={draft.transportNoticeDays}
                  onChange={(e) => setDraft({ ...draft, transportNoticeDays: e.target.value })}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold bg-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  {isEn ? 'Min Attendance (%)' : 'न्यूनतम उपस्थिति (%)'}
                </label>
                <input
                  type="text"
                  value={draft.minAttendancePct}
                  onChange={(e) => setDraft({ ...draft, minAttendancePct: e.target.value })}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold bg-white"
                />
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-700 mb-1">
                {isEn ? 'Additional School Notice (Optional)' : 'अतिरिक्त विद्यालय नियम / सूचना (वैकल्पिक)'}
              </label>
              <textarea
                rows={2}
                value={isEn ? draft.customNotesEn : draft.customNotesHi}
                onChange={(e) =>
                  setDraft(
                    isEn
                      ? { ...draft, customNotesEn: e.target.value }
                      : { ...draft, customNotesHi: e.target.value }
                  )
                }
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs bg-white"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditOpen(false)}
                className="px-3 py-1.5 rounded-lg text-xs font-bold text-slate-600 cursor-pointer"
              >
                {isEn ? 'Cancel' : 'रद्द करें'}
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold cursor-pointer"
              >
                {saving ? (isEn ? 'Saving...' : 'सेव हो रहा है...') : (isEn ? 'Save Rules' : 'नियम सेव करें')}
              </button>
            </div>
          </form>
        )}

        {/* Body */}
        <div className="p-5 overflow-y-auto flex-1 space-y-4 text-slate-800 text-xs sm:text-sm leading-relaxed">
          {tab === 'parents' && (
            <div className="space-y-4">
              {/* Quick timing highlight bar */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="p-3 rounded-xl bg-indigo-50 border border-indigo-200">
                  <div className="text-[11px] font-bold text-indigo-700">{isEn ? 'Summer Timing' : 'गर्मी का समय'}</div>
                  <div className="text-xs font-extrabold text-indigo-950 mt-0.5">{rules.summerTiming}</div>
                </div>
                <div className="p-3 rounded-xl bg-blue-50 border border-blue-200">
                  <div className="text-[11px] font-bold text-blue-700">{isEn ? 'Winter Timing' : 'सर्दी का समय'}</div>
                  <div className="text-xs font-extrabold text-blue-950 mt-0.5">{rules.winterTiming}</div>
                </div>
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200">
                  <div className="text-[11px] font-bold text-amber-800">{isEn ? 'Fee Due Date' : 'फीस अंतिम तिथि'}</div>
                  <div className="text-xs font-extrabold text-amber-950 mt-0.5">
                    {isEn ? `${rules.feeDueDay}th of every month` : `प्रत्येक माह की ${rules.feeDueDay} तारीख़`}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200">
                  <div className="text-[11px] font-bold text-emerald-800">{isEn ? 'Min Attendance' : 'न्यूनतम उपस्थिति'}</div>
                  <div className="text-xs font-extrabold text-emerald-950 mt-0.5">{rules.minAttendancePct}% {isEn ? 'Mandatory' : 'अनिवार्य'}</div>
                </div>
              </div>

              {(isEn
                ? [
                    {
                      title: '1. School Timing & Attendance',
                      items: [
                        'Students must reach school at least 10 minutes before assembly.',
                        `A minimum of ${rules.minAttendancePct}% attendance is mandatory for promotion.`,
                        'Latecomers will be allowed only with valid reason and parent confirmation.',
                      ],
                    },
                    {
                      title: '2. Uniform & Hygiene',
                      items: [
                        'Clean, complete school uniform, polished shoes, and ID card are compulsory daily.',
                        'Parents must ensure neatly trimmed nails, clean hair, and proper hygiene.',
                        'Expensive jewelry, toys, or cash must not be sent; the school is not responsible for loss.',
                      ],
                    },
                    {
                      title: '3. Leave & Gate Pass Safety',
                      items: [
                        'Written application or advance notice to the school office is required for leave. Medical certificate is mandatory for illness exceeding 3 days.',
                        'During school hours, students are released only after Gate Pass / OTP verification to parents or authorized guardians.',
                      ],
                    },
                    {
                      title: '4. Fee & Withdrawal (TC) Rules',
                      items: [
                        `Monthly fees must be paid by the ${rules.feeDueDay}th of every month via school office or online UPI.`,
                        'Digital fee receipts are available inside the School App — please retain them safely.',
                        'Admission/annual/monthly fees once paid are non-refundable.',
                        `For Transfer Certificate (TC), clear all dues and give ${rules.tcNoticeDays} days prior written notice.`,
                      ],
                    },
                    {
                      title: '5. School Van / Transport Rules',
                      items: [
                        'Students must be ready at their designated stop at least 5 minutes before van arrival.',
                        'Parents can view live van location inside the School App. Network/GPS delays may occasionally occur.',
                        `${rules.transportNoticeDays} days prior notice is required to discontinue or change transport route.`,
                      ],
                    },
                    {
                      title: '6. School App, Homework & PTM',
                      items: [
                        'Keep your 4-digit MPIN confidential. Contact the school office to update a changed mobile number or reset MPIN.',
                        'Check daily attendance, homework, behavior reports, and notices regularly in the app.',
                        'Attending scheduled PTMs is essential to review your child’s progress and teacher feedback.',
                      ],
                    },
                    {
                      title: '7. Discipline & Prohibited Items',
                      items: [
                        'Polite and disciplined conduct towards teachers, staff, and classmates is expected.',
                        'Mobile phones, smartwatches, sharp objects, or any objectionable items are strictly prohibited.',
                        'Any damage to school property must be compensated by the parent/guardian.',
                      ],
                    },
                  ]
                : [
                    {
                      title: '1. विद्यालय समय एवं उपस्थिति',
                      items: [
                        'छात्र प्रतिदिन समय से कम से कम 10 मिनट पूर्व विद्यालय पहुँचें।',
                        `प्रत्येक छात्र की न्यूनतम ${rules.minAttendancePct}% उपस्थिति अनिवार्य है।`,
                        'देर से आने वाले छात्र को केवल वैध कारण और अभिभावक की सूचना पर ही प्रवेश मिलेगा।',
                      ],
                    },
                    {
                      title: '2. विद्यालय यूनिफ़ॉर्म व स्वच्छता',
                      items: [
                        'प्रतिदिन साफ़, पूरी निर्धारित यूनिफ़ॉर्म, पॉलिश किए जूते व आई-कार्ड पहनना अनिवार्य है।',
                        'बच्चों के बाल, नाखून और व्यक्तिगत स्वच्छता पर अभिभावक विशेष ध्यान दें।',
                        'कीमती आभूषण, खिलौना या महँगी वस्तु भेजना मना है; गुम होने पर विद्यालय उत्तरदायी नहीं होगा।',
                      ],
                    },
                    {
                      title: '3. छुट्टी व गेट पास सुरक्षा नियम',
                      items: [
                        'सामान्य अवकाश हेतु पहले से लिखित आवेदन या स्कूल ऑफिस में सूचना आवश्यक है। 3 दिन से अधिक बीमारी पर मेडिकल सर्टिफिकेट अनिवार्य होगा।',
                        'सुरक्षा के लिए विद्यालय समय में केवल अधिकृत अभिभावक को ही गेट पास / OTP सत्यापन के बाद बच्चा सौंपा जाएगा।',
                      ],
                    },
                    {
                      title: '4. शुल्क (फीस) व TC नियम',
                      items: [
                        `मासिक शुल्क प्रत्येक माह की ${rules.feeDueDay} तारीख़ तक विद्यालय ऑफिस या ऑनलाइन UPI से जमा करना अनिवार्य है।`,
                        'डिजिटल फीस रसीद स्कूल ऐप में उपलब्ध रहेगी — कृपया रसीद सुरक्षित रखें।',
                        'एक बार जमा की गई प्रवेश/वार्षिक/मासिक फीस किसी भी स्थिति में वापस (Refund) नहीं होगी।',
                        `TC (नाम कटवाने) हेतु सभी बकाया जमा करना व ${rules.tcNoticeDays} दिन पूर्व लिखित सूचना देना अनिवार्य है।`,
                      ],
                    },
                    {
                      title: '5. स्कूल वैन / ट्रांसपोर्ट नियम',
                      items: [
                        'छात्र निर्धारित स्टॉप पर वैन आने से 5 मिनट पूर्व तैयार रहें।',
                        'लाइव लोकेशन स्कूल ऐप पर देख सकते हैं; नेटवर्क या GPS के कारण कभी-कभी थोड़ी देरी हो सकती है।',
                        `ट्रांसपोर्ट सेवा छोड़ने या रूट बदलने हेतु ${rules.transportNoticeDays} दिन पूर्व लिखित सूचना आवश्यक है।`,
                      ],
                    },
                    {
                      title: '6. स्कूल ऐप, होमवर्क व PTM',
                      items: [
                        'अपना 4-अंक MPIN किसी से साझा न करें। मोबाइल नंबर बदलने या MPIN रीसेट के लिए स्कूल ऑफिस से संपर्क करें।',
                        'प्रतिदिन स्कूल ऐप पर अटेंडेंस, होमवर्क, व्यवहार रिपोर्ट और नोटिस अवश्य देखें।',
                        'PTM (अभिभावक-शिक्षक बैठक) में उपस्थिति आवश्यक है; आप ऐप में अपना RSVP व टीचर फ़ीडबैक देख सकते हैं।',
                      ],
                    },
                    {
                      title: '7. अनुशासन व निषिद्ध वस्तुएँ',
                      items: [
                        'शिक्षकों, कर्मचारियों और सहपाठियों के प्रति शिष्ट एवं अनुशासित व्यवहार अनिवार्य है।',
                        'विद्यालय में मोबाइल फ़ोन, स्मार्टवॉच, तेज़/नुकीली वस्तुएँ या कोई आपत्तिजनक सामग्री लाना सख़्त मना है।',
                        'विद्यालय संपत्ति को नुकसान पहुँचाने पर क्षतिपूर्ति अभिभावक द्वारा देय होगी।',
                      ],
                    },
                  ]
              ).map((sec) => (
                <section key={sec.title} className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200">
                  <h3 className="font-extrabold text-[#0c2340] text-sm mb-1.5">{sec.title}</h3>
                  <ul className="list-disc pl-5 space-y-1 text-slate-700 text-xs sm:text-[13px]">
                    {sec.items.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </section>
              ))}

              {(isEn ? rules.customNotesEn || rules.customNotesHi : rules.customNotesHi || rules.customNotesEn) && (
                <section className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200">
                  <h3 className="font-extrabold text-amber-900 text-sm mb-1">
                    {isEn ? 'Additional School Guidelines' : 'अतिरिक्त विद्यालय सूचना'}
                  </h3>
                  <p className="text-xs text-amber-950 whitespace-pre-line">
                    {isEn ? rules.customNotesEn || rules.customNotesHi : rules.customNotesHi || rules.customNotesEn}
                  </p>
                </section>
              )}
            </div>
          )}

          {tab === 'staff' && (
            <div className="space-y-3">
              {(isEn
                ? [
                    {
                      title: 'Teachers & Academic Staff',
                      items: [
                        'Keep login passwords and MPIN strictly private; never share with students or unauthorized persons.',
                        'Mark attendance, homework, behavior remarks, PTM notes, and exam marks accurately and on time.',
                        'Use student data and parent phone numbers strictly for official school duties.',
                        'Always log out after using shared devices or school computers.',
                      ],
                    },
                    {
                      title: 'Manager & Administration',
                      items: [
                        'Maintain regular CSV/ZIP data backups of students, fees, and staff records.',
                        'Immediately deactivate or remove login accounts of staff leaving the school.',
                        'Reset Parent MPIN only after confirming identity of the registered guardian.',
                      ],
                    },
                    {
                      title: 'Drivers & Gatekeepers',
                      items: [
                        'Drivers must NEVER use their phone while driving — start GPS tracking before departure.',
                        'Gatekeepers must verify valid Gate Pass OTP/QR before releasing any student during school hours.',
                      ],
                    },
                    {
                      title: 'Staff Handover & Exit Rule (All Teachers & Office Staff)',
                      items: [
                        'If any teacher or clerk leaves the school, 2 mandatory steps must be completed at exit:',
                        '1. Their school login, password, MPIN, and portal access are IMMEDIATELY deactivated (while keeping all past attendance, payroll & fee audit history intact).',
                        '2. A proper Transfer Log must be prepared and signed after handing over all pending copies, registers, fee records, and school data.',
                      ],
                    },
                  ]
                : [
                    {
                      title: 'शिक्षक एवं शैक्षणिक स्टाफ',
                      items: [
                        'अपना लॉगिन पासवर्ड और MPIN पूरी तरह निजी रखें — किसी छात्र या अन्य व्यक्ति को कभी न दें।',
                        'अटेंडेंस, होमवर्क, व्यवहार टिप्पणी, PTM नोट्स और परीक्षा अंक समय पर व सही दर्ज करें।',
                        'छात्रों के डेटा और अभिभावकों के मोबाइल नंबर का उपयोग केवल विद्यालय कार्य के लिए ही करें।',
                        'साझा कंप्यूटर या फ़ोन पर काम के बाद पोर्टल से Log Out अवश्य करें।',
                      ],
                    },
                    {
                      title: 'प्रबंधक / प्रधानाचार्य (Manager)',
                      items: [
                        'छात्र, फीस और स्टाफ डेटा का समय-समय पर ZIP/CSV बैकअप डाउनलोड करके सुरक्षित रखें।',
                        'स्कूल छोड़ने वाले किसी भी स्टाफ का लॉगिन खाता तुरंत निष्क्रिय (Deactivate) कर दें — Delete करने के बजाय Deactivate करें ताकि पुराना हिसाब सुरक्षित रहे।',
                        'Parent MPIN रीसेट केवल पंजीकृत अभिभावक की पहचान पुष्टि के बाद ही करें।',
                      ],
                    },
                    {
                      title: 'वैन ड्राइवर एवं गार्ड (Security)',
                      items: [
                        'ड्राइवर गाड़ी चलाते समय फ़ोन हाथ में न लें — यात्रा शुरू करने से पहले GPS ट्रैकिंग चालू करें।',
                        'गार्ड/गेटकीपर बिना वैध Gate Pass OTP / QR सत्यापन के किसी भी छात्र को गेट से बाहर न जाने दें।',
                      ],
                    },
                    {
                      title: 'स्टाफ हैंडओवर व स्कूल छोड़ने का नियम (Staff Handover & Exit Rule)',
                      items: [
                        'अगर कोई भी टीचर या क्लर्क स्कूल छोड़ता है, तो एग्ज़िट के वक्त ये 2 काम अनिवार्य हैं:',
                        '1. उनका स्कूल लॉगिन, पासवर्ड, MPIN और पोर्टल एक्सेस तुरंत बंद (Deactivate) किया जाएगा (पुराना सारा रिकॉर्ड सुरक्षित रखते हुए)।',
                        '2. पेंडिंग कॉपियों, फ़ीस रिकॉर्ड और स्कूल डेटा का सही Transfer Log बनाकर नए ज़िम्मेदार स्टाफ या ऑफिस को हैंडओवर करना होगा।',
                      ],
                    },
                  ]
              ).map((sec) => (
                <section key={sec.title} className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200">
                  <h3 className="font-extrabold text-[#0c2340] text-sm mb-1.5">{sec.title}</h3>
                  <ul className="list-disc pl-5 space-y-1 text-slate-700 text-xs sm:text-[13px]">
                    {sec.items.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          )}

          {tab === 'terms' && (
            <div className="space-y-3">
              {(isEn
                ? [
                    {
                      title: 'Data Privacy & Protection',
                      items: [
                        'This portal stores student name, class, DOB, parent mobile number, attendance, fee receipts, and academic progress strictly for school management.',
                        'Location access is used only during live school van tracking (Drivers) and campus staff attendance.',
                        'Data is isolated per school, encrypted in transit, and is never sold to third parties.',
                      ],
                    },
                    {
                      title: 'Account & Security Rules',
                      items: [
                        '5 consecutive wrong password/MPIN attempts temporarily lock the account for 15 minutes.',
                        'Any attempt to misuse the portal, access another school/user’s records, or tamper with system security will result in immediate account suspension.',
                      ],
                    },
                    {
                      title: 'Support & Data Correction / Deletion',
                      items: [
                        `For record corrections, MPIN reset, or data removal requests, please contact the ${schoolCfg.schoolDisplayName} office${schoolCfg.schoolPhone ? ` (${schoolCfg.schoolPhone})` : ''}.`,
                      ],
                    },
                  ]
                : [
                    {
                      title: 'डेटा गोपनीयता व सुरक्षा (Privacy Policy)',
                      items: [
                        'यह पोर्टल छात्र का नाम, कक्षा, जन्मतिथि, अभिभावक मोबाइल, अटेंडेंस, फीस रसीद व पढ़ाई प्रगति केवल विद्यालय संचालन हेतु सुरक्षित रखता है।',
                        'लोकेशन अनुमति केवल ड्राइवर की लाइव वैन GPS ट्रैकिंग और स्टाफ हाजिरी के लिए उपयोग होती है।',
                        'हर स्कूल का डेटा पूरी तरह अलग व सुरक्षित रहता है और किसी तीसरे पक्ष को बेचा नहीं जाता।',
                      ],
                    },
                    {
                      title: 'खाता सुरक्षा व सही उपयोग',
                      items: [
                        'लगातार 5 बार गलत पासवर्ड या MPIN डालने पर खाता सुरक्षा हेतु 15 मिनट के लिए लॉक हो जाता है।',
                        'किसी अन्य व्यक्ति/स्कूल का डेटा देखने या सिस्टम से किसी प्रकार की छेड़छाड़ की कोशिश करने पर खाता तुरंत बंद कर दिया जाएगा।',
                      ],
                    },
                    {
                      title: 'सहायता व डेटा सुधार / हटाने का अनुरोध',
                      items: [
                        `किसी भी जानकारी में सुधार, MPIN रीसेट या डेटा हटाने के अनुरोध के लिए कृपया ${schoolCfg.schoolDisplayName} ऑफिस${schoolCfg.schoolPhone ? ` (${schoolCfg.schoolPhone})` : ''} से संपर्क करें।`,
                      ],
                    },
                  ]
              ).map((sec) => (
                <section key={sec.title} className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200">
                  <h3 className="font-extrabold text-[#0c2340] text-sm mb-1.5">{sec.title}</h3>
                  <ul className="list-disc pl-5 space-y-1 text-slate-700 text-xs sm:text-[13px]">
                    {sec.items.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-between text-[11px] text-slate-500 print:hidden">
          <span>
            {schoolCfg.schoolDisplayName}
            {schoolCfg.schoolPhone ? ` · ${schoolCfg.schoolPhone}` : ''}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-xl bg-[#0c2340] text-white font-bold text-xs cursor-pointer"
          >
            {isEn ? 'Close' : 'बंद करें'}
          </button>
        </div>
      </div>
    </div>
  );
};
