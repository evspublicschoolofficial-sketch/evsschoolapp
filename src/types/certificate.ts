export type CertificateType = 'TC' | 'BONAFIDE' | 'CHARACTER' | 'FEE_CLEARANCE';
export type CertificateLang = 'en' | 'hi';
export type CertificateStatus = 'issued' | 'void';

export interface CertificateRecord {
  recordKey: string;
  certificateNo: string;
  sequenceNo: number;
  type: CertificateType;
  session: string;
  lang: CertificateLang;
  issuedAt: string;
  issueDate: string; // YYYY-MM-DD
  issuedBy: string;

  studentId: string;
  admissionNo: string;
  rollNo: string;
  studentName: string;
  fatherName: string;
  motherName: string;
  className: string;
  dob: string;
  dobWords: string;
  address: string;
  mobile: string;

  srnOrPen: string;
  admissionDate: string;
  conduct: string;
  purpose: string;
  reasonForLeaving: string;
  leavingDate: string;
  promotedTo: string;
  workingDays: string;
  daysPresent: string;
  remarks: string;

  pendingFeeAtIssue: number;
  feeOverrideReason: string;
  includePhoto: boolean;

  status: CertificateStatus;
  voidReason?: string;
  voidedAt?: string;
  voidedBy?: string;
}

export interface IssueCertificatePayload {
  type: CertificateType;
  session: string;
  lang: CertificateLang;
  issueDate: string;
  studentId: string;
  admissionNo: string;
  rollNo: string;
  studentName: string;
  fatherName: string;
  motherName: string;
  className: string;
  dob: string;
  dobWords: string;
  address: string;
  mobile: string;
  srnOrPen: string;
  admissionDate: string;
  conduct: string;
  purpose: string;
  reasonForLeaving: string;
  leavingDate: string;
  promotedTo: string;
  workingDays: string;
  daysPresent: string;
  remarks: string;
  pendingFeeAtIssue: number;
  feeOverrideReason: string;
  includePhoto: boolean;
}
