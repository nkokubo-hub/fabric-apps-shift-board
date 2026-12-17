import { describe, expect, it } from 'vitest';
import {
  addMonths, confirmKey, confirmTargetOf, hideUnconfirmed, monthDates, monthOf, periodStatus, weekStart, windowCount, windowMonths, wishDeadlineOf, wishOpensOf,
} from './periods';

describe('periods', () => {
  it('monthDates handles February and 31-day months', () => {
    const feb = monthDates('2027-02');
    expect(feb).toHaveLength(28);
    expect(feb[0]).toBe('2027-02-01');
    expect(feb[27]).toBe('2027-02-28');
    expect(monthDates('2026-10')).toHaveLength(31);
  });

  it('monthOf / addMonths', () => {
    expect(monthOf('2026-10-14')).toBe('2026-10');
    expect(addMonths('2026-11', 2)).toBe('2027-01');
    expect(addMonths('2026-01', -1)).toBe('2025-12');
  });

  it('windowMonths starts at the month of today', () => {
    expect(windowMonths('2026-10-14')).toEqual(['2026-10', '2026-11', '2026-12']);
    expect(windowMonths('2026-11-30')).toEqual(['2026-11', '2026-12', '2027-01']);
  });

  it('wish deadline, opening day and confirm target', () => {
    expect(wishDeadlineOf('2026-12', 1)).toBe('2026-11-01');
    expect(wishDeadlineOf('2026-11', 1)).toBe('2026-10-01');
    expect(wishOpensOf('2026-12')).toBe('2026-10-01');
    expect(confirmTargetOf('2026-11', 14)).toBe('2026-10-18');
    expect(confirmTargetOf('2026-12', 14)).toBe('2026-11-17');
  });

  it('periodStatus', () => {
    expect(periodStatus({ month: '2026-11', asOf: '2026-10-14', confirmed: false, leadMonths: 1 })).toBe('作成中');
    expect(periodStatus({ month: '2026-12', asOf: '2026-10-14', confirmed: false, leadMonths: 1 })).toBe('希望受付中');
    expect(periodStatus({ month: '2026-10', asOf: '2026-10-14', confirmed: true, leadMonths: 1 })).toBe('確定');
  });

  it('deadline day is still accepting', () => {
    expect(periodStatus({ month: '2026-12', asOf: '2026-11-01', confirmed: false, leadMonths: 1 })).toBe('希望受付中');
    expect(periodStatus({ month: '2026-12', asOf: '2026-11-02', confirmed: false, leadMonths: 1 })).toBe('作成中');
  });

  it('weekStart is the Monday of the week', () => {
    expect(weekStart('2026-11-01')).toBe('2026-10-26');
    expect(weekStart('2026-10-26')).toBe('2026-10-26');
  });
});

describe('hideUnconfirmed', () => {
  it('staff do not see a support shift until the working store confirms', () => {
    // 京都所属の人が 11/2 に梅田で働く
    const plan = { k: { key: 'k', staffId: 'p', storeId: 'UMEDA', date: '2026-11-02', startMin: 480, endMin: 840 } };
    expect(hideUnconfirmed(plan, new Set([confirmKey('KYOTO', '2026-11')]))).toEqual({});
    expect(hideUnconfirmed(plan, new Set([confirmKey('KYOTO', '2026-11'), confirmKey('UMEDA', '2026-11')]))).toEqual(plan);
  });
  it('the window is long enough that some month takes wishes for any lead of 1–3 months', () => {
    for (const lead of [1, 2, 3]) {
      for (const asOf of ['2026-10-14', '2026-10-01', '2026-10-02']) {
        const open = windowMonths(asOf, windowCount(lead)).filter(
          (month) => periodStatus({ month, asOf, confirmed: false, leadMonths: lead }) === '希望受付中',
        );
        expect(open.length, `lead ${lead} asOf ${asOf}`).toBeGreaterThan(0);
      }
    }
    expect(windowCount(1)).toBe(3);
  });
});
