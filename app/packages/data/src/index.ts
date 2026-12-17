import { AppSetting, AppUser, PeriodConfirmation, Proposal, ProposalEdit, Requirement, Shift, ShiftPattern, ShiftWish, Staff, StaffCost, StaffRule, Store } from './Shift.js';
import type { UniversalAppSchema } from '@rayfin-app/shared';

/**
 * アプリのデータスキーマ。`@rayfin-app/shared` の `UniversalAppSchema` と必ずそろえる
 * （そろっていないと `client.data.<Entity>` の型が付かない）。
 */
export type { UniversalAppSchema };
export { AppSetting, AppUser, PeriodConfirmation, Proposal, ProposalEdit, Requirement, Shift, ShiftPattern, ShiftWish, Staff, StaffCost, StaffRule, Store };

export const schema = [Store, Staff, StaffCost, Requirement, Shift, Proposal, ProposalEdit, StaffRule, AppUser, AppSetting, ShiftPattern, ShiftWish, PeriodConfirmation];
