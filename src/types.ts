// Shared Data Interfaces for E.V.S. Public School Portal

export interface Student {
  Student_ID: string;
  Admission_Number: string | number;
  Roll_Number: string | number;
  Student_Name: string;
  Class: string;
  Father_Name: string;
  Mother_Name: string;
  Parent_Mobile: string | number;
  Student_Photo?: string;
  Photo?: string;
  photo?: string;
  student_photo?: string;
  'Student Photo'?: string;
  'Village/rRoute'?: string;
  Village?: string;
  Balance_Amount?: number | string;
  Session_Start_Month?: string;
  Gender?: 'Boy' | 'Girl' | string;
  Section?: string;
  'QR code'?: string;
  'QR_code'?: string;
  QRCode?: string;
  qr_code?: string;
  [key: string]: any;
}

export interface FeeCollectionRecord {
  Receipt_Number?: string;
  Student_ID: string;
  Date?: string;
  Fee_Type?: string;
  Month?: string;
  Total_Amount?: number | null;
  Discount_Amount?: number | null;
  Net_Payable?: number | null;
  Amount_Paid?: number | null;
  Balance_Amount?: number | null;
  Payment_Mode?: string;
  Received_By?: string;
  Allocations_Summary?: string;
  Notes?: string;
  Status?: 'Active' | 'Verified' | 'Reversed' | 'Cancelled' | string;
  Reversal_Reason?: string;
  Reversed_By?: string;
  Reversed_At?: string;
}

export interface Homework {
  Homework_ID: string;
  Date: string;
  Class: string;
  Subject: string;
  Homework_Detail: string;
  Target_Type?: string;
  Student_ID?: string;
  Homework_Photo?: string;
  Homework_Photo_2?: string;
  Homework_PDF?: string;
  Teacher?: string;
  [key: string]: any;
}

export interface HomeworkTrackerRecord {
  ID: string;
  Date: string;
  Class: string;
  Student_ID: string;
  Subject: string;
  Last_homework_Status: 'Completed' | 'Incompleted' | string;
}

export interface StudentBehaviorRecord {
  Behavior_ID: string;
  Student_ID: string;
  Date: string;
  Class: string;
  Is_Bathed: boolean;
  Nails_Clean: boolean;
  Uniform_clean: boolean;
  Good_Manners: string;
  Discipline: boolean;
  Is_Present: boolean;
  Remark: string;
  AI_Feedback?: string;
  attendance_only?: boolean;
  [key: string]: any;
}

export interface SchoolUser {
  User_ID: string;
  Mobile_number: string | number;
  Username: string;
  Password?: string;
  Name: string;
  Designation: string;
  Assigned_Class?: string;
  Assigned_Subjects?: string;
  Department?: string;
  Teacher_Photo?: string;
  Last_AI_Run?: string;
}

export interface TeacherProfileMeta {
  assigned_subjects?: string;
  department?: string;
  teacher_photo?: string;
  updated_at?: string;
  updated_by?: string;
}

export interface SchoolNotice {
  id: string;
  title: string;
  date: string;
  category: 'emergency' | 'urgent' | 'holiday' | 'exam' | 'ptm' | 'event' | 'general';
  description: string;
  targetClass?: string;
  issuedBy?: string;
  isPinned?: boolean;
  isEmergency?: boolean;
  expiresAt?: string;
}

export interface StaffAttendanceRecord {
  id: string;
  user_id: string;
  username?: string;
  name: string;
  designation: string;
  date: string; // YYYY-MM-DD
  check_in_time: string; // e.g. "08:30 AM"
  check_out_time?: string; // e.g. "02:30 PM"
  status: 'Present' | 'Late' | 'Half-Day' | 'Absent' | 'On-Duty' | 'Leave';
  method: 'School QR Scan' | 'Manual' | 'Manager Override';
  school_code?: string;
  location?: string;
  remark?: string;
  timestamp: number;
  created_at: string;
}

