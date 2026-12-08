import {
  AcademicsConfigSnapshot,
  FlnAssessmentRecord,
  FlnClassGroup,
  FlnPracticeLogRecord,
  FlnProgressSnapshot,
  FlnSkillKey,
  FlnSpotCheckRecord,
  FlnSupportLevel,
  FlnWeeklyBehaviorRecord,
  HomeworkTrackerRecord,
  Student,
  StudentBehaviorRecord,
} from '../types';
import { getAppsScriptUrl } from './busTrackingService';
import { normalizeClassToken } from './classPerformanceReportHelper';
import { getStaffAuthHeaders } from './feeRecoveryHelper';
import { directGetFromSheet, dualSyncWriteToSheet } from './sheetDirectSync';

export const FLN_PROGRESS_STORAGE_KEY = 'evs_fln_progress_snapshot_v1';

export const EMPTY_FLN_SNAPSHOT: FlnProgressSnapshot = {
  assessments: [],
  practiceLogs: [],
  weeklyBehaviors: [],
  spotChecks: [],
};

export interface FlnSkillRubricItem {
  key: FlnSkillKey;
  labelHi: string;
  labelEn: string;
  benchmarkHi: string;
  checkPromptHi: string;
}

export interface FlnClassGroupMeta {
  key: FlnClassGroup;
  labelHi: string;
  classesHint: string;
  rubrics: Record<FlnSkillKey, FlnSkillRubricItem>;
}

export const FLN_SKILL_ORDER: FlnSkillKey[] = ['reading', 'writing', 'maths', 'speaking'];

export const FLN_LEVEL_META: Record<
  FlnSupportLevel,
  {
    key: FlnSupportLevel;
    score: number;
    shortHi: string;
    labelHi: string;
    descHi: string;
    badgeClass: string;
    activeBtnClass: string;
    icon: string;
  }
> = {
  not_assessed: {
    key: 'not_assessed',
    score: 0,
    shortHi: 'जाँच बाकी',
    labelHi: 'अभी जाँचना बाकी',
    descHi: 'अनुपस्थित या जाँच शेष (अनुमान से अंक नहीं)',
    badgeClass: 'bg-slate-100 text-slate-700 border-slate-300',
    activeBtnClass: 'bg-slate-700 text-white border-slate-700',
    icon: 'fa-clock',
  },
  group_3: {
    key: 'group_3',
    score: 1,
    shortHi: 'समूह 3',
    labelHi: 'समूह 3 · अतिरिक्त सहायता',
    descHi: 'बुनियादी कौशल में लगातार सहायता व छोटे समूह की ज़रूरत',
    badgeClass: 'bg-rose-50 text-rose-800 border-rose-300',
    activeBtnClass: 'bg-rose-600 text-white border-rose-600',
    icon: 'fa-hand-holding-heart',
  },
  group_2: {
    key: 'group_2',
    score: 2,
    shortHi: 'समूह 2',
    labelHi: 'समूह 2 · संकेत के साथ',
    descHi: 'उदाहरण या हल्का संकेत मिलने पर काम कर लेता है',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-300',
    activeBtnClass: 'bg-amber-500 text-white border-amber-500',
    icon: 'fa-lightbulb',
  },
  group_1: {
    key: 'group_1',
    score: 3,
    shortHi: 'समूह 1',
    labelHi: 'समूह 1 · स्वतंत्र अभ्यास',
    descHi: 'अपनी कक्षा के स्तर का काम अधिकांशतः स्वयं कर लेता है',
    badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-300',
    activeBtnClass: 'bg-emerald-600 text-white border-emerald-600',
    icon: 'fa-circle-check',
  },
  group_1_plus: {
    key: 'group_1_plus',
    score: 4,
    shortHi: 'समूह 1+',
    labelHi: 'समूह 1+ · उत्कृष्ट विस्तार',
    descHi: 'कक्षा-स्तर पूर्ण + तेज़ गति, अनदेखे सवाल व अगली चुनौती',
    badgeClass: 'bg-indigo-50 text-indigo-800 border-indigo-300',
    activeBtnClass: 'bg-indigo-600 text-white border-indigo-600',
    icon: 'fa-award',
  },
};

