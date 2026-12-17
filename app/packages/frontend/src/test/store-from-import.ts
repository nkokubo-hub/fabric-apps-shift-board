import type { ImportFile } from '@/shift/import-file';
import { assembleStore, groupPatterns, type Store } from '@/shift/db';
import { windowMonths } from '@/shift/periods';
import type { Rule } from '@/shift/rules';

/** 取込ファイルから、DB を通さずに Store を組み立てる（テスト用。id は店舗・従業員コードをそのまま使う）。 */
export function storeFromImport(f: ImportFile, extra: Partial<Store> = {}): Store {
  const stores = f.stores.map((s) => ({ id: s.storeCode, ...s }));
  const staff = f.staff.map((s) => ({
    id: s.employeeCode, employeeCode: s.employeeCode, name: s.name, homeStoreId: s.homeStoreCode,
    employmentType: s.employmentType, jobTitle: s.jobTitle, hourlyCost: s.hourlyCost,
  }));
  const official = Object.fromEntries(
    f.shifts.map((s, i) => {
      const key = `sh${i}`;
      return [key, { key, staffId: s.employeeCode, storeId: s.storeCode, date: s.date, startMin: s.startMin, endMin: s.endMin }];
    }),
  );
  const rules = new Map<string, Rule>(
    (f.rules ?? []).map((r) => [staff.find((p) => p.employeeCode === r.employeeCode)!.id, { windows: r.windows, maxWeeklyMinutes: r.maxWeeklyMinutes, tags: r.tags, source: '推定' }]),
  );
  const months = windowMonths(f.asOfDate);
  const now = new Date('2026-10-01T00:00:00Z');
  return {
    asOfFixed: true,
    ...assembleStore({
      stores, staff, settings: {}, months, rules, asOf: f.asOfDate, deadlineDays: 7,
      patterns: groupPatterns((f.patterns ?? []).map((p) => ({ ...p, storeId: p.storeCode }))),
      confirmRows: f.confirmedMonths.flatMap((month) => stores.map((s) => ({ id: `${s.id}-${month}`, storeId: s.id, month, confirmedAt: now, confirmedBy: '取込' }))),
    }),
    costVisible: true,
    requirements: f.requirements.map((r) => ({ ...r, storeId: r.storeCode })),
    official,
    proposals: [],
    users: [],
    wishesByMonth: new Map(months.map((m) => [m, new Map()])),
    ...extra,
  };
}