export interface SyllabusTopicRecord {
  id: string; // e.g. "syl_2026_09_sunita_1"
  teacher_id: string;
  teacher_name: string;
  class_name: string;
  subject: string;
  month: string; // "2026-09"
  week_number: number; // 1, 2, 3, 4, 5
  week_label?: string; // "सप्ताह 1 (1 से 7 तारीख)"
  chapter_title: string; // e.g. "Chapter 4: भिन्न (Fractions)"
  topic_description: string; // e.g. "अभ्यास 4.1 और 4.2: भिन्नों का जोड़ व घटाव"
  planned_date: string; // YYYY-MM-DD
  target_completion_date: string; // YYYY-MM-DD
  completed_date?: string;
  status: 'Pending' | 'In_Progress' | 'Completed';
  verification_remarks?: string;
  created_at?: string;
  timestamp?: string;
}

export interface SchoolHolidayRecord {
  id: string; // e.g. "hol_2026_10_02_gandhi"
  title: string; // e.g. "गांधी जयंती (Gandhi Jayanti)"
  date: string; // YYYY-MM-DD
  end_date?: string; // Optional end date for multi-day breaks
  category: 'festival' | 'national' | 'weather' | 'order' | 'vacation';
  description?: string;
  created_by?: string;
  created_at?: string;
  timestamp?: string;
}

export interface WeeklyTestRecord {
  id: string;
  test_session_id?: string;
  teacher_id: string;
  teacher_name: string;
  class_name: string;
  subject: string;
  month: string; // YYYY-MM
  week_number: number; // 1..4
  test_date: string; // YYYY-MM-DD
  topic_name: string;
  student_id: string;
  student_name: string;
  max_marks: number;
  marks_obtained: number;
  attendance_status?: 'Present' | 'Absent';
  remarks?: string;
  timestamp?: string;
}

export interface StaffSalaryConfig {
  userId: string;
  name?: string;
  baseSalary: number;
  paidLeaveDays: number;
  lateThresholdDays: number;
  latePenaltyPerDay: number;
  lateDeductionPerMinute: number;
  halfDayFactor: number;
  overtimeHourlyRate: number;
  extraDutyDayBonus: number;
  allowances: number;
  manualDeduction: number;
  updatedAt?: string;
}

export interface UpiSettings {
  upiId: string;
  payeeName: string;
  bankName?: string;
  instructions?: string;
  staticQrImage?: string;
  updatedAt?: string;
}

export interface UpiPaymentRequest {
  id: string;
  studentId: string;
  studentName: string;
  className?: string;
  parentMobile?: string;
  payerName?: string;
  amount: number;
  feeType: string;
  month: string;
  utrNumber: string;
  paymentApp?: string;
  paymentDate: string;
  screenshotData?: string;
  notes?: string;
  status: 'Pending' | 'Approved' | 'Rejected';
  receiptNumber?: string;
  managerNote?: string;
  verifiedBy?: string;
  verifiedAt?: string;
  createdAt: string;
}

export type ExamTermType = 'Quarterly' | 'Half-Yearly' | 'Annual';

export interface ExamMarkRecord {
  id: string;
  session: string;
  exam_type: ExamTermType;
  student_id: string;
  student_name: string;
  class_name: string;
  subject: string;
  max_marks: number;
  marks_obtained: number;
  attendance_status?: 'Present' | 'Absent';
  teacher_id?: string;
  teacher_name?: string;
  remarks?: string;
  updated_at?: string;
  approval_status?: 'pending_approval' | 'approved';
  submitted_at?: string;
}

export interface ReportCardRemarkRecord {
  reportKey: string; // e.g. "2026-27::EVS001"
  session: string;
  studentId: string;
  teacherRemark: string;
  principalRemark: string;
  resultStatus?: 'PROMOTED' | 'PASSED' | 'NEEDS IMPROVEMENT' | 'DETAINED';
  publishedToParent?: boolean;
  updatedBy?: string;
  updatedAt?: string;
  submittedBy?: string;
  submittedAt?: string;
  approvalStatus?: 'pending_approval' | 'approved' | 'rejected';
}