export const FLN_CLASS_GROUP_RUBRICS: Record<FlnClassGroup, FlnClassGroupMeta> = {
  pre_primary: {
    key: 'pre_primary',
    labelHi: 'Pre-Primary (Play / Nursery / LKG / UKG)',
    classesHint: 'Play, PN, Nursery, M1, LKG, M2, UKG, M3',
    rubrics: {
      reading: {
        key: 'reading',
        labelHi: 'पढ़ना व पहचान',
        labelEn: 'Reading',
        benchmarkHi: 'चित्र/अक्षर पहचान, ध्वनि और 2-अक्षर वाले परिचित शब्द',
        checkPromptHi: '3 चित्र + 4 अक्षर + 2 सरल शब्द दिखाकर पहचान करवाएँ',
      },
      writing: {
        key: 'writing',
        labelHi: 'लिखना व पकड़',
        labelEn: 'Writing',
        benchmarkHi: 'सीधी/टेढ़ी रेखाएँ, पेंसिल पकड़ और अक्षर/आकार की कोशिश',
        checkPromptHi: 'बिना हाथ पकड़े 3 रेखाएँ व 2 अक्षर लिखने को कहें',
      },
      maths: {
        key: 'maths',
        labelHi: 'गिनती व आकार',
        labelEn: 'Maths',
        benchmarkHi: '1–50 गिनती, वस्तु-संख्या मिलान व छोटा-बड़ा/आकार पहचान',
        checkPromptHi: 'कंकड़/पेंसिल गिनकर सही संख्या से मिलान करवाएँ',
      },
      speaking: {
        key: 'speaking',
        labelHi: 'बोलना व सुनना',
        labelEn: 'Speaking',
        benchmarkHi: 'छोटे निर्देश समझना और अपना नाम/परिचय साफ बोलना',
        checkPromptHi: '2 सरल निर्देश दें ("किताब उठाओ") व नाम/रंग पूछें',
      },
    },
  },
  class_1_2: {
    key: 'class_1_2',
    labelHi: 'प्राथमिक आधार (कक्षा 1 – 2)',
    classesHint: 'Class 1, Class 2',
    rubrics: {
      reading: {
        key: 'reading',
        labelHi: 'पढ़ना',
        labelEn: 'Reading',
        benchmarkHi: 'मात्रा वाले सरल शब्द और 3–4 शब्दों के छोटे वाक्य पढ़ना',
        checkPromptHi: '5 सरल शब्द व 2 छोटे वाक्य पढ़वाकर देखें',
      },
      writing: {
        key: 'writing',
        labelHi: 'लिखना व श्रुतलेख',
        labelEn: 'Writing',
        benchmarkHi: 'सुनकर शब्द लिखना (श्रुतलेख) व 2–3 छोटे वाक्य बनाना',
        checkPromptHi: '4 शब्द बोलकर लिखवाएँ (बिना बोर्ड से नकल किए)',
      },
      maths: {
        key: 'maths',
        labelHi: 'गणित व संक्रियाएँ',
        labelEn: 'Maths',
        benchmarkHi: '1–100 संख्या पहचान और जोड़-घटाव (बिना हासिल/हासिल सहित)',
        checkPromptHi: '2 संख्या पहचान + 2 जोड़ + 2 घटाव के छोटे सवाल दें',
      },
      speaking: {
        key: 'speaking',
        labelHi: 'बोलना व परिचय',
        labelEn: 'Speaking',
        benchmarkHi: '"यह...", "वह..." जैसे पूरे वाक्य बोलना व परिचय देना',
        checkPromptHi: 'चित्र दिखाकर 2 पूरे वाक्य बोलने को कहें',
      },
    },
  },
  class_3_5: {
    key: 'class_3_5',
    labelHi: 'बुनियादी दक्षता (कक्षा 3 – 5)',
    classesHint: 'Class 3, Class 4, Class 5',
    rubrics: {
      reading: {
        key: 'reading',
        labelHi: 'पढ़ना व अर्थ समझ',
        labelEn: 'Reading',
        benchmarkHi: 'छोटा अनुच्छेद प्रवाह से पढ़ना और पढ़कर अर्थ/जवाब बताना',
        checkPromptHi: '4–5 लाइन का अनुच्छेद पढ़वाकर 2 आसान प्रश्न पूछें',
      },
      writing: {
        key: 'writing',
        labelHi: 'स्वयं लिखना',
        labelEn: 'Writing',
        benchmarkHi: 'बिना बोर्ड देख कर 4–5 वाक्य / छोटा अनुच्छेद सही मात्रा से लिखना',
        checkPromptHi: 'किसी परिचित विषय पर अपने मन से 4 वाक्य लिखवाएँ',
      },
      maths: {
        key: 'maths',
        labelHi: 'गणना व शब्द-प्रश्न',
        labelEn: 'Maths',
        benchmarkHi: 'पहाड़े, गुणा-भाग और 1–2 लाइन वाले इबारती (शब्द) सवाल',
        checkPromptHi: '1 हासिल जोड़/घटाव + 1 गुणा/भाग + 1 शब्द-सवाल हल करवाएँ',
      },
      speaking: {
        key: 'speaking',
        labelHi: 'संवाद व व्याकरण',
        labelEn: 'Speaking',
        benchmarkHi: 'रोज़मर्रा की बातचीत, 3–5 वाक्य व छोटी कहानी सुनाना',
        checkPromptHi: 'घर/स्कूल पर 4 वाक्य या 30 सेकंड की छोटी बात सुनें',
      },
    },
  },
  class_6_8: {
    key: 'class_6_8',
    labelHi: 'उच्च प्राथमिक (कक्षा 6 – 8)',
    classesHint: 'Class 6, Class 7, Class 8',
    rubrics: {
      reading: {
        key: 'reading',
        labelHi: 'पाठ समझ व विश्लेषण',
        labelEn: 'Reading',
        benchmarkHi: 'पाठ/अनुच्छेद पढ़कर मुख्य भाव व प्रश्नों के सटीक उत्तर देना',
        checkPromptHi: 'पाठ का 1 पैरा पढ़वाकर मुख्य विचार और 2 प्रश्न पूछें',
      },
      writing: {
        key: 'writing',
        labelHi: 'रचनात्मक व सार लेखन',
        labelEn: 'Writing',
        benchmarkHi: 'अपने शब्दों में उत्तर, सार, विचार या आवेदन शुद्ध रूप से लिखना',
        checkPromptHi: 'बिना किताब देख कर 6–8 पंक्तियों का सार या उत्तर लिखवाएँ',
      },
      maths: {
        key: 'maths',
        labelHi: 'कक्षा-स्तर समस्या समाधान',
        labelEn: 'Maths',
        benchmarkHi: 'भिन्न, दशमलव, प्रतिशत, अनुपात व समस्या-समाधान सवाल',
        checkPromptHi: 'भिन्न/दशमलव या प्रतिशत का 1 व्यावहारिक सवाल हल करवाएँ',
      },
      speaking: {
        key: 'speaking',
        labelHi: 'तर्क व प्रस्तुति',
        labelEn: 'Speaking',
        benchmarkHi: 'विषय समझाना, सही प्रश्न पूछना व आत्मविश्वास से प्रस्तुति देना',
        checkPromptHi: 'पढ़े हुए विषय के 3 मुख्य बिंदु मौखिक रूप से समझाने को कहें',
      },
    },
  },
};

export const FLN_MICRO_GAPS: Array<{
  id: string;
  skill: FlnSkillKey;
  labelHi: string;
}> = [
  { id: 'letter_sound_gap', skill: 'reading', labelHi: 'अक्षर / ध्वनि पहचान में अटकता है' },
  { id: 'matra_blend_gap', skill: 'reading', labelHi: 'मात्रा या शब्द जोड़ने में अटकता है' },
  { id: 'slow_fluency_gap', skill: 'reading', labelHi: 'अटक-अटक कर पढ़ता है (प्रवाह कम)' },
  { id: 'comprehension_gap', skill: 'reading', labelHi: 'पढ़ लेता है पर अर्थ नहीं समझ पाता' },
  { id: 'pencil_shape_gap', skill: 'writing', labelHi: 'रेखाओं व अक्षर बनावट में सुधार चाहिए' },
  { id: 'copy_dependent_gap', skill: 'writing', labelHi: 'बोर्ड देख कर लिखता है, स्वयं नहीं' },
  { id: 'spelling_matra_write_gap', skill: 'writing', labelHi: 'श्रुतलेख व मात्रा लिखने में गलती' },
  { id: 'number_recognition_gap', skill: 'maths', labelHi: 'संख्या पहचान / स्थानीय मान कमज़ोर' },
  { id: 'carry_borrow_gap', skill: 'maths', labelHi: 'हासिल-उधार (Carry/Borrow) में गलती' },
  { id: 'tables_mul_div_gap', skill: 'maths', labelHi: 'पहाड़े व गुणा-भाग में अटकता है' },
  { id: 'word_problem_gap', skill: 'maths', labelHi: 'इबारती/शब्द-सवाल समझ नहीं पाता' },
  { id: 'speaking_hesitation_gap', skill: 'speaking', labelHi: 'बोलने में झिझक / पूरे वाक्य नहीं बनाता' },
];

