import { describe, expect, it } from 'vitest';

import type { Rule } from './rules';
import {
  estimateWish,
  markOf,
  matchPattern,
  nextMark,
  parseMarks,
  serializeMarks,
  type Pattern,
} from './wishes';

const P: Pattern[] = [
  { name: '早番', startMin: 7 * 60 + 30, endMin: 16 * 60 + 30, sortOrder: 0 },
  { name: '中番', startMin: 11 * 60, endMin: 20 * 60, sortOrder: 1 },
  { name: '遅番', startMin: 15 * 60, endMin: 21 * 60, sortOrder: 2 },
];
const WEEK = ['2026-10-19', '2026-10-20', '2026-10-21', '2026-10-22', '2026-10-23', '2026-10-24', '2026-10-25'];

describe('marks', () => {
  it('round-trips through JSON, and fills unknown patterns with o', () => {
    const m = { 早番: ['o', 't', 'x', 'o', 'o', 'o', 'o'], 中番: Array(7).fill('x'), 遅番: Array(7).fill('o') } as const;
    const back = parseMarks(serializeMarks(m as never), ['早番', '中番', '遅番', '夜番'], 7);
    expect(back.早番).toEqual(['o', 't', 'x', 'o', 'o', 'o', 'o']);
    expect(back.中番.every((x) => x === 'x')).toBe(true);
    expect(back.夜番.every((x) => x === 'o')).toBe(true);
  });

  it('treats broken JSON as all o', () => {
    expect(parseMarks('{oops', ['早番'], 7).早番).toEqual(Array(7).fill('o'));
  });

  it('reads as many days as the month has', () => {
    expect(parseMarks('{"早番":"x"}', ['早番'], 28).早番).toHaveLength(28);
  });

  it('cycles o → t → x → o', () => {
    expect(nextMark('o')).toBe('t');
    expect(nextMark('t')).toBe('x');
    expect(nextMark('x')).toBe('o');
  });
});

describe('estimateWish', () => {
  it('regular employees are o everywhere', () => {
    const w = estimateWish(P, WEEK, { employmentType: '正社員' }, undefined);
    expect(w.source).toBe('推定');
    expect(Object.values(w.marks).flat().every((m) => m === 'o')).toBe(true);
  });

  it('part-timers follow their rule windows: inside o, outside x, day off x', () => {
    const rule: Rule = {
      windows: [null, [7 * 60, 17 * 60], [7 * 60, 17 * 60], [7 * 60, 17 * 60], [7 * 60, 17 * 60], [7 * 60, 17 * 60], null],
      tags: [], source: '推定',
    };
    const w = estimateWish(P, WEEK, { employmentType: 'パート・アルバイト' }, rule);
    expect(w.marks.早番[0]).toBe('o'); // 月 7:30–16:30 は 7–17 に収まる
    expect(w.marks.中番[0]).toBe('t'); // 11–20 は半分以上が 7–17 に重なる → △
    expect(w.marks.遅番[0]).toBe('x'); // 15–21 は 2 時間しか重ならない
    expect(w.marks.早番[5]).toBe('x'); // 土は勤務不可
  });
});

describe('matchPattern / markOf', () => {
  const wish = { source: '提出' as const, marks: { 早番: Array(7).fill('o'), 中番: Array(7).fill('t'), 遅番: Array(7).fill('x') } };
  const s = (startMin: number, endMin: number, date = WEEK[0]) => ({ key: 'k', staffId: 'a', storeId: 'S', date, startMin, endMin });

  it('finds the pattern with the same times', () => {
    expect(matchPattern(P, s(450, 990))?.name).toBe('早番');
    expect(matchPattern(P, s(480, 990))).toBeUndefined();
  });

  it('uses the mark of the matching pattern', () => {
    expect(markOf(wish as never, P, P, s(450, 990), 0)).toBe('o');
    expect(markOf(wish as never, P, P, s(660, 1200), 0)).toBe('t');
    expect(markOf(wish as never, P, P, s(900, 1260), 0)).toBe('x');
  });

  it('an irregular shift takes the best mark of a home pattern that contains it, else x', () => {
    expect(markOf(wish as never, P, P, s(480, 900), 0)).toBe('o'); // 早番に収まる
    expect(markOf(wish as never, P, P, s(1020, 1260), 0)).toBe('x'); // 遅番にしか収まらない
    expect(markOf(wish as never, P, P, s(360, 1320), 0)).toBe('x'); // どれにも収まらない
  });

  it('a support shift at another store maps by pattern name', () => {
    const other: Pattern[] = [{ name: '早番', startMin: 420, endMin: 960, sortOrder: 0 }];
    expect(markOf(wish as never, P, other, s(420, 960), 0)).toBe('o');
  });
});

describe('wishLookup with an estimated wish', () => {
  it('a short shift inside the usual hours is ◯, even if it matches no pattern', async () => {
    const { wishLookup } = await import('./wishes');
    const rule: Rule = { windows: Array(7).fill([8 * 60, 12 * 60]), tags: [], source: '推定' };
    const look = wishLookup({
      dates: WEEK, patterns: new Map([['S', P]]), wishesByMonth: new Map(),
      staffById: new Map([['a', { homeStoreId: 'S', employmentType: 'パート・アルバイト' }]]), rules: new Map([['a', rule]]),
    });
    expect(look.markOfShift({ key: 'k', staffId: 'a', storeId: 'S', date: WEEK[0], startMin: 480, endMin: 720 })?.mark).toBe('o');
    expect(look.markOfShift({ key: 'k', staffId: 'a', storeId: 'S', date: WEEK[0], startMin: 900, endMin: 1260 })?.mark).toBe('x');
  });
});

describe('wishLookup across months', () => {
  it('reads the wish of the shift\'s month', async () => {
    const { wishLookup } = await import('./wishes');
    const { monthDates } = await import('./periods');
    const DEC = monthDates('2026-12');
    const late = DEC.map((d) => (d === '2026-12-07' ? 'x' : 'o'));
    const look = wishLookup({
      dates: [...monthDates('2026-11'), ...DEC],
      patterns: new Map([['S', P]]),
      wishesByMonth: new Map([['2026-12', new Map([['a', { source: '提出' as const, marks: { 早番: DEC.map(() => 'o' as const), 中番: DEC.map(() => 'o' as const), 遅番: late as ('o' | 'x')[] } }]])]]),
      staffById: new Map([['a', { homeStoreId: 'S', employmentType: '正社員' }]]),
      rules: new Map(),
    });
    expect(look.markOfShift({ key: 'k', staffId: 'a', storeId: 'S', date: '2026-12-07', startMin: 900, endMin: 1260 })?.mark).toBe('x');
    expect(look.markOfShift({ key: 'k', staffId: 'a', storeId: 'S', date: '2026-12-08', startMin: 900, endMin: 1260 })?.mark).toBe('o');
    expect(look.wishOf('a', '2026-12').source).toBe('提出');
    expect(look.wishOf('a', '2026-11').source).toBe('推定');
    expect(look.wishOf('a', '2026-11').marks.早番).toHaveLength(30);
  });
});
