export type GatePassOtpMode = 'free_hybrid' | 'auto_sms_with_fallback';

export type GatePassStatus = 'Pending' | 'Approved' | 'Exited' | 'Rejected' | 'Expired';

export type GatePassRequestSource = 'parent' | 'staff' | 'guard_walkin';

export type GatePassOtpDeliveryChannel =
  | 'in_app_push'
  | 'whatsapp_link'
  | 'sms_api'
  | 'whatsapp_api';

export interface GatePassConfig {
  otpMode: GatePassOtpMode;
  guardPortalEnabled: boolean;
  otpExpiryMinutes: number;
  maxWrongAttempts: number;
  allowWalkInAtGate: boolean;
  allowTeacherApproval: boolean;
  allowTeacherVerifyExit: boolean;
  smsProviderConfigured?: boolean;
  smsProviderName?: string;
  updatedAt?: string;
  updatedBy?: string;
}

export interface GatePassRecord {
  id: string;
  date: string;
  studentId: string;
  studentName: string;
  className: string;
  rollNumber?: string;
  fatherName?: string;
  parentMobile: string;
  studentPhoto?: string;
  pickupPersonName: string;
  pickupRelation: string;
  pickupMobile?: string;
  reason: string;
  requestSource: GatePassRequestSource;
  status: GatePassStatus;
  otpCode?: string;
  otpHiddenForGuard?: boolean;
  otpExpiresAtMs: number;
  otpExpiresAt: string;
  qrToken: string;
  wrongAttempts: number;
  locked: boolean;
  requestedBy: string;
  requestedAt: string;
  approvedBy?: string;
  approvedAt?: string;
  rejectedBy?: string;
  rejectedReason?: string;
  verifiedBy?: string;
  verifiedRole?: string;
  exitTime?: string;
  otpDeliveryChannel: GatePassOtpDeliveryChannel;
  smsProviderStatus?: 'not_used' | 'sent' | 'fallback_free' | 'failed';
  pushSentCount?: number;
  updatedAt?: string;
}
