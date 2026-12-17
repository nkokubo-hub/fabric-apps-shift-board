import type { ShiftItem } from './model';
import { monthDates, monthOf } from './periods';
import { weekdayOf, type Rule } from './rules';

/**
 * シフトの型（早番・中番・遅番）と、本人の希望（画面にも DB にも依存しない）。
 *
 * 希望は月ごと・型ごとに、その月の 1 日から末日までの印：o＝入れる（◯）、t＝できれば避けたい（△）、x＝入れない（×）。
 * 希望を出していない人は「推定」：社員は全部 ◯、それ以外は勤務条件の時間帯に収まる型が ◯。
 */

export type Mark = 'o' | 't' | 'x';
export const MARK_LABEL: Record<Mark, string> = { o: '◯', t: '△', x: '×' };
export const MARK_TEXT: Record<Mark, string> = { o: '入れる', t: 'できれば避けたい', x: '入れない' };
export const nextMark = (m: Mark): Mark => (m === 'o' ? 't' : m === 't' ? 'x' : 'o');

export interface Pattern {
  name: string;
  startMin: number;
  endMin: number;
  sortOrder: number;
}

/** 型の名前 → 計画週の日（0〜6）ごとの印 */
export type WishMarks = Record<string, Mark[]>;

export interface Wish {
  marks: WishMarks;
  /** 提出＝本人が出した／推定＝出していないので勤務条件などから仮に作った */
  source: '提出' | '推定';
  submittedAt?: Date;
  note?: string;
}

const isMark = (v: unknown): v is Mark => v === 'o' || v === 't' || v === 'x';

/** marksJson を読む。知らない型・壊れた値は ◯ とみなす（希望が無いのと同じ扱い）。 */
/** days はその月の日数（印は 1 日から順）。 */
export function parseMarks(json: string | undefined, patternNames: string[], days: number): WishMarks {
  let raw: Record<string, unknown> = {};
  try {
    const v = JSON.parse(json ?? '');
    if (v && typeof v === 'object' && !Array.isArray(v)) raw = v as Record<string, unknown>;
  } catch {
    /* 壊れていたら全部 ◯ */
  }
  const out: WishMarks = {};
  for (const name of patternNames) {
    const s = typeof raw[name] === 'string' ? (raw[name] as string) : '';
    out[name] = Array.from({ length: days }, (_, i) => (isMark(s[i]) ? (s[i] as Mark) : 'o'));
  }
  return out;
}

export function serializeMarks(marks: WishMarks): string {
  return JSON.stringify(Object.fromEntries(Object.entries(marks).map(([k, v]) => [k, v.join('')])));
}

/** 社員（パート・アルバイト以外）。下書きで各時間帯に 1 人は置く */
export const isRegular = (employmentType?: string) => !!employmentType && employmentType !== 'パート・アルバイト';

/** 希望を出していない人の、仮の希望。 */
export function estimateWish(
  patterns: Pattern[],
  dates: string[],
  person: { employmentType?: string },
  rule: Rule | undefined,
): Wish {
  const marks: WishMarks = {};
  for (const p of patterns)
    marks[p.name] = dates.map((d) => {
      if (isRegular(person.employmentType) || !rule) return 'o';
      const w = rule.windows[weekdayOf(d)];
      if (!w) return 'x';
      if (p.startMin >= w[0] && p.endMin <= w[1]) return 'o';
      // 型の半分以上がいつもの時間帯に重なる → できれば避けたい（短時間のパートは型をまるごとは入らないことが多い）
      const overlap = Math.min(p.endMin, w[1]) - Math.max(p.startMin, w[0]);
      return overlap * 2 >= p.endMin - p.startMin ? 't' : 'x';
    });
  return { marks, source: '推定' };
}

/** 同じ時刻の型（無ければ「変則」で undefined）。 */
export const matchPattern = (patterns: Pattern[], s: { startMin: number; endMin: number }) =>
  patterns.find((p) => p.startMin === s.startMin && p.endMin === s.endMin);

const RANK: Record<Mark, number> = { o: 0, t: 1, x: 2 };

/**
 * そのシフトが本人の希望でどの印になるか。
 * - 働く店の型と同じ時刻なら、その型の名前の印（応援先の店でも、名前で所属店の希望を見る）
 * - 変則なら、所属店の型のうち時間を含むものの一番よい印。どれにも収まらなければ ×
 */
