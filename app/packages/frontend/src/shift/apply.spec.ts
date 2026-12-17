import { describe, expect, it } from 'vitest';

import { planWrites } from './apply';
import type { Edit, Plan } from './model';

const official: Plan = {
  a: { key: 'a', staffId: 'p', storeId: 'UMEDA', date: '2026-10-24', startMin: 600, endMin: 960 },
  b: { key: 'b', staffId: 'q', storeId: 'KYOTO', date: '2026-10-24', startMin: 540, endMin: 780 },
};

describe('planWrites', () => {
  it('moves a shift to another store (support) when it is unchanged', () => {
    const edits: Edit[] = [
      { op: 'update', shiftId: 'a', staffId: 'p', storeId: 'KYOTO', date: '2026-10-24', from: { startMin: 600, endMin: 960 }, to: { startMin: 600, endMin: 960 } },
    ];
    const w = planWrites(official, edits);
    expect(w.conflicts).toEqual([]);
    expect(w.updates).toEqual([{ id: 'a', storeId: 'KYOTO', startMin: 600, endMin: 960 }]);
  });

  it('refuses when the shift changed since the proposal was made (no silent overwrite)', () => {
    const edits: Edit[] = [
      { op: 'update', shiftId: 'a', staffId: 'p', storeId: 'KYOTO', date: '2026-10-24', from: { startMin: 540, endMin: 960 }, to: { startMin: 600, endMin: 900 } },
    ];
    const w = planWrites(official, edits);
    expect(w.conflicts).toHaveLength(1);
    expect(w.conflicts[0]).toContain('元のシフトが変わっています');
    expect(w.updates).toEqual([]);
  });

  it('refuses when the shift is gone', () => {
    const w = planWrites(official, [{ op: 'delete', shiftId: 'zz', staffId: 'p', storeId: 'UMEDA', date: '2026-10-24', from: { startMin: 1, endMin: 2 } }]);
    expect(w.conflicts[0]).toContain('もうありません');
  });

  it('refuses an add that would double-book the person', () => {
    const w = planWrites(
      official,
      [{ op: 'add', staffId: 'q', storeId: 'UMEDA', date: '2026-10-24', to: { startMin: 720, endMin: 900 } }],
      (id) => (id === 'q' ? '京都 太郎' : id),
    );
    expect(w.conflicts).toHaveLength(1);
    expect(w.conflicts[0]).toContain('京都 太郎');
    expect(w.creates).toEqual([]);
  });

  it('writes nothing at all if any edit conflicts', () => {
    const w = planWrites(official, [
      { op: 'delete', shiftId: 'b', staffId: 'q', storeId: 'KYOTO', date: '2026-10-24', from: { startMin: 540, endMin: 780 } },
      { op: 'delete', shiftId: 'a', staffId: 'p', storeId: 'UMEDA', date: '2026-10-24', from: { startMin: 0, endMin: 60 } },
    ]);
    expect(w.conflicts).toHaveLength(1);
    expect(w.deletes).toEqual([]);
  });
});
