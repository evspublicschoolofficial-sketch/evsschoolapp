export interface StaffDeactivationEntry {
  key: string;
  userId: string;
  username: string;
  name: string;
  designation: string;
  active: boolean;
  deactivatedAt: string;
  deactivatedBy: string;
  reactivatedAt?: string;
  reactivatedBy?: string;
  handoverKey?: string;
  reason?: string;
}

export interface StaffHandoverPendingSummary {
  pendingTasksCount: number;
  pendingTaskTitles: string[];
  incompleteCopiesCount: number;
  assignedClasses: string[];
  assignedSubjects: string[];
  feeReceiptsCount: number;
  feeCollectedTotal: number;
  pendingFollowupsCount: number;
}

export interface StaffHandoverChecklist {
  loginDeactivated: boolean;
  copiesHandedOver: boolean;
  feesVerified: boolean;
  dataReturned: boolean;
  idCardKeysReturned: boolean;
}

export interface StaffHandoverRecord {
  recordKey: string;
  handoverNo: string;
  sequenceNo: number;
  session: string;
  createdAt: string;
  exitDate: string;
  staffUserId: string;
  staffUsername: string;
  staffName: string;
  staffDesignation: string;
  staffMobile: string;
  handoverToUserId: string;
  handoverToUsername: string;
  handoverToName: string;
  handoverToDesignation: string;
  reason: string;
  notes: string;
  checklist: StaffHandoverChecklist;
  pendingSummary: StaffHandoverPendingSummary;
  processedBy: string;
  status: 'completed';
}

export interface SubmitStaffHandoverPayload {
  staffUserId: string;
  staffUsername: string;
  staffName: string;
  staffDesignation: string;
  staffMobile: string;
  handoverToUserId: string;
  handoverToUsername: string;
  handoverToName: string;
  handoverToDesignation: string;
  session: string;
  exitDate: string;
  reason: string;
  notes: string;
  checklist: StaffHandoverChecklist;
  pendingSummary: StaffHandoverPendingSummary;
}
