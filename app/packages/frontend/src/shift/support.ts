import { weekStart } from './periods';
import { clampSpan, coverage, hourGaps, hoursOf, newKey, type RequirementCell, type ShiftItem } from './model';
import { checkShift, weekdayOf, type Rule } from './rules';

/**
 * 「よその店から応援を呼ぶ」の候補を出す（純粋関数）。
 *
 * 1. 不足している時間帯（target の店・日）をまとめる
 * 2. よその店の人について、その日のシフトを見る
 *    - よその店で働いていて、その店が抜けても不足にならない → シフトごと応援に回す案
 *    - その日休み → 不足の時間帯に 4 時間入れる案
 * 3. 不足を多く埋められる順、所属店の余りが多い順に並べる
 */
export interface SupportCandidate {
  staffId: string;
  homeStoreId: string;
  kind: 'move' | 'add';
  /** move のとき動かすシフト */
  shift?: ShiftItem;
  /** 応援先での時間（営業時間に丸めたもの） */
  span: { startMin: number; endMin: number };
  /** 応援先の不足をどれだけ埋めるか（人時） */
  fills: number;
  /** move のとき、抜けたあと所属店で一番苦しい時間帯の過不足（0 以上なら不足にならない） */
  homeMinGapAfter?: number;
}

export function shortageWindow(
  shifts: ShiftItem[],
  reqs: RequirementCell[],
  storeId: string,
  date: string,
): { startMin: number; endMin: number } | null {
  const short = hourGaps(shifts, reqs, storeId, date).filter((g) => g.gap < 0);
  if (!short.length) return null;
  return { startMin: short[0].hour * 60, endMin: (short[short.length - 1].hour + 1) * 60 };
}

function fillsFor(shifts: ShiftItem[], reqs: RequirementCell[], storeId: string, date: string, span: { startMin: number; endMin: number }) {
  const gaps = hourGaps(shifts, reqs, storeId, date);
  let filled = 0;
  for (const g of gaps) {
    if (g.gap >= 0) continue;
    const cover = (Math.min(span.endMin, (g.hour + 1) * 60) - Math.max(span.startMin, g.hour * 60)) / 60;
    if (cover > 0) filled += Math.min(cover, -g.gap);
  }
  return Math.round(filled * 100) / 100;
}

export function supportCandidates(args: {
  shifts: ShiftItem[];
  reqs: RequirementCell[];
  storeId: string;
  date: string;
  open: { openMin: number; closeMin: number };
  staff: { id: string; homeStoreId: string }[];
  /** 応援を頼める店か（例：同じ地方の店だけ）。省略するとすべての店 */
  storeFilter?: (storeId: string) => boolean;
  /** 勤務条件。合わない人（曜日・時間帯・週の上限）は候補に出さない */
  ruleOf?: (staffId: string) => Rule | undefined;
  limit?: number;
}): SupportCandidate[] {
  const { shifts, reqs, storeId, date, open, staff, storeFilter, ruleOf, limit = 12 } = args;
  const weeklyMin = (staffId: string, extra: number, minus = 0) =>
    shifts.filter((s) => s.staffId === staffId && weekStart(s.date) === weekStart(date)).reduce((m, s) => m + hoursOf(s) * 60, 0) + extra - minus;
  const fits = (staffId: string, s: ShiftItem, extraMin: number, minusMin = 0) => {
    const rule = ruleOf?.(staffId);
    if (!rule || rule.source === '推定') return true; // 推定の目安では候補から外さない
    if (checkShift(rule, s).length) return false;
    return rule.maxWeeklyMinutes === undefined || weeklyMin(staffId, extraMin, minusMin) <= rule.maxWeeklyMinutes;
  };
  const win = shortageWindow(shifts, reqs, storeId, date);
  if (!win) return [];
  const today = shifts.filter((s) => s.date === date);
  const out: SupportCandidate[] = [];

  for (const p of staff) {
    if (p.homeStoreId === storeId) continue;
    if (storeFilter && !storeFilter(p.homeStoreId)) continue;
    const mine = today.filter((s) => s.staffId === p.id);
    if (mine.some((s) => s.storeId === storeId)) continue; // もうこの店にいる

    if (mine.length === 0) {
      const r = ruleOf?.(p.id);
      const w = r && r.source === '設定' ? r.windows[weekdayOf(date)] : undefined;
      if (w === null) continue; // その曜日は入れない人
      const lo = Math.max(open.openMin, w?.[0] ?? 0);
      const hi = Math.min(open.closeMin, w?.[1] ?? 24 * 60);
      if (hi - lo < 120) continue;
      const mid = Math.min(Math.max((win.startMin + win.endMin) / 2, lo + 120), hi - 120);
      const span = clampSpan(mid - 120, mid + 120, lo, hi);
      const fills = fillsFor(shifts, reqs, storeId, date, span);
      const shift = { key: 'cand', staffId: p.id, storeId, date, ...span };
      if (fills > 0 && fits(p.id, shift, hoursOf(span) * 60))
        out.push({ staffId: p.id, homeStoreId: p.homeStoreId, kind: 'add', span, fills });
      continue;
    }
    if (mine.length !== 1) continue; // 1 日に複数のシフトがある人は手で調整する
    const s = mine[0];
    const span = clampSpan(s.startMin, s.endMin, open.openMin, open.closeMin);
    const fills = fillsFor(shifts, reqs, storeId, date, span);
    if (fills <= 0) continue;
    if (!fits(p.id, { ...s, storeId, ...span }, hoursOf(span) * 60, hoursOf(s) * 60)) continue;
    // 所属店から抜けた後の過不足
    const without = shifts.filter((x) => x.key !== s.key);
    const homeGaps = hourGaps(without, reqs, s.storeId, date);
    const cov = coverage([s], s.storeId, date);
    const affected = homeGaps.filter((g) => (cov.get(g.hour) ?? 0) > 0);
    const homeMinGapAfter = affected.length ? Math.min(...affected.map((g) => g.gap)) : 0;
    out.push({ staffId: p.id, homeStoreId: p.homeStoreId, kind: 'move', shift: s, span, fills, homeMinGapAfter });
  }

  const score = (c: SupportCandidate) => (c.kind === 'move' ? (c.homeMinGapAfter ?? 0) : -0.5);
  return out
    .filter((c) => c.kind === 'add' || (c.homeMinGapAfter ?? -1) >= 0)
    .sort((a, b) => score(b) - score(a) || b.fills - a.fills || a.staffId.localeCompare(b.staffId))
    .slice(0, limit);
}

/** 候補を下書きの 1 行にする。 */
export function candidateToShift(c: SupportCandidate, storeId: string, date: string): ShiftItem {
  if (c.kind === 'move' && c.shift) return { ...c.shift, storeId, ...c.span };
  return { key: newKey(), staffId: c.staffId, storeId, date, ...c.span };
}
