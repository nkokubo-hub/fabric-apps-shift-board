import { authenticated, date, entity, int, set, text, uuid } from '@microsoft/rayfin-core';

/**
 * シフト調整ボードのエンティティ。
 *
 * - Store / Staff / Requirement はノートブック（nb02）が作った取込ファイルから入る。
 * - Shift がシフトの原本。画面から変更案 → 承認（または直接確定）で書き換わる。
 * - 行どうしは uuid 文字列の列（storeId, staffId …）で結合する。
 * - 時刻は 0 時からの分（540 = 9:00）、日付は 'YYYY-MM-DD'。
 */

@entity()
@authenticated('*')
export class Store {
  @uuid() id!: string;
  @text({ min: 1, max: 10 }) storeCode!: string;
  @text({ min: 1, max: 100 }) name!: string;
  @text({ optional: true, max: 50 }) areaType?: string;
  /** 地方（応援を頼める範囲の目安） */
  @text({ optional: true, max: 20 }) region?: string;
  @int() openMin!: number;
  @int() closeMin!: number;
}

@entity()
@authenticated('*')
export class Staff {
  @uuid() id!: string;
  @text({ min: 1, max: 20 }) employeeCode!: string;
  @text({ min: 1, max: 100 }) name!: string;
  @text({ max: 36 }) homeStoreId!: string;
  @text({ optional: true, max: 50 }) employmentType?: string;
  @text({ optional: true, max: 50 }) jobTitle?: string;
  // 時給はここに置かない（だれでも読めてしまうため）。StaffCost を見る
}

/**
 * 時給（円 / 時間。パートは時給、社員は月給 ÷ 160）。従業員 × 見てよい人 の行で持つ。
 * - 読めるのは viewerEmail が自分の行だけ（サーバー側のポリシー。行レベルの絞り込み）
 * - 見てよい人＝店長・エリアマネージャー・管理者。スタッフの行は作らない
 * - API からは書けない（create / update / delete を許可していない）。ノートブック nb03 が SQL で直接書く
 */
@entity()
@authenticated('read', { policy: (claims, item) => claims.email.eq(item.viewerEmail) })
export class StaffCost {
  @uuid() id!: string;
  @text({ max: 36 }) staffId!: string;
  @text({ max: 200 }) viewerEmail!: string;
  @int() hourlyCost!: number;
}

/** 店舗 × 日 × 時間帯の必要人数（ノートブックの計算結果）。 */
@entity()
@authenticated('*')
export class Requirement {
  @uuid() id!: string;
  @text({ max: 36 }) storeId!: string;
  @text({ min: 10, max: 10 }) date!: string;
  @int() hour!: number;
  @int() requiredStaff!: number;
  /** 過去 8 週の同じ曜日区分・時間帯の平均客数 × 100（小数を整数で持つ） */
  @int() expectedOrdersX100!: number;
}

/** 確定シフト（原本）。勤務先の店舗 storeId が所属店舗と違えば「応援」。 */
@entity()
@authenticated('*')
export class Shift {
  @uuid() id!: string;
  @text({ max: 36 }) staffId!: string;
  @text({ max: 36 }) storeId!: string;
  @text({ min: 10, max: 10 }) date!: string;
  @int() startMin!: number;
  @int() endMin!: number;
  /** 本人の希望（×）の外に入れたときの理由。本人の「わたしのシフト」に出る */
  @text({ optional: true, max: 200 }) offWishReason?: string;
}

/**
 * 店ごとのシフトの型（早番・中番・遅番）。ノートブックが過去の勤怠から作る。
 * name は日本語なので @set にしない（mssql の CHECK 制約で文字化けするため）。
 */
@entity()
@authenticated('*')
export class ShiftPattern {
  @uuid() id!: string;
  @text({ max: 36 }) storeId!: string;
  @text({ min: 1, max: 10 }) name!: string;
  @int() startMin!: number;
  @int() endMin!: number;
  @int() sortOrder!: number;
}

/**
 * スタッフ本人の希望（月ごと）。marksJson は {"早番":"oo-xooo…", …}：型ごとに、その月の 1 日から末日までの印。
 * o＝入れる、t＝できれば避けたい（△）、x＝入れない。
 */
@entity()
@authenticated('*')
export class ShiftWish {
  @uuid() id!: string;
  @text({ min: 1, max: 20 }) employeeCode!: string;
  /** 対象の月（'2026-11'） */
  @text({ min: 7, max: 7 }) month!: string;
  @text({ max: 300 }) marksJson!: string;
  @text({ optional: true, max: 200 }) note?: string;
  @date() submittedAt!: Date;
  @text({ optional: true, max: 200 }) updatedBy?: string;
}

