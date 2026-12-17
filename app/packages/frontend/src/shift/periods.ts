import type { Plan } from './model';

/**
 * 1 か月単位のシフト期間。日付は UTC の 'YYYY-MM-DD'、月は 'YYYY-MM'。
 * 月の状態（希望受付中 → 作成中 → 確定）は、日付と「確定したか」だけで決める。
 */
export type PeriodStatus = '希望受付中' | '作成中' | '確定';

const iso = (d: Date) => d.toISOString().slice(0, 10);
const first = (month: string) => new Date(`${month}-01T00:00:00Z`);

export const monthOf = (date: string) => date.slice(0, 7);

export function addMonths(month: string, n: number): string {
  const d = first(month);
  d.setUTCMonth(d.getUTCMonth() + n);
  return iso(d).slice(0, 7);
}

export function monthDates(month: string): string[] {
  const out: string[] = [];
  for (const d = first(month); iso(d).startsWith(month); d.setUTCDate(d.getUTCDate() + 1)) out.push(iso(d));
  return out;
}

/** 扱う範囲：今日の月から count か月 */
/** 扱う月の数。希望の締切が lead か月前なので、lead + 2 か月（最低 3）あれば、いつでも希望受付中の月が 1 つはある */
export const windowCount = (leadMonths: number) => Math.max(3, leadMonths + 2);

export const windowMonths = (asOf: string, count = 3) => Array.from({ length: count }, (_, i) => addMonths(monthOf(asOf), i));

/** 希望の締切（この日まで出せる）：leadMonths か月前の 1 日 */
export const wishDeadlineOf = (month: string, leadMonths: number) => `${addMonths(month, -leadMonths)}-01`;

/** 希望の受付が始まる日：その月が扱う範囲に入る日 */
export const wishOpensOf = (month: string, windowCount = 3) => `${addMonths(month, -(windowCount - 1))}-01`;

/** 確定の目安：月の初日の leadDays 日前 */
export function confirmTargetOf(month: string, leadDays: number): string {
  const d = first(month);
  d.setUTCDate(d.getUTCDate() - leadDays);
  return iso(d);
}

export function periodStatus(a: { month: string; asOf: string; confirmed: boolean; leadMonths: number }): PeriodStatus {
  if (a.confirmed) return '確定';
  return a.asOf <= wishDeadlineOf(a.month, a.leadMonths) ? '希望受付中' : '作成中';
}

/** その日を含む週の月曜 */
export function weekStart(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return iso(d);
}

export const confirmKey = (storeId: string, month: string) => `${storeId}|${month}`;

/** 確定していない（働く店 × 月の）シフトを除く。スタッフの画面で使う */
export function hideUnconfirmed(plan: Plan, confirmed: Set<string>): Plan {
  return Object.fromEntries(Object.entries(plan).filter(([, s]) => confirmed.has(confirmKey(s.storeId, monthOf(s.date)))));
}

/** 店 × 月の状態（Store の今日・確定・締切の設定から） */
export const statusOf = (store: { asOf: string; confirmed: Set<string>; wishLeadMonths: number }, storeId: string, month: string): PeriodStatus =>
  periodStatus({ month, asOf: store.asOf, confirmed: store.confirmed.has(confirmKey(storeId, month)), leadMonths: store.wishLeadMonths });