export interface ReportCardAccessConfig {
  allowTeacherPtmView: boolean;
  allowParentView: boolean;
  allowTeacherQrAttendance?: boolean;
  marksEntryMode?: 'hybrid' | 'strict_subject';
  updatedBy?: string;
  updatedAt?: string;
}

export interface HallPassOverride {
  allowed: boolean;
  note?: string;
  updatedBy?: string;
  updatedAt?: string;
}

export interface HallPassDatesheetRow {
  date: string;
  day: string;
  subjects: Record<string, string>;
}

export type HallPassCardLayout = 'portrait_67x96' | 'landscape_polypack_90x55' | 'landscape_full_96x67';

export interface HallPassConfig {
  examType: ExamTermType;
  session: string;
  customExamTitle?: string;
  examScheduleLine: string;
  instructionLine: string;
  publishedToParent: boolean;
  enforceFeeHold?: boolean;
  allowedOverrides: Record<string, HallPassOverride>;
  datesheetArrivalLine?: string;
  datesheetHolidayNote?: string;
  backsideFlipMode?: 'book_flip' | 'row_flip';
  cardLayout?: HallPassCardLayout;
  datesheetRows?: HallPassDatesheetRow[];
  updatedAt?: string;
}

// =========================================================================
// ACADEMICS, SESSIONS, SECTIONS, SUBJECTS & TIMETABLE ERP INTERFACES
// =========================================================================

export type WeekdayKey = 'Monday' | 'Tuesday' | 'Wednesday' | 'Thursday' | 'Friday' | 'Saturday';

export interface AcademicSession {
  id: string; // e.g. "2026-27"
  name: string; // e.g. "Session 2026-27"
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  isActive: boolean;
  createdAt?: string;
}

export interface AcademicSubject {
  id: string;
  name: string;
  code: string;
  isElective?: boolean;
  colorHex?: string;
}

export interface ClassSectionConfig {
  id: string; // e.g. "C10::A"
  classKey: string; // e.g. "C10" or class name
  sectionName: string; // e.g. "A", "B"
  roomNumber?: string;
  classTeacherId?: string;
  classTeacherName?: string;
  subjectIds?: string[]; // assigned subject IDs for this class-section
  subjectTeachers?: Record<string, string>; // subjectId -> teacher User_ID
  subjectWeeklyPeriods?: Record<string, number>; // subjectId -> target periods per week (Mon-Sat)
}

export interface PeriodSlot {
  id: string;
  periodNumber: number; // 1, 2, 3... (0 for lunch/break)
  label: string; // e.g. "Period 1", "Lunch Break"
  startTime: string; // "08:00"
  endTime: string; // "08:40"
  isBreak?: boolean;
}

export interface PeriodSetConfig {
  id: string;
  name: string; // e.g. "Summer Morning Shift"
  assignedClassKeys: string[]; // e.g. ["C1", "C2", ...] or ["ALL"]
  slots: PeriodSlot[];
}

export interface TimetableEntry {
  id: string; // e.g. "2026-27::C10::A::Monday::p1"
  sessionId: string;
  classKey: string;
  sectionName: string;
  day: WeekdayKey;
  periodId: string;
  subjectId: string;
  subjectName: string;
  teacherId: string;
  teacherName: string;
  roomNumber?: string;
  combinedWith?: string[]; // e.g. ["C12::A"] when multiple classes share this exact teacher & period
}

export interface TeacherSubstitution {
  id: string;
  sessionId: string;
  date: string; // YYYY-MM-DD
  day: WeekdayKey;
  periodId: string;
  periodLabel: string;
  classKey: string;
  sectionName: string;
  subjectName: string;
  originalTeacherId: string;
  originalTeacherName: string;
  substituteTeacherId: string;
  substituteTeacherName: string;
  reason?: string;
  createdAt?: string;
}