/**
 * 店 × 月の確定の記録。1 行あれば、その店のその月は確定（スタッフの画面に出る）。
 * 書けるのは店長（自店）・エリアマネージャー・管理者（アプリ側で確かめる）。
 */
@entity()
@authenticated('*')
export class PeriodConfirmation {
  @uuid() id!: string;
  @uuid() storeId!: string;
  /** '2026-11' */
  @text({ min: 7, max: 7 }) month!: string;
  @date() confirmedAt!: Date;
  @text({ max: 200 }) confirmedBy!: string;
}

/** 変更案。作成者のメールはサインイン中の本人でなければ保存できない。 */
@entity()
@authenticated('create', { policy: (claims, item) => claims.email.eq(item.authorEmail) })
@authenticated(['read', 'update', 'delete'])
export class Proposal {
  @uuid() id!: string;
  @text({ min: 1, max: 200 }) title!: string;
  @text({ max: 200 }) authorEmail!: string;
  @text({ max: 100 }) authorName!: string;
  /** 変更案を作った店舗（画面で開いていた店舗） */
  @text({ max: 36 }) storeId!: string;
  @set({ default: 'pending' }, 'pending', 'approved', 'rejected', 'confirmed')
  status!: 'pending' | 'approved' | 'rejected' | 'confirmed';
  @text({ optional: true, max: 200 }) deciderEmail?: string;
  @text({ optional: true, max: 100 }) deciderName?: string;
  @date({ optional: true }) decidedAt?: Date;
  @text({ optional: true, max: 400 }) comment?: string;
  @date() createdAt!: Date;
}

/**
 * 変更案の明細 1 行 = シフト 1 本の追加・変更・削除。
 * 変更・削除は shiftId と変更前の時刻を持ち、承認時に原本と突き合わせる。
 */
@entity()
@authenticated('*')
export class ProposalEdit {
  @uuid() id!: string;
  @text({ max: 36 }) proposalId!: string;
  @set('add', 'update', 'delete') op!: 'add' | 'update' | 'delete';
  @text({ optional: true, max: 36 }) shiftId?: string;
  @text({ max: 36 }) staffId!: string;
  @text({ max: 36 }) storeId!: string;
  @text({ min: 10, max: 10 }) date!: string;
  @int({ optional: true }) fromStartMin?: number;
  @int({ optional: true }) fromEndMin?: number;
  @int({ optional: true }) toStartMin?: number;
  @int({ optional: true }) toEndMin?: number;
  /** 希望外（×）に入れる理由 */
  @text({ optional: true, max: 200 }) reason?: string;
}

/**
 * 勤務条件（従業員ごと）。取込でも消えないよう従業員番号で持つ。
 * windowsJson は曜日（0=日〜6=土）ごとの [開始分, 終了分] または null（勤務不可）の配列。
 * source：'推定'（ノートブックが過去の勤務から作った目安）／'設定'（店長・本人が直したもの）
 */
@entity()
@authenticated('*')
export class StaffRule {
  @uuid() id!: string;
  @text({ min: 1, max: 20 }) employeeCode!: string;
  @text({ max: 400 }) windowsJson!: string;
  @int({ optional: true }) maxWeeklyMinutes?: number;
  /** カンマ区切り（例：学生,平日のみ） */
  @text({ optional: true, max: 200 }) tags?: string;
  @text({ optional: true, max: 200 }) note?: string;
  @set({ default: '推定' }, '推定', '設定') source!: '推定' | '設定';
  @text({ optional: true, max: 200 }) updatedBy?: string;
}

/** アプリの利用者と役割。店長は担当店舗（storeId）を持つ。 */
@entity()
@authenticated('*')
export class AppUser {
  @uuid() id!: string;
  @text({ min: 3, max: 200 }) email!: string;
  @text({ min: 1, max: 100 }) name!: string;
  @set({ default: 'スタッフ' }, 'スタッフ', '店長', 'エリアマネージャー', '管理者')
  role!: 'スタッフ' | '店長' | 'エリアマネージャー' | '管理者';
  @text({ optional: true, max: 36 }) storeId?: string;
  /** スタッフ本人の従業員番号（自分のシフトの変更申請に使う） */
  @text({ optional: true, max: 20 }) employeeCode?: string;
}

/** キー：asOfDate / wishLeadMonths / confirmLeadDays / requestDeadlineDays / importedAt / lastPlanChange / params（JSON） */
@entity()
@authenticated('*')
export class AppSetting {
  @uuid() id!: string;
  @text({ min: 1, max: 50 }) key!: string;
  @text({ max: 2000 }) value!: string;
}