export function markOf(wish: Wish, homePatterns: Pattern[], shiftStorePatterns: Pattern[], s: ShiftItem, dayIndex: number): Mark {
  const exact = matchPattern(shiftStorePatterns, s);
  if (exact && wish.marks[exact.name]) return wish.marks[exact.name][dayIndex] ?? 'o';
  let best: Mark = 'x';
  for (const p of homePatterns) {
    if (s.startMin < p.startMin || s.endMin > p.endMin) continue;
    const m = wish.marks[p.name]?.[dayIndex] ?? 'o';
    if (RANK[m] < RANK[best]) best = m;
  }
  return best;
}

/** 型の名前の頭文字（早・中・遅） */
export const shortName = (name: string) => name.charAt(0);

export interface WishContext {
  /** 扱う範囲の全日（この外の日付は希望を引かない） */
  dates: string[];
  patterns: Map<string, Pattern[]>;
  /** 月（'2026-11'）→ 従業員（Staff.id）→ 本人が出した希望 */
  wishesByMonth: Map<string, Map<string, Wish>>;
  staffById: Map<string, { homeStoreId: string; employmentType?: string }>;
  rules: Map<string, Rule>;
}

/** 印の位置：その月の何日目か（0 始まり） */
const dayIndex = (date: string) => Number(date.slice(8, 10)) - 1;

/**
 * 画面で使う希望の引き方をまとめる。希望は月ごと（印はその月の 1 日から順）。
 * - wishOf：その月に出した希望。出していなければ推定
 * - markOfShift：シフトがその人の希望でどの印か（型がない店・範囲の外なら undefined）
 * - bestPattern：おやすみの人を足すときの型（◯ → △ の順、無ければ先頭）
 */
export function wishLookup(ctx: WishContext) {
  const cache = new Map<string, Wish>();
  const inRange = new Set(ctx.dates);
  const homePatterns = (staffId: string) => ctx.patterns.get(ctx.staffById.get(staffId)?.homeStoreId ?? '') ?? [];
  const wishOf = (staffId: string, month: string): Wish => {
    const hit = ctx.wishesByMonth.get(month)?.get(staffId) ?? cache.get(`${staffId}|${month}`);
    if (hit) return hit;
    const w = estimateWish(homePatterns(staffId), monthDates(month), ctx.staffById.get(staffId) ?? {}, ctx.rules.get(staffId));
    cache.set(`${staffId}|${month}`, w);
    return w;
  };
  const markOfShift = (s: ShiftItem): { mark: Mark; source: Wish['source'] } | undefined => {
    const home = homePatterns(s.staffId);
    if (!inRange.has(s.date) || !home.length) return undefined;
    const w = wishOf(s.staffId, monthOf(s.date));
    if (w.source === '推定') {
      // 希望が未提出なら、いつもの時間帯に収まるシフトは ◯（短時間の変則シフトを希望外と言わない）
      const win = ctx.rules.get(s.staffId)?.windows[weekdayOf(s.date)];
      if (win && s.startMin >= win[0] && s.endMin <= win[1]) return { mark: 'o', source: w.source };
    }
    return { mark: markOf(w, home, ctx.patterns.get(s.storeId) ?? [], s, dayIndex(s.date)), source: w.source };
  };
  const dayMarks = (staffId: string, date: string) => {
    if (!inRange.has(date)) return [];
    const w = wishOf(staffId, monthOf(date));
    return homePatterns(staffId).map((p) => ({ name: p.name, mark: w.marks[p.name]?.[dayIndex(date)] ?? ('o' as Mark) }));
  };
  const bestPattern = (staffId: string, storeId: string, date: string): Pattern | undefined => {
    const pats = ctx.patterns.get(storeId) ?? [];
    if (!pats.length) return undefined;
    if (!inRange.has(date)) return pats[0];
    const w = wishOf(staffId, monthOf(date));
    const m = (p: Pattern) => RANK[w.marks[p.name]?.[dayIndex(date)] ?? 'o'];
    return [...pats].sort((a, b) => m(a) - m(b) || a.sortOrder - b.sortOrder)[0];
  };
  return { wishOf, markOfShift, dayMarks, bestPattern, homePatterns };
}

export type WishLookup = ReturnType<typeof wishLookup>;

/** 下書きでは、推定の × は「できれば避けたい」とみなす（本人が出した × だけ必ず守る） */
export const softenEstimated = (w: Wish): Wish =>
  w.source === '提出' ? w : { ...w, marks: Object.fromEntries(Object.entries(w.marks).map(([k, v]) => [k, v.map((m) => (m === 'x' ? 't' : m))])) };
