/**
 * データ登録パッケージとフロントエンドで共有するレコードの型。
 * `@rayfin-app/data` の各エンティティと形をそろえること（ここでは装飾付きクラスを import しない）。
 */
export type Role = 'スタッフ' | '店長' | 'エリアマネージャー' | '管理者';
export type ProposalStatus = 'pending' | 'approved' | 'rejected' | 'confirmed';
export type EditOp = 'add' | 'update' | 'delete';

export interface StoreRecord {
  id: string;
  storeCode: string;
  name: string;
  areaType?: string;
  region?: string;
  openMin: number;
  closeMin: number;
}

export interface StaffRecord {
  id: string;
  employeeCode: string;
  name: string;
  homeStoreId: string;
  employmentType?: string;
  jobTitle?: string;
  /** 円 / 時間。DB の Staff には無く、読める人だけ StaffCost から画面側で付ける */
  hourlyCost?: number;
}

/** 時給（従業員 × 見てよい人）。読めるのは viewerEmail が自分の行だけ */
export interface StaffCostRecord {
  id: string;
  staffId: string;
  viewerEmail: string;
  hourlyCost: number;
}

export interface RequirementRecord {
  id: string;
  storeId: string;
  date: string;
  hour: number;
  requiredStaff: number;
  expectedOrdersX100: number;
}

export interface ShiftRecord {
  id: string;
  staffId: string;
  storeId: string;
  date: string;
  startMin: number;
  endMin: number;
  offWishReason?: string;
}

/** 店ごとのシフトの型（早番・中番・遅番） */
export interface ShiftPatternRecord {
  id: string;
  storeId: string;
  name: string;
  startMin: number;
  endMin: number;
  sortOrder: number;
}

/** 本人の希望（月ごと）。marksJson は {"早番":"oo-xooo…", ...}（o / t / x、その月の 1 日〜末日） */
export interface ShiftWishRecord {
  id: string;
  employeeCode: string;
  /** '2026-11' */
  month: string;
  marksJson: string;
  note?: string;
  submittedAt: Date;
  updatedBy?: string;
}

/** 店 × 月の確定の記録 */
export interface PeriodConfirmationRecord {
  id: string;
  storeId: string;
  /** '2026-11' */
  month: string;
  confirmedAt: Date;
  confirmedBy: string;
}

export interface ProposalRecord {
  id: string;
  title: string;
  authorEmail: string;
  authorName: string;
  storeId: string;
  status: ProposalStatus;
  deciderEmail?: string;
  deciderName?: string;
  decidedAt?: Date;
  comment?: string;
  createdAt: Date;
}

export interface ProposalEditRecord {
  id: string;
  proposalId: string;
  op: EditOp;
  shiftId?: string;
  staffId: string;
  storeId: string;
  date: string;
  fromStartMin?: number;
  fromEndMin?: number;
  toStartMin?: number;
  toEndMin?: number;
  reason?: string;
}

export interface StaffRuleRecord {
  id: string;
  employeeCode: string;
  windowsJson: string;
  maxWeeklyMinutes?: number;
  tags?: string;
  note?: string;
  source: '推定' | '設定';
  updatedBy?: string;
}

export interface AppUserRecord {
  id: string;
  email: string;
  name: string;
  role: Role;
  storeId?: string;
  employeeCode?: string;
}

export interface AppSettingRecord {
  id: string;
  key: string;
  value: string;
}

export type UniversalAppSchema = {
  Store: StoreRecord;
  Staff: StaffRecord;
  StaffCost: StaffCostRecord;
  Requirement: RequirementRecord;
  Shift: ShiftRecord;
  Proposal: ProposalRecord;
  ProposalEdit: ProposalEditRecord;
  StaffRule: StaffRuleRecord;
  AppUser: AppUserRecord;
  AppSetting: AppSettingRecord;
  ShiftPattern: ShiftPatternRecord;
  ShiftWish: ShiftWishRecord;
  PeriodConfirmation: PeriodConfirmationRecord;
};
