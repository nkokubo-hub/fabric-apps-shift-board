import { describe, expect, it } from 'vitest';

import {
  applyEditsToPlan,
  clampSpan,
  coverage,
  diffEdits,
  findOverlaps,
  hourGaps,
  laborCost,
  overlay,
  summarize,
  type Plan,
  type ShiftItem,
} from './model';

const s = (key: string, staffId: string, startMin: number, endMin: number, storeId = 'A', date = '2026-10-24'): ShiftItem => ({
  key, staffId, storeId, date, startMin, endMin,
});
const plan = (...items: ShiftItem[]): Plan => Object.fromEntries(items.map((i) => [i.key, i]));
const req = (hour: number, requiredStaff: number, storeId = 'A') => ({ storeId, date: '2026-10-24', hour, requiredStaff, expectedOrders: 0 });

describe('coverage', () => {
  it('counts a half hour as 0.5 person', () => {
    const c = coverage([s('1', 'p', 9 * 60 + 30, 11 * 60)], 'A', '2026-10-24');
    expect(c.get(9)).toBe(0.5);
    expect(c.get(10)).toBe(1);
    expect(c.has(11)).toBe(false);
  });
  it('ignores other stores and dates', () => {
    expect(coverage([s('1', 'p', 540, 600, 'B')], 'A', '2026-10-24').size).toBe(0);
    expect(coverage([s('1', 'p', 540, 600, 'A', '2026-10-25')], 'A', '2026-10-24').size).toBe(0);
  });
});

describe('hourGaps / summarize', () => {
  it('reports shortage as negative gap and sums person-hours', () => {
    const shifts = [s('1', 'p', 540, 660), s('2', 'q', 600, 660)];
    const gaps = hourGaps(shifts, [req(9, 2), req(10, 1)], 'A', '2026-10-24');
    expect(gaps.map((g) => g.gap)).toEqual([-1, 1]);
    expect(summarize(gaps)).toEqual({ shortHours: 1, overHours: 1, shortSlots: 1 });
  });
  it('treats an hour with nobody as 0 assigned (no NaN)', () => {
    const gaps = hourGaps([], [req(9, 2)], 'A', '2026-10-24');
    expect(gaps[0]).toMatchObject({ assigned: 0, gap: -2 });
  });
});

describe('draft → edits', () => {
  const official = plan(s('a', 'p', 540, 780), s('b', 'q', 600, 840));
  it('emits update, delete and add; reverting a change emits nothing', () => {
    const edits = diffEdits(official, {
      a: { ...official.a, startMin: 600 },
      b: null,
      'new:1': s('new:1', 'r', 660, 900),
    });
    expect(edits.map((e) => e.op).sort()).toEqual(['add', 'delete', 'update']);
    expect(diffEdits(official, { a: { ...official.a } })).toEqual([]);
  });
  it('a store change is an update (support from another store)', () => {
    const [e] = diffEdits(official, { a: { ...official.a, storeId: 'B' } });
    expect(e).toMatchObject({ op: 'update', shiftId: 'a', storeId: 'B', from: { startMin: 540, endMin: 780 } });
  });
  it('overlay and applyEditsToPlan agree', () => {
    const draft = { a: { ...official.a, endMin: 720 }, b: null };
    const a = overlay(official, draft);
    const b = applyEditsToPlan(official, diffEdits(official, draft));
    expect(Object.values(a)).toEqual(Object.values(b));
  });
});

describe('findOverlaps', () => {
  it('finds the same person working two overlapping shifts in different stores', () => {
    const o = findOverlaps([s('1', 'p', 540, 780, 'A'), s('2', 'p', 720, 900, 'B'), s('3', 'q', 540, 780)]);
    expect(o).toHaveLength(1);
    expect(o[0].staffId).toBe('p');
  });
  it('back-to-back shifts do not overlap', () => {
    expect(findOverlaps([s('1', 'p', 540, 720), s('2', 'p', 720, 900)])).toHaveLength(0);
  });
});

describe('laborCost / clampSpan', () => {
  it('charges hours × hourly cost to the store worked at', () => {
    expect(laborCost([s('1', 'p', 540, 780), s('2', 'q', 540, 600, 'B')], () => 1200, 'A')).toBe(4800);
  });
  it('snaps to 30 minutes inside opening hours', () => {
    expect(clampSpan(470, 1300, 480, 1200)).toEqual({ startMin: 480, endMin: 1200 });
    expect(clampSpan(545, 560, 480, 1200)).toEqual({ startMin: 540, endMin: 570 });
  });
});
