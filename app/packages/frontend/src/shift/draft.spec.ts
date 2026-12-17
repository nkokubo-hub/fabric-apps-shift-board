import { describe, expect, it } from 'vitest';

import { buildDraft, keptShifts } from './draft';
import { monthDates, weekStart } from './periods';
import { hourGaps, summarize, type RequirementCell, type ShiftItem } from './model';
import type { Rule } from './rules';
import type { Mark, Pattern, Wish } from './wishes';

const P: Pattern[] = [
  { name: '早番', startMin: 8 * 60, endMin: 14 * 60, sortOrder: 0 },
  { name: '遅番', startMin: 14 * 60, endMin: 20 * 60, sortOrder: 1 },
];
const WEEK = ['2026-10-19', '2026-10-20', '2026-10-21', '2026-10-22', '2026-10-23', '2026-10-24', '2026-10-25'];
const S = 'S1';

const reqs = (n: number, dates = WEEK): RequirementCell[] =>
  dates.flatMap((date) =>
    Array.from({ length: 12 }, (_, i) => ({ storeId: S, date, hour: 8 + i, requiredStaff: n, expectedOrders: 0 })),
  );
const all = (m: Mark): Wish => ({ source: '提出', marks: { 早番: Array(7).fill(m), 遅番: Array(7).fill(m) } });
const person = (id: string, employmentType = 'パート・アルバイト') => ({ id, homeStoreId: S, employmentType });

function run(over: Partial<Parameters<typeof buildDraft>[0]> = {}) {
  return buildDraft({
    storeId: S, dates: WEEK, patterns: P, reqs: reqs(1), staff: [person('a'), person('b')],
    wishOf: () => all('o'), ruleOf: () => undefined, busy: [], ...over,
  });
}

describe('buildDraft', () => {
  it('draft respects weekly cap in each week of a month', () => {
    const OCT = monthDates('2026-10');
    const cap: Rule = { windows: Array(7).fill([0, 1440]), maxWeeklyMinutes: 16 * 60, tags: [], source: '設定' };
    const r = buildDraft({
      storeId: S, dates: OCT, patterns: P, reqs: reqs(1, OCT), staff: [person('a')],
      wishOf: () => ({ source: '提出', marks: { 早番: Array(31).fill('o'), 遅番: Array(31).fill('o') } }),
      ruleOf: () => cap, busy: [],
    });
    const byWeek = new Map<string, number>();
    for (const x of r.shifts) byWeek.set(weekStart(x.date), (byWeek.get(weekStart(x.date)) ?? 0) + x.endMin - x.startMin);
    for (const m of byWeek.values()) expect(m).toBeLessThanOrEqual(960);
    expect(byWeek.size).toBeGreaterThanOrEqual(2);
  });
  it('counts shifts of the same week in the previous month toward the weekly cap', () => {
    const DEC = monthDates('2026-12');
    const cap: Rule = { windows: Array(7).fill([0, 1440]), maxWeeklyMinutes: 12 * 60, tags: [], source: '設定' };
    // 11/30(月) にもう 6 時間ずつ 2 本分（12 時間）働いている。12/1〜12/6 は同じ週なので、もう入れない
    const nov30: ShiftItem = { key: 'k', staffId: 'a', storeId: S, date: '2026-11-30', startMin: 8 * 60, endMin: 20 * 60 };
    const r = buildDraft({
      storeId: S, dates: DEC, patterns: P, reqs: reqs(1, DEC), staff: [person('a')],
      wishOf: () => ({ source: '提出', marks: { 早番: Array(31).fill('o'), 遅番: Array(31).fill('o') } }),
      ruleOf: () => cap, busy: [nov30],
    });
    expect(r.shifts.filter((x) => weekStart(x.date) === '2026-11-30')).toEqual([]);
    expect(r.shifts.some((x) => x.date === '2026-12-07')).toBe(true);
  });

  it('keeps shifts outside the month that share a week with it', () => {
    const home = (id: string) => (id === 'a' ? S : 'S2');
    const plan = {
      x: { key: 'x', staffId: 'a', storeId: S, date: '2026-11-30', startMin: 480, endMin: 840 },
      y: { key: 'y', staffId: 'a', storeId: S, date: '2026-12-02', startMin: 480, endMin: 840 },
      z: { key: 'z', staffId: 'a', storeId: S, date: '2026-11-22', startMin: 480, endMin: 840 },
    };
    expect(keptShifts(plan, S, monthDates('2026-12'), home).map((s) => s.key)).toEqual(['x']);
  });

  it('fills every hour when enough people want to work, using only patterns', () => {
    const r = run({ staff: [person('a'), person('b'), person('c'), person('d')] });
    for (const d of WEEK) expect(summarize(hourGaps(r.shifts, reqs(1), S, d)).shortHours).toBe(0);
    for (const s of r.shifts) expect(P.some((p) => p.startMin === s.startMin && p.endMin === s.endMin)).toBe(true);
    expect(r.unfilled).toEqual([]);
  });

  it('never puts anyone where they said x', () => {
    const wish: Record<string, Wish> = {
      a: { source: '提出', marks: { 早番: Array(7).fill('o'), 遅番: Array(7).fill('x') } },
      b: { source: '提出', marks: { 早番: Array(7).fill('x'), 遅番: Array(7).fill('x') } },
    };
    const r = run({ wishOf: (id) => wish[id] });
    expect(r.shifts.every((s) => s.staffId === 'a' && s.startMin === P[0].startMin)).toBe(true);
    expect(r.unfilled.length).toBeGreaterThan(0); // 遅番は誰も入れない → 埋まらない時間帯が出る
  });

  it('uses △ only when ◯ is not enough', () => {
    const wish: Record<string, Wish> = { a: all('o'), b: all('t'), c: all('o') };
    const r = run({ staff: [person('a'), person('b'), person('c')], wishOf: (id) => wish[id] });
    expect(r.shifts.some((s) => s.staffId === 'b')).toBe(false);
    const r2 = run({ staff: [person('a'), person('b')], wishOf: (id) => wish[id] });
    expect(r2.shifts.some((s) => s.staffId === 'b')).toBe(true);
  });

  it('spreads hours fairly between people with the same wishes', () => {
    const r = run({ staff: [person('a'), person('b'), person('c'), person('d')] });
    const mins = new Map<string, number>();
    for (const s of r.shifts) mins.set(s.staffId, (mins.get(s.staffId) ?? 0) + s.endMin - s.startMin);
    const v = [...mins.values()];
    expect(Math.max(...v) - Math.min(...v)).toBeLessThanOrEqual(360);
  });

  it('puts a regular employee in every hour first when one is available', () => {
    const r = run({
      reqs: reqs(2),
      staff: [person('boss', '正社員'), person('boss2', '正社員'), person('a'), person('b'), person('c'), person('d')],
    });
    const lead = new Set(['boss', 'boss2']);
    for (const d of WEEK)
      for (let h = 8; h < 20; h++)
        expect(r.shifts.some((s) => s.date === d && lead.has(s.staffId) && s.startMin <= h * 60 && s.endMin > h * 60)).toBe(true);
  });

  it('gives one shift per person per day and avoids their shifts at other stores', () => {
    const busy: ShiftItem[] = [{ key: 'x', staffId: 'a', storeId: 'S9', date: WEEK[0], startMin: 13 * 60, endMin: 18 * 60 }];
    const r = run({ reqs: reqs(3), staff: [person('a'), person('b')], busy });
    const perDay = new Map<string, number>();
    for (const s of r.shifts) perDay.set(`${s.staffId}|${s.date}`, (perDay.get(`${s.staffId}|${s.date}`) ?? 0) + 1);
    expect([...perDay.values()].every((n) => n === 1)).toBe(true);
    expect(r.shifts.some((s) => s.staffId === 'a' && s.date === WEEK[0])).toBe(false);
  });

  it('respects the weekly cap and set (設定) rule windows', () => {
    const capped: Rule = { windows: Array(7).fill([0, 1440]), maxWeeklyMinutes: 12 * 60, tags: [], source: '推定' };
    const noLate: Rule = { windows: Array(7).fill([8 * 60, 15 * 60]), tags: [], source: '設定' };
    const r = run({ reqs: reqs(2), staff: [person('a'), person('b')], ruleOf: (id) => (id === 'a' ? capped : noLate) });
    const aMin = r.shifts.filter((s) => s.staffId === 'a').reduce((n, s) => n + s.endMin - s.startMin, 0);
    expect(aMin).toBeLessThanOrEqual(12 * 60);
    expect(r.shifts.filter((s) => s.staffId === 'b').every((s) => s.endMin <= 15 * 60)).toBe(true);
  });

  it('reports the hours it could not fill', () => {
    const r = run({ reqs: reqs(3), staff: [person('a')] });
    expect(r.unfilled.length).toBeGreaterThan(0);
    expect(r.unfilled[0]).toMatchObject({ date: WEEK[0] });
    expect(r.unfilled[0].short).toBeGreaterThan(0);
  });
});