export interface StudentAcademicOverride {
  studentId: string;
  classKey: string;
  sectionName: string;
  sessionId: string;
  status: 'Active' | 'Promoted' | 'Detained' | 'Passout';
  updatedAt?: string;
}

export interface PromotionLogEntry {
  id: string;
  fromSession: string;
  toSession: string;
  fromClass: string;
  fromSection: string;
  toClass: string;
  toSection: string;
  studentCount: number;
  studentIds: string[];
  actionType: 'Promote' | 'Detain' | 'Passout';
  performedBy: string;
  performedAt: string;
}

export type TeacherPeriodProposalStatus = 'pending' | 'approved' | 'rejected';

export interface TeacherPeriodProposal {
  id: string;
  sessionId: string;
  teacherId: string;
  teacherName: string;
  periodId: string;
  periodLabel: string;
  classKeys: string[]; // supports 1 or multiple combined classes e.g. ["M1", "M2"] or ["C7", "C8"]
  sectionName: string;
  subjectId: string;
  subjectName: string;
  days: WeekdayKey[];
  roomNumber?: string;
  note?: string;
  status: TeacherPeriodProposalStatus;
  managerNote?: string;
  submittedAt: string;
  verifiedBy?: string;
  verifiedAt?: string;
  proposalScope?: 'self' | 'class_teacher';
  submittedById?: string;
  submittedByName?: string;
  classSubjectIds?: string[];
  classSubjectTeachers?: Record<string, string>;
  classSubjectWeeklyPeriods?: Record<string, number>;
}

export type TeacherAssignmentCategory =
  | 'timetable_periods'
  | 'exam_marks'
  | 'exam_seating'
  | 'syllabus'
  | 'weekly_test'
  | 'homework'
  | 'custom';

export type TeacherAssignmentPriority = 'urgent' | 'normal';

export type TeacherAssignmentTeacherState =
  | 'assigned'
  | 'submitted'
  | 'verified'
  | 'revision'
  | 'waived';

export interface TeacherAssignmentSubmission {
  teacherId: string;
  teacherName: string;
  status: TeacherAssignmentTeacherState;
  note?: string;
  submittedAt?: string;
  verifiedBy?: string;
  verifiedAt?: string;
  managerFeedback?: string;
  waivedReason?: string;
  waivedBy?: string;
  waivedAt?: string;
}

export interface ManagerTeacherAssignment {
  id: string;
  sessionId: string;
  title: string;
  description?: string;
  category: TeacherAssignmentCategory;
  priority: TeacherAssignmentPriority;
  dueDate?: string;
  dueLabel?: string;
  targetTeacherIds: string[]; // ['ALL'] or specific teacher User_IDs
  createdBy: string;
  createdAt: string;
  isClosed?: boolean;
  closedReason?: string;
  closedBy?: string;
  closedAt?: string;
  submissions: Record<string, TeacherAssignmentSubmission>;
}

export interface AcademicsConfigSnapshot {
  sessions: AcademicSession[];
  activeSessionId: string;
  subjects: AcademicSubject[];
  sections: ClassSectionConfig[];
  periodSets: PeriodSetConfig[];
  timetable: TimetableEntry[];
  substitutions: TeacherSubstitution[];
  studentOverrides: Record<string, StudentAcademicOverride>;
  promotionLogs: PromotionLogEntry[];
  teacherProposals?: TeacherPeriodProposal[];
  teacherAssignments?: ManagerTeacherAssignment[];
  disabledClassKeys?: string[];
  updatedAt?: string;
  updatedBy?: string;
}

export type FeePromiseStatus = 'Pending' | 'Fulfilled' | 'Overdue' | 'Cancelled';

