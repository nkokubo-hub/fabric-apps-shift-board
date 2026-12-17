import { applyEditsToPlan, findOverlaps, fmtMin, type Edit, type Plan } from './model';

/**
 * 変更案を原本に当てるとき、何を書くかを決める（DB に依存しない）。
 *
 * 次のどれかに当たったら、何も書かずに conflicts を返す：
 * - 変更・削除の対象のシフトが、もう無い／時刻が変更案を作ったときと違う
 *   （その間にほかの人が確定した。黙って上書きしない）
 * - 当てた結果、同じ人が同じ日に重なるシフトを持つ（二重勤務）
 */
export interface PlannedWrites {
  conflicts: string[];
  creates: { staffId: string; storeId: string; date: string; startMin: number; endMin: number; offWishReason?: string }[];
  updates: { id: string; storeId: string; startMin: number; endMin: number; offWishReason?: string }[];
  deletes: string[];
}

export function planWrites(
  official: Plan,
  edits: Edit[],
  nameOf: (staffId: string) => string = (id) => id,
): PlannedWrites {
  const conflicts: string[] = [];
  const out: PlannedWrites = { conflicts, creates: [], updates: [], deletes: [] };

  for (const e of edits) {
    const who = `${nameOf(e.staffId)} ${e.date}`;
    if (e.op === 'add') {
      if (!e.to) conflicts.push(`${who}: 追加の時刻がありません`);
      else out.creates.push({ staffId: e.staffId, storeId: e.storeId, date: e.date, ...e.to, ...(e.reason ? { offWishReason: e.reason } : {}) });
      continue;
    }
    const cur = e.shiftId ? official[e.shiftId] : undefined;
    if (!cur) {
      conflicts.push(`${who}: 元のシフトがもうありません（ほかの変更で消えています）`);
      continue;
    }
    if (!e.from || cur.startMin !== e.from.startMin || cur.endMin !== e.from.endMin) {
      conflicts.push(
        `${who}: 元のシフトが変わっています（変更案 ${e.from ? `${fmtMin(e.from.startMin)}-${fmtMin(e.from.endMin)}` : '?'} → 今 ${fmtMin(cur.startMin)}-${fmtMin(cur.endMin)}）`,
      );
      continue;
    }
    if (e.op === 'delete') out.deletes.push(cur.key);
    else if (e.to) out.updates.push({ id: cur.key, storeId: e.storeId, ...e.to, ...(e.reason ? { offWishReason: e.reason } : {}) });
  }

  if (conflicts.length === 0) {
    const touched = new Set(edits.map((e) => `${e.staffId}|${e.date}`));
    const after = applyEditsToPlan(official, edits);
    for (const o of findOverlaps(Object.values(after), (s) => touched.has(`${s.staffId}|${s.date}`)))
      conflicts.push(
        `${nameOf(o.staffId)} ${o.date}: ${fmtMin(o.a.startMin)}-${fmtMin(o.a.endMin)} と ${fmtMin(o.b.startMin)}-${fmtMin(o.b.endMin)} が重なります`,
      );
  }

  if (conflicts.length) return { conflicts, creates: [], updates: [], deletes: [] };
  return out;
}
