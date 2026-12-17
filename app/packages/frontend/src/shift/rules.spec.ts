import { describe, expect, it } from 'vitest';

import type { ShiftItem } from './model';
import { checkShift, parseWindows, requestCutoff, ruleViolations, type Rule } from './rules';

const weekdaysOnly: Rule = {
  // 日〜土。平日は 9:00〜15:00（子育て中）、土日は入れない、週 20 時間まで
  windows: [null, [540, 900], [540, 900], [540, 900], [540, 900], [540, 900], null],
  maxWeeklyMinutes: 20 * 60,
  tags: ['子育て中', '平日のみ'],
  source: '設定',
};
const s = (date: string, startMin: number, endMin: number, key = date): ShiftItem => ({
  key, staffId: 'p', storeId: 'A', date, startMin, endMin,
});

describe('checkShift', () => {
  it('flags a Saturday for a weekdays-only person', () => {
    expect(checkShift(weekdaysOnly, s('2026-10-24', 600, 840), '野村')[0]).toMatchObject({ kind: 'day', message: '野村さん 土曜は勤務できない' });
  });
  it('flags a shift that runs past 15:00', () => {
    expect(checkShift(weekdaysOnly, s('2026-10-21', 600, 960))[0].kind).toBe('time');
  });
  it('an inferred rule (過去の勤務からの目安) only gives a soft hint', () => {
    const v = checkShift({ ...weekdaysOnly, source: '推定' }, s('2026-10-24', 600, 840), '野村');
    expect(v[0]).toMatchObject({ soft: true, message: '野村さん いつもは土曜に入っていない' });
  });
  it('accepts a shift inside the window, and anything when there is no rule', () => {
    expect(checkShift(weekdaysOnly, s('2026-10-21', 540, 900))).toEqual([]);
    expect(checkShift(undefined, s('2026-10-24', 0, 1440))).toEqual([]);
  });
});

describe('ruleViolations', () => {
  it('weekly cap counts a week that crosses months', () => {
    // 10/26(月)〜11/1(日) は同じ週。8h × 3 = 24h（上限 20h）
    const anyDay: Rule = { ...weekdaysOnly, windows: Array(7).fill([0, 1440]) };
    const v = ruleViolations([s('2026-10-27', 480, 960), s('2026-10-29', 480, 960), s('2026-11-01', 480, 960)], () => anyDay);
    expect(v.filter((x) => x.kind === 'weekly')).toHaveLength(1);
  });
  it('weekly cap is per week across a month', () => {
    // 10/5 の週と 10/12 の週に 16h ずつ（月で 32h、どの週も 20h 以下）
    const v = ruleViolations(
      [s('2026-10-05', 480, 960), s('2026-10-06', 480, 960), s('2026-10-12', 480, 960), s('2026-10-13', 480, 960)],
      () => weekdaysOnly,
    );
    expect(v.filter((x) => x.kind === 'weekly')).toHaveLength(0);
  });
  it('flags the weekly limit once', () => {
    const week = ['2026-10-19', '2026-10-20', '2026-10-21', '2026-10-22'].map((d) => s(d, 540, 900)); // 6h × 4 = 24h
    const v = ruleViolations(week, () => weekdaysOnly);
    expect(v).toHaveLength(1);
    expect(v[0]).toMatchObject({ kind: 'weekly' });
  });
});

describe('parseWindows / requestCutoff', () => {
  it('falls back to no limit when the stored JSON is broken', () => {
    expect(parseWindows('oops').every((w) => w !== null)).toBe(true);
  });
  it('a 7-day deadline from 10/14 lets staff request 10/21 onward', () => {
    expect(requestCutoff('2026-10-14', 7)).toBe('2026-10-21');
    expect(requestCutoff('2026-12-28', 7)).toBe('2027-01-04');
  });
});