export interface FeePromiseRecord {
  id: string;
  studentId: string;
  studentName: string;
  className: string;
  fatherName?: string;
  parentMobile: string;
  totalDueAtPromise: number;
  promisedAmount: number;
  promisedDate: string; // YYYY-MM-DD
  notes?: string;
  status: FeePromiseStatus;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  fulfilledAt?: string;
  lastRemindedDate?: string; // YYYY-MM-DD
}

export type StudentStrengthCategory = 'Strong' | 'Good' | 'Weak' | 'Unevaluated';

export type StudentSkillTagType = 'Special' | 'Weak_Topic' | 'Focus_Area' | 'Co_Curricular';

export interface StudentSkillTagRecord {
  id: string;
  studentId: string;
  studentName: string;
  className: string;
  tagType: StudentSkillTagType;
  subject: string;
  topicOrSkill: string;
  note?: string;
  taggedBy: string;
  taggedById?: string;
  createdAt: string;
  updatedAt?: string;
}

// =========================================================================
// FEE RECOVERY MANAGEMENT MODULE INTERFACES
// =========================================================================

export type StaffFeeRecoveryRole = 'off' | 'class_teacher' | 'fee_incharge';
export type EffectiveFeeRecoveryRole = 'admin' | 'fee_incharge' | 'class_teacher' | 'none';

export interface FeeRecoveryAccessConfig {
  globalTeacherRecoveryEnabled: boolean;
  staffRoles: Record<string, StaffFeeRecoveryRole>; // keyed by lowercased User_ID / Username
  updatedBy?: string;
  updatedAt?: string;
}

export type FeeFollowUpChannel = 'Call' | 'WhatsApp' | 'Office Visit';

export type FeeFollowUpStatus =
  | 'Called'
  | 'No Answer'
  | 'Switched Off'
  | 'WhatsApp Sent'
  | 'Promised'
  | 'Partial Paid'
  | 'Dispute'
  | 'Visit Scheduled'
  | 'Settled';

export interface FeeFollowUpRecord {
  id: string;
  studentId: string;
  studentName: string;
  className: string;
  fatherName?: string;
  parentMobile: string;
  channel: FeeFollowUpChannel;
  status: FeeFollowUpStatus;
  outcomeNote: string;
  nextFollowUpDate?: string; // YYYY-MM-DD
  dueAtContact: number;
  promisedAmount?: number;
  promisedDate?: string; // YYYY-MM-DD
  createdBy: string;
  createdById?: string;
  createdByRole: EffectiveFeeRecoveryRole | string;
  createdAt: string; // YYYY-MM-DD HH:mm:ss
}

export type FeeInstallmentStatus = 'Pending' | 'Paid' | 'Overdue' | 'Waived';

export interface FeeInstallmentItem {
  installmentNo: number;
  dueDate: string; // YYYY-MM-DD
  amount: number;
  paidAmount?: number;
  status: FeeInstallmentStatus;
  paidReceiptNo?: string;
  paidAt?: string;
  note?: string;
}

export interface FeeInstallmentPlan {
  id: string;
  studentId: string;
  studentName: string;
  className: string;
  fatherName?: string;
  parentMobile: string;
  totalDueAtPlan: number;
  planTitle: string;
  installments: FeeInstallmentItem[];
  notes?: string;
  status: 'Active' | 'Completed' | 'Cancelled';
  createdBy: string;
  createdById?: string;
  createdAt: string;
  updatedAt: string;
}

export interface RecoveryTargetRecord {
  id: string;
  monthKey: string; // YYYY-MM
  scopeType: 'School' | 'Class' | 'Staff';
  scopeKey: string; // 'ALL' | classKey | staffUserId
  scopeLabel: string;
  targetAmount: number;
  updatedBy: string;
  updatedAt: string;
}

export type FeeAuditActionType = 'CREATE' | 'EDIT' | 'REVERSE' | 'DELETE' | 'ROLE_CHANGE';