export const FLN_STRETCH_GOALS: Array<{ id: string; labelHi: string }> = [
  { id: 'zero_error_fluency', labelHi: 'शून्य गलती व तेज़ प्रवाह (Fluency)' },
  { id: 'unseen_comprehension', labelHi: 'अनदेखा अनुच्छेद व तर्क प्रश्न' },
  { id: 'next_grade_bridge', labelHi: 'अगली कक्षा स्तर की चुनौती' },
  { id: 'mental_maths_speed', labelHi: 'मानसिक गणित (Mental Maths) व पहेली' },
  { id: 'creative_writing', labelHi: 'अपने शब्दों में कहानी / सार लेखन' },
  { id: 'peer_buddy_leader', labelHi: 'Peer Buddy (साथी मददगार भूमिका)' },
];

export const FLN_FIVE_BEHAVIOR_RULES = [
  { key: 'rulePunctual' as const, shortHi: '1. समय', labelHi: '1. समय पर आना व तैयार रहना' },
  { key: 'ruleCleanliness' as const, shortHi: '2. सफाई', labelHi: '2. साफ-सफाई व स्कूल संपत्ति देखभाल' },
  { key: 'ruleRespect' as const, shortHi: '3. सम्मान', labelHi: '3. दूसरों की सुनना व सम्मान से बोलना' },
  { key: 'ruleResponsibility' as const, shortHi: '4. जिम्मेदारी', labelHi: '4. क्लासवर्क / होमवर्क ज़िम्मेदारी' },
  { key: 'ruleSafety' as const, shortHi: '5. सुरक्षा', labelHi: '5. कक्षा व मैदान में सुरक्षित व्यवहार' },
];

export const FLN_RULE_RATING_META = {
  good: {
    labelHi: 'अच्छा',
    shortHi: '✓ अच्छा',
    icon: 'fa-check',
    btnClass: 'bg-emerald-50 border-emerald-300 text-emerald-800',
  },
  improved: {
    labelHi: 'सुधार',
    shortHi: '↑ सुधार',
    icon: 'fa-arrow-up',
    btnClass: 'bg-sky-50 border-sky-300 text-sky-800',
  },
  needs_attention: {
    labelHi: 'ध्यान',
    shortHi: '! ध्यान',
    icon: 'fa-triangle-exclamation',
    btnClass: 'bg-rose-50 border-rose-300 text-rose-800',
  },
} as const;

