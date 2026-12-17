import { describe, expect, it } from 'vitest';

import { buildIcs, fold, local } from './ics';

const shifts = [
  { key: 'b2', staffId: 'p', storeId: 'S10', date: '2026-10-24', startMin: 600, endMin: 840 },
  { key: 'a1', staffId: 'p', storeId: 'S11', date: '2026-10-23', startMin: 570, endMin: 930 },
];
const ics = buildIcs({
  shifts,
  storeName: (id) => (id === 'S10' ? '京都四条店' : '梅田店'),
  staffName: '野村 美穂',
  now: new Date('2026-10-14T00:00:00Z'),
});
const unfolded = ics.replace(/\r\n /g, '');

describe('buildIcs', () => {
  it('is a calendar with one event per shift, in date order, CRLF line ends', () => {
    expect(ics.startsWith('BEGIN:VCALENDAR\r\n')).toBe(true);
    expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true);
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(2);
    expect(unfolded.indexOf('20261023T093000')).toBeLessThan(unfolded.indexOf('20261024T100000'));
    expect(ics.replace(/\r\n/g, '').includes('\n')).toBe(false);
  });

  it('uses Japan time with the store as summary and location', () => {
    expect(unfolded).toContain('DTSTART;TZID=Asia/Tokyo:20261024T100000');
    expect(unfolded).toContain('DTEND;TZID=Asia/Tokyo:20261024T140000');
    expect(unfolded).toContain('SUMMARY:シフト（京都四条店）');
    expect(unfolded).toContain('LOCATION:梅田店');
  });

  it('keeps a stable UID per shift', () => {
    expect(unfolded).toContain('UID:b2-20261024@shift-board.contoso-coffee');
  });
});

describe('fold / local', () => {
  it('folds long lines at 75 bytes without splitting a character', () => {
    const line = `DESCRIPTION:${'あ'.repeat(60)}`;
    const parts = fold(line).split('\r\n');
    expect(parts.length).toBeGreaterThan(1);
    for (const p of parts) expect(new TextEncoder().encode(p).length).toBeLessThanOrEqual(75);
    expect(parts.map((p, i) => (i ? p.slice(1) : p)).join('')).toBe(line);
  });
  it('rolls minutes past midnight into the next day', () => {
    expect(local('2026-10-24', 24 * 60 + 30)).toBe('20261025T003000');
  });
});
