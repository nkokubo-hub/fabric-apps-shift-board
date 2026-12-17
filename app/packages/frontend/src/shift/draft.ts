import { coverage, newKey, type Draft, type Plan, type RequirementCell, type ShiftItem } from './model';
import { weekStart } from './periods';
import { checkShift, type Rule } from './rules';
import { isRegular, type Pattern, type Wish } from './wishes';

/**
 * 希望と必要人数から、1 店舗・計画週の下書きを作る（純粋関数）。
 *
 * 必ず守る：× の型には入れない／勤務条件の「設定」と週の上限／1 日 1 回／よその店のシフトと重ねない。
 * 入れる順：
 *   1. 営業中の各時間帯に、社員（パート・アルバイト以外）を 1 人置く
 *   2. 不足の大きい（日, 時間帯）から順に、その時間帯を含む型に 1 人ずつ入れる。
 *      ◯ の人から、週の時間が少ない人を先に。◯ で足りないときだけ △ の人
 * 半端（0.5 人未満）の不足は追わない。シフトは必ず型の時刻になる。
 */

export interface DraftPerson {
  id: string;
  homeStoreId: string;
  employmentType?: string;
}

export interface DraftResult {
  shifts: ShiftItem[];
  /** 埋められなかった時間帯（不足の人数） */
  unfilled: { date: string; hour: number; short: number }[];
}

const MIN_SHORT = 0.5;

/** 型が時間帯 h を何人分（0〜1）埋めるか */
const coverOf = (p: Pattern, h: number) => Math.max(0, Math.min(p.endMin, (h + 1) * 60) - Math.max(p.startMin, h * 60)) / 60;

export function buildDraft(args: {
  storeId: string;
  dates: string[];
  patterns: Pattern[];
  reqs: RequirementCell[];
  /** 下書きに入れてよい人（ふつうはその店の所属スタッフ） */
  staff: DraftPerson[];
  wishOf: (staffId: string) => Wish;
  ruleOf: (staffId: string) => Rule | undefined;
  /** 置き換えないシフト（よその店での勤務、よその店からの応援など）。重ねない。この店のものは配置に数える */
  busy: ShiftItem[];
}): DraftResult {
  const { storeId, dates, patterns, staff, wishOf, ruleOf, busy } = args;
  const reqs = args.reqs.filter((r) => r.storeId === storeId && dates.includes(r.date));
  const out: ShiftItem[] = [];
  /** 人 × 週（月曜）ごとの勤務時間（分）。週の上限も、偏らないように入れる順も、その日を含む週で数える */
  const minutes = new Map<string, number>();
  const wk = (id: string, date: string) => `${id}|${weekStart(date)}`;
  // 置き換えないシフト（よその店での勤務、月をまたぐ週の前後の月の分）も、その人のその週の時間に数える
  for (const b of busy) minutes.set(wk(b.staffId, b.date), (minutes.get(wk(b.staffId, b.date)) ?? 0) + b.endMin - b.startMin);
  const taken = new Set<string>();
  const pats = [...patterns].sort((a, b) => a.sortOrder - b.sortOrder);

  const markFor = (id: string, date: string, p: Pattern) => wishOf(id).marks[p.name]?.[dates.indexOf(date)] ?? 'o';

  const canTake = (person: DraftPerson, date: string, p: Pattern, allowT: boolean) => {
    if (taken.has(`${person.id}|${date}`)) return false;
    const m = markFor(person.id, date, p);
    if (m === 'x' || (m === 't' && !allowT)) return false;
    if (busy.some((b) => b.staffId === person.id && b.date === date && b.startMin < p.endMin && p.startMin < b.endMin)) return false;
    const rule = ruleOf(person.id);
    const shift: ShiftItem = { key: '', staffId: person.id, storeId, date, startMin: p.startMin, endMin: p.endMin };
    if (rule?.source === '設定' && checkShift(rule, shift).length) return false;
    const cap = rule?.maxWeeklyMinutes;
    if (cap !== undefined && (minutes.get(wk(person.id, date)) ?? 0) + p.endMin - p.startMin > cap) return false;
    return true;
  };

  const assign = (person: DraftPerson, date: string, p: Pattern) => {
    out.push({ key: newKey(), staffId: person.id, storeId, date, startMin: p.startMin, endMin: p.endMin });
    minutes.set(wk(person.id, date), (minutes.get(wk(person.id, date)) ?? 0) + p.endMin - p.startMin);
    taken.add(`${person.id}|${date}`);
  };

  /** 候補から 1 組（人, 型）を選ぶ。◯ を先に、週の時間が少ない人、よく埋まる型の順 */
  const pick = (people: DraftPerson[], date: string, usable: Pattern[], gain: (p: Pattern) => number) => {
    for (const allowT of [false, true]) {
      let best: { person: DraftPerson; p: Pattern; mins: number; g: number } | null = null;
      for (const p of usable)
        for (const person of people) {
          if (!canTake(person, date, p, allowT)) continue;
          const mins = minutes.get(wk(person.id, date)) ?? 0;
          const g = gain(p);
          if (!best || mins < best.mins || (mins === best.mins && g > best.g)) best = { person, p, mins, g };
        }
      if (best) return best;
    }
    return null;
  };

  // 1. 各時間帯に社員を 1 人
  const leads = staff.filter((s) => isRegular(s.employmentType));
  for (const date of dates) {
    const hours = reqs.filter((r) => r.date === date && r.requiredStaff > 0).map((r) => r.hour).sort((a, b) => a - b);
    const leadCovered = (h: number) => out.some((s) => s.date === date && leads.some((l) => l.id === s.staffId) && s.startMin < (h + 1) * 60 && s.endMin > h * 60);
    for (const h of hours) {
      if (leadCovered(h)) continue;
      const usable = pats.filter((p) => coverOf(p, h) >= MIN_SHORT);
      const b = pick(leads, date, usable, (p) => hours.filter((x) => !leadCovered(x) && coverOf(p, x) > 0).length);
      if (b) assign(b.person, date, b.p);
    }
  }

  // 2. 不足の大きいところから
  const stuck = new Set<string>();
  const fixedHere = busy.filter((b) => b.storeId === storeId);
  const shortOf = (date: string, hour: number, required: number) =>
    required - (coverage([...fixedHere, ...out], storeId, date).get(hour) ?? 0);
  for (let guard = 0; guard < 2000; guard++) {
    let worst: { r: RequirementCell; short: number } | null = null;
    for (const r of reqs) {
      if (stuck.has(`${r.date}|${r.hour}`)) continue;
      const short = shortOf(r.date, r.hour, r.requiredStaff);
      if (short >= MIN_SHORT && (!worst || short > worst.short)) worst = { r, short };
    }
    if (!worst) break;
    const { date, hour } = worst.r;
    const dayReqs = reqs.filter((r) => r.date === date);
    const usable = pats.filter((p) => coverOf(p, hour) >= MIN_SHORT);
    const b = pick(staff, date, usable, (p) =>
      dayReqs.reduce((g, r) => g + Math.min(coverOf(p, r.hour), Math.max(0, shortOf(date, r.hour, r.requiredStaff))), 0),
    );
    if (b) assign(b.person, date, b.p);
    else stuck.add(`${date}|${hour}`);
  }

  const unfilled = reqs
    .map((r) => ({ date: r.date, hour: r.hour, short: Math.round(shortOf(r.date, r.hour, r.requiredStaff) * 100) / 100 }))
    .filter((u) => u.short > 0)
    .sort((a, b) => a.date.localeCompare(b.date) || a.hour - b.hour);
  return { shifts: out, unfilled };
}