export interface FeeAuditLogRecord {
  id: string;
  action: FeeAuditActionType;
  receiptNumber?: string;
  studentId?: string;
  studentName?: string;
  amountBefore?: number;
  amountAfter?: number;
  reason: string;
  beforeSummary?: string;
  afterSummary?: string;
  actorName: string;
  actorId?: string;
  actorRole: string;
  createdAt: string;
}

export interface FeeRecoverySnapshot {
  config: FeeRecoveryAccessConfig;
  followups: FeeFollowUpRecord[];
  installments: FeeInstallmentPlan[];
  targets: RecoveryTargetRecord[];
  auditLogs: FeeAuditLogRecord[];
}

// =========================================================================
// 90-DAY FLN & CONTINUOUS STUDENT PROGRESS MODULE INTERFACES
// =========================================================================

export type FlnClassGroup = 'pre_primary' | 'class_1_2' | 'class_3_5' | 'class_6_8';

export type FlnSkillKey = 'reading' | 'writing' | 'maths' | 'speaking';

export type FlnSupportLevel =
  | 'not_assessed'
  | 'group_3'
  | 'group_2'
  | 'group_1'
  | 'group_1_plus';

export interface FlnAssessmentRecord {
  id: string;
  studentId: string; // Permanent Student_ID
  studentName: string;
  className: string;
  classGroup: FlnClassGroup;
  sessionId: string; // e.g. '2026-27'
  cycleId: string; // e.g. 'baseline', 'cycle_1'...'cycle_6', 'endline'
  cycleLabel: string;
  isBaseline: boolean;
  subject: string; // e.g. 'All Foundational', 'Hindi', 'English', 'Mathematics'
  skills: Record<FlnSkillKey, FlnSupportLevel>;
  microGaps: string[];
  stretchGoals: string[]; // For Group 1 / 1+ qualified students
  actionPlan: string;
  teacherNote: string;
  assessedBy: string;
  assessedById?: string;
  assessedByRole: string;
  assessedDate: string; // YYYY-MM-DD
  updatedAt: string; // YYYY-MM-DD HH:mm:ss
}

export interface FlnPracticeLogRecord {
  id: string;
  sessionId: string;
  date: string; // YYYY-MM-DD
  className: string;
  subject: string;
  readingDone: boolean;
  writingDone: boolean;
  mathsDone: boolean;
  speakingDone: boolean;
  note: string;
  loggedBy: string;
  loggedById?: string;
  updatedAt: string;
}

export type FlnRuleRating = 'good' | 'needs_attention' | 'improved';

export interface FlnWeeklyBehaviorRecord {
  id: string;
  sessionId: string;
  weekKey: string; // e.g. '2026-W50'
  weekLabel: string;
  studentId: string;
  studentName: string;
  className: string;
  rulePunctual: FlnRuleRating;
  ruleCleanliness: FlnRuleRating;
  ruleRespect: FlnRuleRating;
  ruleResponsibility: FlnRuleRating;
  ruleSafety: FlnRuleRating;
  note: string;
  loggedBy: string;
  loggedById?: string;
  updatedAt: string;
}

export interface FlnSpotCheckRecord {
  id: string;
  sessionId: string;
  date: string; // YYYY-MM-DD
  className: string;
  teacherName: string;
  durationMinutes?: number; // Flexible Manager inspection duration (default 60, range 5-180)
  observedReadingWritingMaths: boolean;
  booklessSpotCheckSummary: string;
  weakSkillNoted: string;
  nextStepNote: string;
  checkedBy: string;
  checkedById?: string;
  updatedAt: string;
}

export interface FlnProgressSnapshot {
  assessments: FlnAssessmentRecord[];
  practiceLogs: FlnPracticeLogRecord[];
  weeklyBehaviors: FlnWeeklyBehaviorRecord[];
  spotChecks: FlnSpotCheckRecord[];
}



