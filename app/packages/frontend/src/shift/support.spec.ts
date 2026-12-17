import { describe, expect, it } from 'vitest';

import fixture from '@/test/fixtures/kyoto-umeda.json';
import { storeFromImport } from '@/test/store-from-import';

import type { ImportFile } from './import-file';
import { hourGaps, overlay, summarize } from './model';
import { weekStart } from './periods';
import type { Rule } from './rules';
import { candidateToShift, supportCandidates } from './support';

const store = storeFromImport(fixture as unknown as ImportFile);
const KYOTO = 'S10';
const SAT = '2026-10-24';

describe('supportCandidates on the real Kyoto / Umeda data', () => {
  const shifts = Object.values(store.official);
  const args = {
    shifts, reqs: store.requirements, storeId: KYOTO, date: SAT,
    open: store.storeById.get(KYOTO)!, staff: store.staff,
  };

  it('weekly cap counts only the week of the day, not every loaded shift', () => {
    const [c] = supportCandidates(args);
    // 同じ人の、別の週（10/5〜10/7）の勤務を足す
    const other = ['2026-10-05', '2026-10-06', '2026-10-07'].map((date, i) => ({
      key: `o${i}`, staffId: c.staffId, storeId: c.homeStoreId ?? 'S11', date, startMin: 540, endMin: 1020,
    }));
    const shifts2 = [...shifts, ...other];
    const mins = (keep: (d: string) => boolean) =>
      shifts2.filter((x) => x.staffId === c.staffId && keep(x.date)).reduce((m, x) => m + x.endMin - x.startMin, 0);
    const week = mins((d) => weekStart(d) === weekStart(SAT));
    const all = mins(() => true);
    const cap = week + 12 * 60; // その週はまだ 12 時間入れる。ただし 10 月全体の時間より少ない
    expect(all).toBeGreaterThan(cap);
    const rule: Rule = { windows: Array(7).fill([0, 1440]), maxWeeklyMinutes: cap, tags: [], source: '設定' };
    const again = supportCandidates({ ...args, shifts: shifts2, ruleOf: (id) => (id === c.staffId ? rule : undefined) });
    expect(again.some((x) => x.staffId === c.staffId)).toBe(true);
  });

  it('Kyoto is short on Saturday', () => {
    expect(summarize(hourGaps(shifts, store.requirements, KYOTO, SAT)).shortHours).toBeGreaterThan(20);
  });

  it('proposes Umeda staff whose leaving keeps Umeda without shortage', () => {
    const c = supportCandidates(args);
    const moves = c.filter((x) => x.kind === 'move');
    expect(moves.length).toBeGreaterThan(0);
    for (const m of moves) {
      expect(m.homeStoreId).toBe('S11');
      expect(m.homeMinGapAfter).toBeGreaterThanOrEqual(0);
      expect(m.fills).toBeGreaterThan(0);
    }
  });

  it('moving the first candidate lowers Kyoto shortage and keeps Umeda covered', () => {
    const [first] = supportCandidates(args).filter((x) => x.kind === 'move');
    const moved = candidateToShift(first, KYOTO, SAT);
    const after = Object.values(overlay(store.official, { [moved.key]: moved }));
    const kyBefore = summarize(hourGaps(shifts, store.requirements, KYOTO, SAT)).shortHours;
    const kyAfter = summarize(hourGaps(after, store.requirements, KYOTO, SAT)).shortHours;
    expect(kyAfter).toBeLessThan(kyBefore);
    expect(Math.round((kyBefore - kyAfter) * 100) / 100).toBe(first.fills);
    const umBefore = summarize(hourGaps(shifts, store.requirements, 'S11', SAT)).shortHours;
    const umAfter = summarize(hourGaps(after, store.requirements, 'S11', SAT)).shortHours;
    expect(umAfter).toBe(umBefore);
  });

  it('leaves out people whose availability does not fit (e.g. weekdays only)', () => {
    const base = supportCandidates(args);
    const blocked = new Set(base.slice(0, 3).map((c) => c.staffId));
    const ruleOf = (id: string) =>
      blocked.has(id) ? { windows: [null, [540, 900], [540, 900], [540, 900], [540, 900], [540, 900], null] as ([number, number] | null)[], tags: ['平日のみ'], source: '設定' as const } : undefined;
    const filtered = supportCandidates({ ...args, ruleOf });
    for (const c of filtered) expect(blocked.has(c.staffId)).toBe(false);
  });
});