export function getIsoWeekInfo(dateYmd: string, offsetWeeks = 0): {
  weekKey: string;
  weekLabel: string;
  mondayYmd: string;
  sundayYmd: string;
} {
  const baseParts = String(dateYmd || '').split('-').map(Number);
  const d =
    baseParts.length === 3 && baseParts[0] > 2000
      ? new Date(Date.UTC(baseParts[0], baseParts[1] - 1, baseParts[2]))
      : new Date();
  d.setUTCDate(d.getUTCDate() + offsetWeeks * 7);

  // Compute Monday..Saturday/Sunday of that week
  const dayNum = d.getUTCDay() || 7;
  const monday = new Date(d);
  monday.setUTCDate(d.getUTCDate() - dayNum + 1);
  const saturday = new Date(monday);
  saturday.setUTCDate(monday.getUTCDate() + 5);

  // ISO week number (Thursday determines ISO year/week)
  const thursday = new Date(monday);
  thursday.setUTCDate(monday.getUTCDate() + 3);
  const isoYear = thursday.getUTCFullYear();
  const jan1 = new Date(Date.UTC(isoYear, 0, 1));
  const weekNo = Math.ceil(((thursday.getTime() - jan1.getTime()) / 86400000 + 1) / 7);
  const weekKey = `${isoYear}-W${String(weekNo).padStart(2, '0')}`;

  const fmt = (dt: Date) =>
    `${String(dt.getUTCDate()).padStart(2, '0')}/${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
  const mondayYmd = monday.toISOString().slice(0, 10);
  const sundayYmd = saturday.toISOString().slice(0, 10);
  const weekLabel = `सप्ताह ${weekNo} (${fmt(monday)} – ${fmt(saturday)})`;

  return { weekKey, weekLabel, mondayYmd, sundayYmd };
}

export interface FlnCycleOption {
  id: string;
  labelHi: string;
  shortLabel: string;
  isBaseline: boolean;
  order: number;
}

export function getFlnCyclesForSession(sessionId: string): FlnCycleOption[] {
  const s = String(sessionId || '2026-27').trim();
  const isNinetyDayPilot = s === '2026-27' || s.includes('90');
  if (isNinetyDayPilot) {
    return [
      { id: 'baseline', labelHi: 'Baseline · शुरुआती 5 दिन (दिसंबर 2026)', shortLabel: 'Baseline', isBaseline: true, order: 0 },
      { id: 'cycle_1', labelHi: '15-दिवसीय समीक्षा 1 (दिसंबर उत्तरार्ध)', shortLabel: 'चक्र 1 (15d)', isBaseline: false, order: 1 },
      { id: 'cycle_2', labelHi: '15-दिवसीय समीक्षा 2 (जनवरी पूर्वार्ध)', shortLabel: 'चक्र 2 (30d)', isBaseline: false, order: 2 },
      { id: 'cycle_3', labelHi: '15-दिवसीय समीक्षा 3 (जनवरी उत्तरार्ध)', shortLabel: 'चक्र 3 (45d)', isBaseline: false, order: 3 },
      { id: 'cycle_4', labelHi: '15-दिवसीय समीक्षा 4 (फरवरी पूर्वार्ध)', shortLabel: 'चक्र 4 (60d)', isBaseline: false, order: 4 },
      { id: 'cycle_5', labelHi: '15-दिवसीय समीक्षा 5 (फरवरी मध्य)', shortLabel: 'चक्र 5 (75d)', isBaseline: false, order: 5 },
      { id: 'endline', labelHi: 'Endline · अंतिम 90-दिन मूल्यांकन (फरवरी अंत)', shortLabel: 'Endline (90d)', isBaseline: false, order: 6 },
    ];
  }
  const cycles: FlnCycleOption[] = [
    { id: 'baseline', labelHi: 'सत्र शुरुआत Baseline (अप्रैल)', shortLabel: 'Baseline', isBaseline: true, order: 0 },
  ];
  const monthNames = [
    'अप्रैल-उत्तरार्ध',
    'मई',
    'जुलाई-1',
    'जुलाई-2',
    'अगस्त-1',
    'अगस्त-2',
    'सितंबर-1',
    'सितंबर-2 (तिमाही)',
    'अक्टूबर-1',
    'अक्टूबर-2',
    'नवंबर-1',
    'नवंबर-2',
    'दिसंबर (छमाही)',
    'जनवरी-1',
    'जनवरी-2',
    'फरवरी',
  ];
  monthNames.forEach((m, idx) => {
    cycles.push({
      id: `cycle_${idx + 1}`,
      labelHi: `चक्र ${idx + 1} · ${m}`,
      shortLabel: `चक्र ${idx + 1}`,
      isBaseline: false,
      order: idx + 1,
    });
  });
  cycles.push({
    id: 'endline',
    labelHi: 'वार्षिक Endline मूल्यांकन (मार्च)',
    shortLabel: 'Endline',
    isBaseline: false,
    order: 99,
  });
  return cycles;
}

export function resolveFlnClassGroup(rawClass: string): FlnClassGroup {
  const norm = normalizeClassToken(rawClass);
  if (
    !norm ||
    norm.includes('play') ||
    norm.includes('pn') ||
    norm.includes('pre') ||
    norm.includes('nur') ||
    norm.includes('lkg') ||
    norm.includes('ukg') ||
    norm === 'm1' ||
    norm === 'm2' ||
    norm === 'm3'
  ) {
    return 'pre_primary';
  }
  const numMatch = norm.match(/\d+/);
  const num = numMatch ? parseInt(numMatch[0], 10) : 0;
  if (num >= 1 && num <= 2) return 'class_1_2';
  if (num >= 3 && num <= 5) return 'class_3_5';
  if (num >= 6) return 'class_6_8';
  return 'pre_primary';
}

export interface TeacherFlnScope {
  isManager: boolean;
  isClassTeacher: boolean;
  isSubjectTeacher: boolean;
  assignedClassTokens: string[];
  assignedSubjects: string[];
  allowedSkills: FlnSkillKey[]; // If only Maths subject teacher -> ['maths'] etc.
  roleSummaryHi: string;
}

export function resolveTeacherFlnScope(params: {
  isManager: boolean;
  teacherId?: string;
  teacherName?: string;
  assignedClass?: string;
  assignedSubjects?: string;
  academicsConfig?: AcademicsConfigSnapshot;
}): TeacherFlnScope {
  if (params.isManager) {
    return {
      isManager: true,
      isClassTeacher: true,
      isSubjectTeacher: true,
      assignedClassTokens: [],
      assignedSubjects: [],
      allowedSkills: [...FLN_SKILL_ORDER],
      roleSummaryHi: 'प्रबंधक / प्रिंसिपल (पूर्ण स्कूल व Spot Check)',
    };
  }

  const tid = String(params.teacherId || '').trim().toLowerCase();
  const tname = String(params.teacherName || '').trim().toLowerCase();
  const classTokenSet = new Set<string>();
  const subjectSet = new Set<string>();
  let foundAsClassTeacher = false;
  let foundAsSubjectTeacher = false;

  if (params.assignedClass) {
    String(params.assignedClass)
      .split(/[,/|]+/)
      .map((c) => normalizeClassToken(c))
      .filter(Boolean)
      .forEach((tok) => {
        if (tok !== 'all') classTokenSet.add(tok);
      });
    if (classTokenSet.size > 0) foundAsClassTeacher = true;
  }

  if (params.assignedSubjects) {
    String(params.assignedSubjects)
      .split(/[,/|]+/)
      .map((s) => s.trim())
      .filter(Boolean)
      .forEach((s) => subjectSet.add(s));
  }

  // Inspect academicsConfig.sections for exact Class Teacher & Subject Teacher assignments
  const sections = Array.isArray(params.academicsConfig?.sections)
    ? params.academicsConfig!.sections
    : [];
  sections.forEach((sec) => {
    const ctId = String(sec.classTeacherId || '').trim().toLowerCase();
    const ctName = String(sec.classTeacherName || '').trim().toLowerCase();
    if ((tid && ctId === tid) || (tname && ctName === tname)) {
      foundAsClassTeacher = true;
      const tok = normalizeClassToken(sec.classKey);
      if (tok) classTokenSet.add(tok);
    }
    if (sec.subjectTeachers && typeof sec.subjectTeachers === 'object') {
      Object.entries(sec.subjectTeachers).forEach(([subjId, teacherRef]) => {
        const rId = String(teacherRef || '').trim().toLowerCase();
        if (tid && rId === tid) {
          foundAsSubjectTeacher = true;
          const tok = normalizeClassToken(sec.classKey);
          if (tok) classTokenSet.add(tok);
          const subjObj = (params.academicsConfig?.subjects || []).find((sb) => sb.id === subjId);
          if (subjObj?.name) subjectSet.add(subjObj.name);
          else if (subjId) subjectSet.add(subjId);
        }
      });
    }
  });

  const assignedSubjects = Array.from(subjectSet);
  const allowedSkillsSet = new Set<FlnSkillKey>();

  if (foundAsClassTeacher || assignedSubjects.length === 0) {
    FLN_SKILL_ORDER.forEach((k) => allowedSkillsSet.add(k));
  } else {
    assignedSubjects.forEach((s) => {
      const lower = s.toLowerCase();
      if (lower.includes('math') || lower.includes('गणित')) {
        allowedSkillsSet.add('maths');
      }
      if (
        lower.includes('hindi') ||
        lower.includes('हिन्दी') ||
        lower.includes('हिंदी') ||
        lower.includes('english') ||
        lower.includes('अंग्रेज') ||
        lower.includes('urdu') ||
        lower.includes('sanskrit')
      ) {
        allowedSkillsSet.add('reading');
        allowedSkillsSet.add('writing');
        allowedSkillsSet.add('speaking');
      }
      if (
        lower.includes('science') ||
        lower.includes('evs') ||
        lower.includes('social') ||
        lower.includes('sst') ||
        lower.includes('gk')
      ) {
        allowedSkillsSet.add('reading');
        allowedSkillsSet.add('writing');
      }
    });
    if (allowedSkillsSet.size === 0) {
      FLN_SKILL_ORDER.forEach((k) => allowedSkillsSet.add(k));
    }
  }

  const roleParts: string[] = [];
  if (foundAsClassTeacher) roleParts.push('Class Teacher');
  if (foundAsSubjectTeacher || assignedSubjects.length > 0) roleParts.push('Subject Teacher');
  if (roleParts.length === 0) roleParts.push('शिक्षक');

  return {
    isManager: false,
    isClassTeacher: foundAsClassTeacher || (!foundAsSubjectTeacher && assignedSubjects.length === 0),
    isSubjectTeacher: foundAsSubjectTeacher || assignedSubjects.length > 0,
    assignedClassTokens: Array.from(classTokenSet),
    assignedSubjects,
    allowedSkills: Array.from(allowedSkillsSet),
    roleSummaryHi: roleParts.join(' + '),
  };
}

export function getCycleOrder(sessionId: string, cycleId: string): number {
  const cycles = getFlnCyclesForSession(sessionId);
  const found = cycles.find((c) => c.id === cycleId);
  return found ? found.order : 50;
}

export function getAssessmentAverageScore(rec?: FlnAssessmentRecord | null): number | null {
  if (!rec) return null;
  const vals = FLN_SKILL_ORDER.map((k) => FLN_LEVEL_META[rec.skills?.[k] || 'not_assessed'].score).filter(
    (s) => s > 0
  );
  if (vals.length === 0) return null;
  return Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 10) / 10;
}

export function getAssessmentDominantLevel(rec?: FlnAssessmentRecord | null): FlnSupportLevel {
  if (!rec) return 'not_assessed';
  const assessedScores = FLN_SKILL_ORDER.map((k) => FLN_LEVEL_META[rec.skills?.[k] || 'not_assessed'].score).filter(
    (s) => s > 0
  );
  if (assessedScores.length === 0) return 'not_assessed';
  const avg = assessedScores.reduce((a, b) => a + b, 0) / assessedScores.length;
  if (avg >= 3.6) return 'group_1_plus';
  if (avg >= 2.7) return 'group_1';
  if (avg >= 1.7) return 'group_2';
  return 'group_3';
}

export interface StudentFlnGrowthInsight {
  student: Student;
  studentId: string;
  classGroup: FlnClassGroup;
  baselineRecord: FlnAssessmentRecord | null;
  latestRecord: FlnAssessmentRecord | null;
  previousRecord: FlnAssessmentRecord | null;
  baselineAvg: number | null;
  latestAvg: number | null;
  growthDelta: number | null;
  latestLevel: FlnSupportLevel;
  resolvedGaps: string[];
  activeGaps: string[];
  isStagnant: boolean;
  attendancePct: number | null;
  homeworkPct: number | null;
  rootCauseHints: string[];
}

export function computeStudentFlnInsights(params: {
  students: Student[];
  assessments: FlnAssessmentRecord[];
  sessionId: string;
  behaviorList?: StudentBehaviorRecord[];
  homeworkTracker?: HomeworkTrackerRecord[];
}): StudentFlnGrowthInsight[] {
  const { students, assessments, sessionId, behaviorList = [], homeworkTracker = [] } = params;

  const byStudent = new Map<string, FlnAssessmentRecord[]>();
  assessments
    .filter((a) => !a.sessionId || a.sessionId === sessionId)
    .forEach((a) => {
      const sid = String(a.studentId || '').trim().toLowerCase();
      if (!sid) return;
      const arr = byStudent.get(sid) || [];
      arr.push(a);
      byStudent.set(sid, arr);
    });

  const attByStudentDate = new Map<string, Map<string, boolean>>();
  behaviorList.forEach((b) => {
    const sid = String(b.Student_ID || '').trim().toLowerCase();
    if (!sid) return;
    const dateKey = String(b.Date || b.Behavior_ID || '').trim().slice(0, 10) || `row-${Math.random()}`;
    const isPres = b.Is_Present === true || String(b.Is_Present).toLowerCase() === 'true';
    const perDate = attByStudentDate.get(sid) || new Map<string, boolean>();
    // Preserve true if any record on that date marks student present
    perDate.set(dateKey, Boolean(perDate.get(dateKey)) || isPres);
    attByStudentDate.set(sid, perDate);
  });

  const attMap = new Map<string, { p: number; t: number }>();
  attByStudentDate.forEach((perDate, sid) => {
    let p = 0;
    perDate.forEach((present) => {
      if (present) p += 1;
    });
    attMap.set(sid, { p, t: perDate.size });
  });

  const hwMap = new Map<string, { done: number; t: number }>();
  homeworkTracker.forEach((h) => {
    const sid = String(h.Student_ID || '').trim().toLowerCase();
    if (!sid) return;
    const cur = hwMap.get(sid) || { done: 0, t: 0 };
    cur.t += 1;
    if (String(h.Last_homework_Status || '').toLowerCase() === 'completed') cur.done += 1;
    hwMap.set(sid, cur);
  });

  return students.map((student) => {
    const studentId = String(student.Student_ID || '').trim();
    const sidLower = studentId.toLowerCase();
    const classGroup = resolveFlnClassGroup(student.Class || '');
    const list = (byStudent.get(sidLower) || [])
      .slice()
      .sort((a, b) => {
        const oa = getCycleOrder(sessionId, a.cycleId);
        const ob = getCycleOrder(sessionId, b.cycleId);
        if (oa !== ob) return oa - ob;
        return String(a.updatedAt || '').localeCompare(String(b.updatedAt || ''));
      });

    const baselineRecord = list.find((r) => r.isBaseline || r.cycleId === 'baseline') || null;
    const latestRecord = list.length > 0 ? list[list.length - 1] : null;
    const previousRecord = list.length > 1 ? list[list.length - 2] : null;

    const baselineAvg = getAssessmentAverageScore(baselineRecord);
    const latestAvg = getAssessmentAverageScore(latestRecord);
    const growthDelta =
      baselineAvg !== null && latestAvg !== null
        ? Math.round((latestAvg - baselineAvg) * 10) / 10
        : null;

    const latestLevel = getAssessmentDominantLevel(latestRecord);

    const baselineGaps = baselineRecord?.microGaps || [];
    const latestGaps = latestRecord?.microGaps || [];
    const resolvedGaps =
      latestRecord && latestRecord.id !== baselineRecord?.id
        ? baselineGaps.filter((g) => !latestGaps.includes(g))
        : [];
    const activeGaps = latestGaps;

    // Stagnant if at least 2 cycles exist, student is not already in Group 1 / 1+, and score did not rise
    const prevAvg = getAssessmentAverageScore(previousRecord);
    const isStagnant =
      list.length >= 2 &&
      (latestLevel === 'group_3' || latestLevel === 'group_2') &&
      prevAvg !== null &&
      latestAvg !== null &&
      latestAvg <= prevAvg;

    const att = attMap.get(sidLower);
    const attendancePct = att && att.t > 0 ? Math.round((att.p / att.t) * 100) : null;
    const hw = hwMap.get(sidLower);
    const homeworkPct = hw && hw.t > 0 ? Math.round((hw.done / hw.t) * 100) : null;

    const rootCauseHints: string[] = [];
    if (attendancePct !== null && attendancePct < 75) {
      rootCauseHints.push(`कम उपस्थिति (${attendancePct}%)`);
    }
    if (homeworkPct !== null && homeworkPct < 60) {
      rootCauseHints.push(`घर पर अभ्यास / होमवर्क कम (${homeworkPct}%)`);
    }
    if (activeGaps.length > 0) {
      const gapLabels = activeGaps
        .slice(0, 2)
        .map((id) => FLN_MICRO_GAPS.find((m) => m.id === id)?.labelHi || id);
      rootCauseHints.push(...gapLabels);
    }

    return {
      student,
      studentId,
      classGroup,
      baselineRecord,
      latestRecord,
      previousRecord,
      baselineAvg,
      latestAvg,
      growthDelta,
      latestLevel,
      resolvedGaps,
      activeGaps,
      isStagnant,
      attendancePct,
      homeworkPct,
      rootCauseHints,
    };
  });
}

export interface CyclePairRow {
  insight: StudentFlnGrowthInsight;
  recordA: FlnAssessmentRecord | null;
  recordB: FlnAssessmentRecord | null;
  avgA: number | null;
  avgB: number | null;
  delta: number | null;
  levelA: FlnSupportLevel;
  levelB: FlnSupportLevel;
  resolvedGapsBetweenAB: string[];
  activeGapsAtB: string[];
  statusTag: 'improved' | 'stagnant' | 'dropped' | 'mastered' | 'incomplete';
}

export function computeCyclePairComparison(params: {
  insights: StudentFlnGrowthInsight[];
  assessments: FlnAssessmentRecord[];
  sessionId: string;
  cycleAId: string;
  cycleBId: string;
}): CyclePairRow[] {
  const { insights, assessments, sessionId, cycleAId, cycleBId } = params;

  const byStudentCycle = new Map<string, FlnAssessmentRecord>();
  assessments
    .filter((a) => !a.sessionId || a.sessionId === sessionId)
    .forEach((a) => {
      const sid = String(a.studentId || '').trim().toLowerCase();
      if (!sid) return;
      byStudentCycle.set(`${sid}::${a.cycleId}`, a);
    });

  return insights.map((insight) => {
    const sidLower = insight.studentId.toLowerCase();
    const recordA = byStudentCycle.get(`${sidLower}::${cycleAId}`) || null;
    const recordB =
      cycleBId === '__latest__'
        ? insight.latestRecord
        : byStudentCycle.get(`${sidLower}::${cycleBId}`) || null;

    const avgA = getAssessmentAverageScore(recordA);
    const avgB = getAssessmentAverageScore(recordB);
    const levelA = getAssessmentDominantLevel(recordA);
    const levelB = getAssessmentDominantLevel(recordB);

    const delta =
      avgA !== null && avgB !== null && (!recordA || !recordB || recordA.id !== recordB.id)
        ? Math.round((avgB - avgA) * 10) / 10
        : null;

    const gapsA = recordA?.microGaps || [];
    const gapsB = recordB?.microGaps || [];
    const resolvedGapsBetweenAB =
      recordA && recordB && recordA.id !== recordB.id
        ? gapsA.filter((g) => !gapsB.includes(g))
        : insight.resolvedGaps;
    const activeGapsAtB = recordB ? gapsB : insight.activeGaps;

    let statusTag: CyclePairRow['statusTag'] = 'incomplete';
    if (levelB === 'group_1_plus' || levelB === 'group_1') {
      statusTag = delta !== null && delta > 0 ? 'improved' : 'mastered';
    } else if (delta !== null && delta > 0) {
      statusTag = 'improved';
    } else if (delta !== null && delta < 0) {
      statusTag = 'dropped';
    } else if (
      insight.isStagnant ||
      (delta !== null && delta <= 0 && (levelB === 'group_3' || levelB === 'group_2'))
    ) {
      statusTag = 'stagnant';
    } else if (recordA || recordB) {
      statusTag = levelB === 'group_3' ? 'stagnant' : 'incomplete';
    }

    return {
      insight,
      recordA,
      recordB,
      avgA,
      avgB,
      delta,
      levelA,
      levelB,
      resolvedGapsBetweenAB,
      activeGapsAtB,
      statusTag,
    };
  });
}

export interface SkillMovementStat {
  skill: FlnSkillKey;
  assessedInPair: number;
  improvedCount: number;
  exitedGroup3Count: number;
  proficientPctA: number;
  proficientPctB: number;
}

export function computeSkillMovementSummary(rows: CyclePairRow[]): SkillMovementStat[] {
  return FLN_SKILL_ORDER.map((skill) => {
    let assessedA = 0;
    let profA = 0;
    let assessedB = 0;
    let profB = 0;
    let assessedInPair = 0;
    let improvedCount = 0;
    let exitedGroup3Count = 0;

    rows.forEach((row) => {
      const sA = row.recordA?.skills?.[skill] || 'not_assessed';
      const sB = row.recordB?.skills?.[skill] || 'not_assessed';
      const scoreA = FLN_LEVEL_META[sA].score;
      const scoreB = FLN_LEVEL_META[sB].score;

      if (scoreA > 0) {
        assessedA += 1;
        if (sA === 'group_1' || sA === 'group_1_plus') profA += 1;
      }
      if (scoreB > 0) {
        assessedB += 1;
        if (sB === 'group_1' || sB === 'group_1_plus') profB += 1;
      }
      if (
        scoreA > 0 &&
        scoreB > 0 &&
        row.recordA &&
        row.recordB &&
        row.recordA.id !== row.recordB.id
      ) {
        assessedInPair += 1;
        if (scoreB > scoreA) improvedCount += 1;
        if (sA === 'group_3' && scoreB >= 2) exitedGroup3Count += 1;
      }
    });

    return {
      skill,
      assessedInPair,
      improvedCount,
      exitedGroup3Count,
      proficientPctA: assessedA > 0 ? Math.round((profA / assessedA) * 100) : 0,
      proficientPctB: assessedB > 0 ? Math.round((profB / assessedB) * 100) : 0,
    };
  });
}

export interface ClassGroupComparisonStat {
  classGroup: FlnClassGroup;
  labelHi: string;
  totalStudents: number;
  baselineAssessed: number;
  latestAssessed: number;
  improvedCount: number;
  stagnantCount: number;
  group3Count: number;
  group1PlusReadyCount: number;
  avgAttendancePct: number | null;
}

export function computeClassGroupComparison(
  insights: StudentFlnGrowthInsight[]
): ClassGroupComparisonStat[] {
  const order: FlnClassGroup[] = ['pre_primary', 'class_1_2', 'class_3_5', 'class_6_8'];
  return order.map((cg) => {
    const list = insights.filter((i) => i.classGroup === cg);
    const attVals = list
      .map((i) => i.attendancePct)
      .filter((v): v is number => typeof v === 'number');
    const avgAttendancePct =
      attVals.length > 0
        ? Math.round(attVals.reduce((a, b) => a + b, 0) / attVals.length)
        : null;

    return {
      classGroup: cg,
      labelHi: FLN_CLASS_GROUP_RUBRICS[cg].labelHi,
      totalStudents: list.length,
      baselineAssessed: list.filter((i) => Boolean(i.baselineRecord)).length,
      latestAssessed: list.filter(
        (i) => Boolean(i.latestRecord && i.latestLevel !== 'not_assessed')
      ).length,
      improvedCount: list.filter((i) => i.growthDelta !== null && i.growthDelta > 0).length,
      stagnantCount: list.filter((i) => i.isStagnant).length,
      group3Count: list.filter((i) => i.latestLevel === 'group_3').length,
      group1PlusReadyCount: list.filter(
        (i) => i.latestLevel === 'group_1' || i.latestLevel === 'group_1_plus'
      ).length,
      avgAttendancePct,
    };
  });
}

export interface TopMicroGapStat {
  id: string;
  labelHi: string;
  skill: FlnSkillKey;
  count: number;
  pctOfAssessed: number;
}

export function computeTopClassMicroGaps(rows: CyclePairRow[]): TopMicroGapStat[] {
  const counts = new Map<string, number>();
  let assessedCount = 0;

  rows.forEach((row) => {
    const gaps = row.activeGapsAtB;
    if (row.recordB || row.insight.latestRecord) {
      assessedCount += 1;
    }
    gaps.forEach((gapId) => {
      counts.set(gapId, (counts.get(gapId) || 0) + 1);
    });
  });

  const denom = Math.max(1, assessedCount || rows.length);
  return Array.from(counts.entries())
    .map(([id, count]) => {
      const meta = FLN_MICRO_GAPS.find((m) => m.id === id);
      return {
        id,
        labelHi: meta?.labelHi || id,
        skill: meta?.skill || 'reading',
        count,
        pctOfAssessed: Math.round((count / denom) * 100),
      };
    })
    .sort((a, b) => b.count - a.count)
    .slice(0, 4);
}

export interface ClassPracticeAdherenceStat {
  totalDaysLogged: number;
  last15DaysLogged: number;
  readingDays: number;
  writingDays: number;
  mathsDays: number;
  speakingDays: number;
}

export function computeClassPracticeAdherence(params: {
  practiceLogs: FlnPracticeLogRecord[];
  sessionId: string;
  className: string;
  todayYmd: string;
}): ClassPracticeAdherenceStat {
  const { practiceLogs, sessionId, className, todayYmd } = params;
  const normCls = normalizeClassToken(className);
  const cutoffDate = new Date(`${todayYmd}T00:00:00Z`);
  cutoffDate.setUTCDate(cutoffDate.getUTCDate() - 14);
  const cutoffYmd = !Number.isNaN(cutoffDate.getTime()) ? cutoffDate.toISOString().slice(0, 10) : '';

  const allDates = new Set<string>();
  const recentDates = new Set<string>();
  const rDates = new Set<string>();
  const wDates = new Set<string>();
  const mDates = new Set<string>();
  const sDates = new Set<string>();

  practiceLogs.forEach((l) => {
    if (l.sessionId && l.sessionId !== sessionId) return;
    if (normCls && normalizeClassToken(l.className) !== normCls) return;
    const d = String(l.date || '').slice(0, 10);
    if (!d) return;
    allDates.add(d);
    if (!cutoffYmd || d >= cutoffYmd) {
      recentDates.add(d);
      if (l.readingDone) rDates.add(d);
      if (l.writingDone) wDates.add(d);
      if (l.mathsDone) mDates.add(d);
      if (l.speakingDone) sDates.add(d);
    }
  });

  return {
    totalDaysLogged: allDates.size,
    last15DaysLogged: recentDates.size,
    readingDays: rDates.size,
    writingDays: wDates.size,
    mathsDays: mDates.size,
    speakingDays: sDates.size,
  };
}

export function formatSkillLevelShortCode(level: FlnSupportLevel): string {
  switch (level) {
    case 'group_1_plus':
      return 'G1+';
    case 'group_1':
      return 'G1';
    case 'group_2':
      return 'G2';
    case 'group_3':
      return 'G3';
    default:
      return '—';
  }
}

// =========================================================================
// LOCAL CACHE + SERVER / GOOGLE SHEET DUAL-SYNC HELPERS
// =========================================================================

export function loadLocalFlnSnapshot(): FlnProgressSnapshot {
  try {
    const raw = localStorage.getItem(FLN_PROGRESS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        return {
          assessments: Array.isArray(parsed.assessments) ? parsed.assessments : [],
          practiceLogs: Array.isArray(parsed.practiceLogs) ? parsed.practiceLogs : [],
          weeklyBehaviors: Array.isArray(parsed.weeklyBehaviors) ? parsed.weeklyBehaviors : [],
          spotChecks: Array.isArray(parsed.spotChecks) ? parsed.spotChecks : [],
        };
      }
    }
  } catch {}
  return EMPTY_FLN_SNAPSHOT;
}

export function saveLocalFlnSnapshot(snap: FlnProgressSnapshot) {
  try {
    localStorage.setItem(FLN_PROGRESS_STORAGE_KEY, JSON.stringify(snap));
  } catch {}
}

export async function fetchFlnProgressSnapshot(
  force = false
): Promise<{ snapshot: FlnProgressSnapshot; sheetSynced: boolean }> {
  const local = loadLocalFlnSnapshot();
  const activeUrl = (getAppsScriptUrl() || '').trim();
  let merged: FlnProgressSnapshot = { ...local };
  let sheetSynced = false;

  try {
    const res = await fetch(`/api/fln-progress${force ? '?fresh=1' : ''}`, {
      headers: getStaffAuthHeaders(false),
      credentials: 'include',
      signal: AbortSignal.timeout(15000),
    });
    if (res.ok) {
      const ct = res.headers.get('content-type') || '';
      if (ct.includes('application/json')) {
        const json = await res.json();
        if (json?.success && json?.snapshot) {
          sheetSynced = Boolean(json.sheetSynced);
          merged = mergeSnapshots(json.snapshot, local);
        }
      }
    }
  } catch {}

  if (!sheetSynced && activeUrl.startsWith('https://script.google.com/macros/s/')) {
    const directRes = await directGetFromSheet('getFlnProgressData', activeUrl);
    if (directRes.ok && directRes.json?.snapshot) {
      sheetSynced = true;
      merged = mergeSnapshots(directRes.json.snapshot, merged);
    }
  }

  saveLocalFlnSnapshot(merged);
  return { snapshot: merged, sheetSynced };
}

function mergeById<T extends { id: string; updatedAt?: string }>(primary: T[], fallback: T[]): T[] {
  const map = new Map<string, T>();
  (Array.isArray(fallback) ? fallback : []).forEach((item) => {
    if (item?.id) map.set(item.id, item);
  });
  (Array.isArray(primary) ? primary : []).forEach((item) => {
    if (!item?.id) return;
    const prev = map.get(item.id);
    if (!prev || String(item.updatedAt || '') >= String(prev.updatedAt || '')) {
      map.set(item.id, item);
    }
  });
  return Array.from(map.values()).sort((a, b) =>
    String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''))
  );
}

function mergeSnapshots(a: Partial<FlnProgressSnapshot>, b: FlnProgressSnapshot): FlnProgressSnapshot {
  return {
    assessments: mergeById(a.assessments || [], b.assessments || []),
    practiceLogs: mergeById(a.practiceLogs || [], b.practiceLogs || []),
    weeklyBehaviors: mergeById(a.weeklyBehaviors || [], b.weeklyBehaviors || []),
    spotChecks: mergeById(a.spotChecks || [], b.spotChecks || []),
  };
}

export async function saveFlnAssessmentsBatchDualSync(params: {
  records: FlnAssessmentRecord[];
  allowBaselineOverwrite?: boolean;
}): Promise<{ snapshot: FlnProgressSnapshot; sheetSynced: boolean; sheetError?: string }> {
  const local = loadLocalFlnSnapshot();
  const nextLocal: FlnProgressSnapshot = {
    ...local,
    assessments: mergeById(params.records, local.assessments),
  };
  saveLocalFlnSnapshot(nextLocal);

  const syncRes = await dualSyncWriteToSheet({
    apiPath: '/api/fln-progress/assessments-batch',
    method: 'POST',
    extraHeaders: getStaffAuthHeaders(true),
    apiBody: {
      records: params.records,
      allowBaselineOverwrite: Boolean(params.allowBaselineOverwrite),
    },
    directPayload: {
      action: 'saveFlnAssessmentsBatch',
      records: params.records,
      allowBaselineOverwrite: Boolean(params.allowBaselineOverwrite),
    },
  });

  if (syncRes.data?.snapshot) {
    const merged = mergeSnapshots(syncRes.data.snapshot, nextLocal);
    saveLocalFlnSnapshot(merged);
    return {
      snapshot: merged,
      sheetSynced: syncRes.sheetSynced,
      sheetError: syncRes.sheetError,
    };
  }

  return {
    snapshot: nextLocal,
    sheetSynced: syncRes.sheetSynced,
    sheetError: syncRes.sheetError,
  };
}

export async function saveFlnPracticeLogDualSync(
  record: FlnPracticeLogRecord
): Promise<{ snapshot: FlnProgressSnapshot; sheetSynced: boolean; sheetError?: string }> {
  const local = loadLocalFlnSnapshot();
  const nextLocal: FlnProgressSnapshot = {
    ...local,
    practiceLogs: mergeById([record], local.practiceLogs),
  };
  saveLocalFlnSnapshot(nextLocal);

  const syncRes = await dualSyncWriteToSheet({
    apiPath: '/api/fln-progress/practice-log',
    method: 'POST',
    extraHeaders: getStaffAuthHeaders(true),
    apiBody: { record },
    directPayload: { action: 'saveFlnPracticeLog', record },
  });

  if (syncRes.data?.snapshot) {
    const merged = mergeSnapshots(syncRes.data.snapshot, nextLocal);
    saveLocalFlnSnapshot(merged);
    return { snapshot: merged, sheetSynced: syncRes.sheetSynced, sheetError: syncRes.sheetError };
  }
  return { snapshot: nextLocal, sheetSynced: syncRes.sheetSynced, sheetError: syncRes.sheetError };
}

export async function saveFlnWeeklyBehaviorBatchDualSync(
  records: FlnWeeklyBehaviorRecord[]
): Promise<{ snapshot: FlnProgressSnapshot; sheetSynced: boolean; sheetError?: string }> {
  const local = loadLocalFlnSnapshot();
  const nextLocal: FlnProgressSnapshot = {
    ...local,
    weeklyBehaviors: mergeById(records, local.weeklyBehaviors),
  };
  saveLocalFlnSnapshot(nextLocal);

  const syncRes = await dualSyncWriteToSheet({
    apiPath: '/api/fln-progress/weekly-behavior-batch',
    method: 'POST',
    extraHeaders: getStaffAuthHeaders(true),
    apiBody: { records },
    directPayload: { action: 'saveFlnWeeklyBehaviorBatch', records },
  });

  if (syncRes.data?.snapshot) {
    const merged = mergeSnapshots(syncRes.data.snapshot, nextLocal);
    saveLocalFlnSnapshot(merged);
    return { snapshot: merged, sheetSynced: syncRes.sheetSynced, sheetError: syncRes.sheetError };
  }
  return { snapshot: nextLocal, sheetSynced: syncRes.sheetSynced, sheetError: syncRes.sheetError };
}

export async function saveFlnSpotCheckDualSync(
  record: FlnSpotCheckRecord
): Promise<{ snapshot: FlnProgressSnapshot; sheetSynced: boolean; sheetError?: string }> {
  const local = loadLocalFlnSnapshot();
  const nextLocal: FlnProgressSnapshot = {
    ...local,
    spotChecks: mergeById([record], local.spotChecks),
  };
  saveLocalFlnSnapshot(nextLocal);

  const syncRes = await dualSyncWriteToSheet({
    apiPath: '/api/fln-progress/spot-check',
    method: 'POST',
    extraHeaders: getStaffAuthHeaders(true),
    apiBody: { record },
    directPayload: { action: 'saveFlnSpotCheck', record },
  });

  if (syncRes.data?.snapshot) {
    const merged = mergeSnapshots(syncRes.data.snapshot, nextLocal);
    saveLocalFlnSnapshot(merged);
    return { snapshot: merged, sheetSynced: syncRes.sheetSynced, sheetError: syncRes.sheetError };
  }
  return { snapshot: nextLocal, sheetSynced: syncRes.sheetSynced, sheetError: syncRes.sheetError };
}
