import { describe, expect, it } from 'vitest';

import { normalize } from './db';

describe('normalize', () => {
  it('keeps a month column as YYYY-MM even when the client returns a Date', () => {
    const r = normalize<{ month: string }>({ month: new Date('2026-11-01T00:00:00Z') });
    expect(r.month).toBe('2026-11');
  });
});