describe('buildDraft on the real Kyoto / Umeda data', async () => {
  const fixture = (await import('@/test/fixtures/kyoto-umeda.json')).default;
  const { storeFromImport } = await import('@/test/store-from-import');
  const { keptShifts, replaceWithDraft } = await import('./draft');
  const { overlay, diffEdits } = await import('./model');
  const { wishLookup, softenEstimated } = await import('./wishes');
  const store = storeFromImport(fixture as never);
  const KYOTO = 'S10';
  const homeOf = (id: string) => store.staffById.get(id)?.homeStoreId;
  const look = wishLookup(store);
  const OCT = monthDates('2026-10');
  const r = buildDraft({
    storeId: KYOTO, dates: OCT, patterns: store.patterns.get(KYOTO)!, reqs: store.requirements,
    staff: store.staff.filter((p) => p.homeStoreId === KYOTO),
    wishOf: (id) => softenEstimated(look.wishOf(id, '2026-10')), ruleOf: (id) => store.rules.get(id),
    busy: keptShifts(store.official, KYOTO, OCT, homeOf),
  });

  it('leaves fewer short hours than the imported plan, using only Kyoto patterns', () => {
    const short = (shifts: ShiftItem[]) => OCT.reduce((n, d) => n + summarize(hourGaps(shifts, store.requirements, KYOTO, d)).shortHours, 0);
    const before = short(Object.values(store.official));
    const draft = replaceWithDraft({ official: store.official, draft: {}, plan: store.official, storeId: KYOTO, dates: OCT, homeOf, generated: r.shifts });
    const after = short(Object.values(overlay(store.official, draft)));
    expect(after).toBeLessThan(before);
    for (const s of r.shifts) expect(store.patterns.get(KYOTO)!.some((p) => p.startMin === s.startMin && p.endMin === s.endMin)).toBe(true);
    // 置き換えたのは京都の所属スタッフの京都でのシフトだけ
    for (const e of diffEdits(store.official, draft)) {
      expect(e.storeId).toBe(KYOTO);
      expect(homeOf(e.staffId)).toBe(KYOTO);
    }
  });
});
