/**
 * シフトの計算（画面にも DB にも依存しない純粋関数）。
 *
 * - 時刻は 0 時からの分。時間帯 h は [h*60, (h+1)*60)。
 * - 1 人が時間帯の一部だけいる場合は、いた割合（30 分なら 0.5 人）で数える。
 */

export interface ShiftItem {
  /** 確定シフトは Shift の id、画面で足したものは 'new:…' */
  key: string;
  staffId: string;
  storeId: string;
  date: string;
  startMin: number;
  endMin: number;
  /** 本人の希望（×）の外に入れた理由（確定シフト） */
  offWishReason?: string;
}

export type Plan = Record<string, ShiftItem>;
/** 下書き：key → 変更後のシフト（null は削除） */
export type Draft = Record<string, ShiftItem | null>;

export interface Edit {
  op: 'add' | 'update' | 'delete';
  /** update / delete の対象（確定シフトの id） */
  shiftId?: string;
  staffId: string;
  storeId: string;
  date: string;
  from?: { startMin: number; endMin: number };
  to?: { startMin: number; endMin: number };
  /** 希望外（×）に入れる理由 */
  reason?: string;
}

export interface RequirementCell {
  storeId: string;
  date: string;
  hour: number;
  requiredStaff: number;
  expectedOrders: number;
}

export const isNewKey = (k: string) => k.startsWith('new:');

let seq = 0;
export const newKey = () => `new:${Date.now().toString(36)}-${(seq++).toString(36)}`;

const WD = ['日', '月', '火', '水', '木', '金', '土'];
/** '2026-10-24' → '10/24(土)' */
export const dayLabel = (d: string) => {
  const dt = new Date(`${d}T00:00:00Z`);
  return `${dt.getUTCMonth() + 1}/${dt.getUTCDate()}(${WD[dt.getUTCDay()]})`;
};

export const fmtMin = (m: number) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
export const hoursOf = (s: { startMin: number; endMin: number }) => (s.endMin - s.startMin) / 60;

/** 確定シフトに下書きを重ねた結果。 */
export function overlay(official: Plan, draft: Draft): Plan {
  const out: Plan = { ...official };
  for (const [k, v] of Object.entries(draft)) {
    if (v === null) delete out[k];
    else out[k] = v;
  }
  return out;
}

/** 下書きを明細（追加・変更・削除）にする。元と同じに戻したものは出さない。 */
export function diffEdits(official: Plan, draft: Draft): Edit[] {
  const edits: Edit[] = [];
  for (const [k, v] of Object.entries(draft)) {
    const o = official[k];
    if (!o) {
      if (v) edits.push({ op: 'add', staffId: v.staffId, storeId: v.storeId, date: v.date, to: span(v) });
      continue;
    }
    if (v === null) {
      edits.push({ op: 'delete', shiftId: k, staffId: o.staffId, storeId: o.storeId, date: o.date, from: span(o) });
    } else if (v.startMin !== o.startMin || v.endMin !== o.endMin || v.storeId !== o.storeId) {
      edits.push({
        op: 'update', shiftId: k, staffId: o.staffId, storeId: v.storeId, date: o.date, from: span(o), to: span(v),
      });
    }
  }
  return edits.sort((a, b) => a.date.localeCompare(b.date) || a.storeId.localeCompare(b.storeId));
}

const span = (s: { startMin: number; endMin: number }) => ({ startMin: s.startMin, endMin: s.endMin });

/** 明細を確定シフトに当てたときの計画（承認前のプレビュー用）。 */
export function applyEditsToPlan(official: Plan, edits: Edit[]): Plan {
  const out: Plan = { ...official };
  for (const e of edits) {
    if (e.op === 'add' && e.to) {
      const k = `preview:${e.staffId}:${e.date}:${e.to.startMin}`;
      out[k] = { key: k, staffId: e.staffId, storeId: e.storeId, date: e.date, ...e.to };
    } else if (e.op === 'delete' && e.shiftId) {
      delete out[e.shiftId];
    } else if (e.op === 'update' && e.shiftId && e.to) {
      const o = out[e.shiftId];
      if (o) out[e.shiftId] = { ...o, storeId: e.storeId, ...e.to };
    }
  }
  return out;
}

/** 店舗・日の時間帯ごとの配置人数。 */
export function coverage(shifts: Iterable<ShiftItem>, storeId: string, date: string): Map<number, number> {
  const out = new Map<number, number>();
  for (const s of shifts) {
    if (s.storeId !== storeId || s.date !== date) continue;
    for (let h = Math.floor(s.startMin / 60); h * 60 < s.endMin; h++) {
      const cover = (Math.min(s.endMin, (h + 1) * 60) - Math.max(s.startMin, h * 60)) / 60;
      if (cover > 0) out.set(h, (out.get(h) ?? 0) + cover);
    }
  }
  return out;
}