/**
 * 今の計画（確定＋下書き）のうち、その店・計画週の「所属スタッフがその店で働くシフト」を
 * 作った下書きで置き換える。確定シフトと同じもの（人・日・時刻）はそのまま残すので、変更案には違いだけが出る。
 */
export function replaceWithDraft(args: {
  official: Plan;
  draft: Draft;
  plan: Plan;
  storeId: string;
  dates: string[];
  homeOf: (staffId: string) => string | undefined;
  generated: ShiftItem[];
}): Draft {
  const { official, plan, storeId, dates, homeOf, generated } = args;
  const next: Draft = { ...args.draft };
  const same = (a: ShiftItem, b: ShiftItem) =>
    a.staffId === b.staffId && a.date === b.date && a.startMin === b.startMin && a.endMin === b.endMin && a.storeId === b.storeId;
  const left = [...generated];
  for (const s of Object.values(plan)) {
    if (s.storeId !== storeId || !dates.includes(s.date) || homeOf(s.staffId) !== storeId) continue;
    const i = left.findIndex((g) => same(g, s));
    const o = official[s.key];
    if (i >= 0 && o && same(o, s)) {
      left.splice(i, 1);
      delete next[s.key]; // 確定のまま
    } else if (o) next[s.key] = null;
    else delete next[s.key];
  }
  for (const g of left) next[g.key] = g;
  return next;
}

/**
 * 置き換えの対象外（draft の busy に渡す）：
 * - その期間の、その店で働く所属スタッフ以外のシフト（よその店での勤務・よその店からの応援）
 * - 期間の外だが、期間と同じ週（月〜日）のシフト（週の上限に数える）
 */
export function keptShifts(plan: Plan, storeId: string, dates: string[], homeOf: (staffId: string) => string | undefined) {
  const inDates = new Set(dates);
  const weeks = new Set(dates.map(weekStart));
  return Object.values(plan).filter((s) =>
    inDates.has(s.date) ? !(s.storeId === storeId && homeOf(s.staffId) === storeId) : weeks.has(weekStart(s.date)),
  );
}