export interface HourGap {
  hour: number;
  required: number;
  assigned: number;
  /** 配置 − 必要（マイナスは不足） */
  gap: number;
  expectedOrders: number;
}

/** 必要人数がある時間帯（＝営業時間）ごとの過不足。 */
export function hourGaps(
  shifts: Iterable<ShiftItem>,
  reqs: RequirementCell[],
  storeId: string,
  date: string,
): HourGap[] {
  const cov = coverage(shifts, storeId, date);
  return reqs
    .filter((r) => r.storeId === storeId && r.date === date)
    .sort((a, b) => a.hour - b.hour)
    .map((r) => {
      const assigned = round2(cov.get(r.hour) ?? 0);
      return { hour: r.hour, required: r.requiredStaff, assigned, gap: round2(assigned - r.requiredStaff), expectedOrders: r.expectedOrders };
    });
}

export interface GapSummary {
  /** 不足の人時（足りない人数 × 時間の合計） */
  shortHours: number;
  /** 余りの人時 */
  overHours: number;
  /** 不足がある時間帯の数 */
  shortSlots: number;
}

export function summarize(gaps: HourGap[]): GapSummary {
  let shortHours = 0, overHours = 0, shortSlots = 0;
  for (const g of gaps) {
    if (g.gap < 0) { shortHours += -g.gap; shortSlots++; }
    else overHours += g.gap;
  }
  return { shortHours: round2(shortHours), overHours: round2(overHours), shortSlots };
}

/** その店舗で働くシフトの人件費（円）。 */
export function laborCost(
  shifts: Iterable<ShiftItem>,
  costOf: (staffId: string) => number,
  storeId: string,
  date?: string,
): number {
  let yen = 0;
  for (const s of shifts) {
    if (s.storeId !== storeId || (date && s.date !== date)) continue;
    yen += hoursOf(s) * costOf(s.staffId);
  }
  return Math.round(yen);
}

/** 全店 × 日の過不足（一覧の色分け用）。 */
export function storeDayMatrix(
  shifts: ShiftItem[],
  reqs: RequirementCell[],
  storeIds: string[],
  dates: string[],
): Map<string, GapSummary> {
  const out = new Map<string, GapSummary>();
  for (const st of storeIds)
    for (const d of dates) out.set(`${st}|${d}`, summarize(hourGaps(shifts, reqs, st, d)));
  return out;
}

export interface Overlap {
  staffId: string;
  date: string;
  a: ShiftItem;
  b: ShiftItem;
}

/** 同じ人が同じ日に時間の重なるシフトを持っていないか（店舗をまたいでも見る）。 */
export function findOverlaps(shifts: Iterable<ShiftItem>, only?: (s: ShiftItem) => boolean): Overlap[] {
  const byPerson = new Map<string, ShiftItem[]>();
  for (const s of shifts) {
    const k = `${s.staffId}|${s.date}`;
    const list = byPerson.get(k) ?? [];
    list.push(s);
    byPerson.set(k, list);
  }
  const out: Overlap[] = [];
  for (const list of byPerson.values()) {
    list.sort((x, y) => x.startMin - y.startMin);
    for (let i = 0; i < list.length; i++)
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i], b = list[j];
        if (b.startMin >= a.endMin) break;
        if (!only || only(a) || only(b)) out.push({ staffId: a.staffId, date: a.date, a, b });
      }
  }
  return out;
}

/** 時刻を 30 分単位・営業時間内に丸める。 */
export function clampSpan(startMin: number, endMin: number, openMin: number, closeMin: number) {
  const snap = (m: number) => Math.round(m / 30) * 30;
  let s = Math.max(openMin, Math.min(snap(startMin), closeMin - 30));
  let e = Math.min(closeMin, Math.max(snap(endMin), s + 30));
  if (e <= s) e = s + 30;
  if (e > closeMin) { e = closeMin; s = Math.min(s, e - 30); }
  return { startMin: s, endMin: e };
}

/**
 * その人がその日、ほかの店（または同じ店）でいつ働いているか。
 * 応援候補を選ぶときに「空いているか」を見るため。
 */
export function busySpans(shifts: Iterable<ShiftItem>, staffId: string, date: string): ShiftItem[] {
  return [...shifts].filter((s) => s.staffId === staffId && s.date === date).sort((a, b) => a.startMin - b.startMin);
}

const round2 = (n: number) => Math.round(n * 100) / 100;
