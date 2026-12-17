/**
 * ノートブック（nb02）が書き出す取込ファイル（Files/exports/shift_import.json）の形と検査。
 * 参照は自然キー（storeCode / employeeCode）。uuid は取込時にアプリが振る。
 */
export interface ImportFile {
  version: 1;
  generatedAt: string;
  /** デモの「今日」（扱う範囲は、この日の月から 3 か月） */
  asOfDate: string;
  /** 確定済みの月（'2026-10'）。全店がその月を確定した状態で取り込む */
  confirmedMonths: string[];
  params: Record<string, string | number>;
  stores: { storeCode: string; name: string; areaType?: string; region?: string; openMin: number; closeMin: number }[];
  staff: {
    employeeCode: string;
    name: string;
    homeStoreCode: string;
    employmentType?: string;
    jobTitle?: string;
    hourlyCost: number;
  }[];
  requirements: { storeCode: string; date: string; hour: number; requiredStaff: number; expectedOrders: number }[];
  shifts: { employeeCode: string; storeCode: string; date: string; startMin: number; endMin: number }[];
  /** 勤務条件の目安（なくてもよい） */
  rules?: { employeeCode: string; windows: ([number, number] | null)[]; maxWeeklyMinutes?: number; tags: string[] }[];
  /** 店ごとのシフトの型（早番・中番・遅番）。なくてもよい（そのときは型なしの 30 分単位） */
  patterns?: { storeCode: string; name: string; startMin: number; endMin: number; sortOrder: number }[];
}

const isDate = (v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const isMonth = (v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}$/.test(v);
const isInt = (v: unknown) => Number.isInteger(v);

/** 形を確かめ、問題があれば日本語のメッセージで throw する。 */
export function parseImportFile(text: string): ImportFile {
  let j: unknown;
  try {
    j = JSON.parse(text);
  } catch {
    throw new Error('JSON として読めません。nb02 が書き出した shift_import.json を選んでください。');
  }
  const f = j as Partial<ImportFile>;
  const errors: string[] = [];
  if (f.version !== 1) errors.push('version が 1 ではありません');
  if (!isDate(f.asOfDate)) errors.push('asOfDate がありません');
  if (!Array.isArray(f.confirmedMonths) || !f.confirmedMonths.every(isMonth)) errors.push('confirmedMonths の形が違います（YYYY-MM の一覧）');
  for (const k of ['stores', 'staff', 'requirements', 'shifts'] as const)
    if (!Array.isArray(f[k])) errors.push(`${k} がありません`);
  if (errors.length) throw new Error(`取込ファイルの形が違います：${errors.join('、')}`);

  const stores = new Set(f.stores!.map((s) => s.storeCode));
  const staff = new Set(f.staff!.map((s) => s.employeeCode));
  f.stores!.forEach((s, i) => {
    if (!s.storeCode || !s.name || !isInt(s.openMin) || !isInt(s.closeMin) || s.openMin >= s.closeMin)
      errors.push(`stores[${i}] の値が不正です`);
  });
  f.staff!.forEach((s, i) => {
    if (!s.employeeCode || !s.name || !stores.has(s.homeStoreCode) || !isInt(s.hourlyCost))
      errors.push(`staff[${i}]（${s.employeeCode ?? '?'}）の値が不正です`);
  });
  f.requirements!.forEach((r, i) => {
    if (!stores.has(r.storeCode) || !isDate(r.date) || !isInt(r.hour) || !isInt(r.requiredStaff))
      errors.push(`requirements[${i}] の値が不正です`);
  });
  f.shifts!.forEach((s, i) => {
    if (!staff.has(s.employeeCode) || !stores.has(s.storeCode) || !isDate(s.date) || !(s.startMin < s.endMin))
      errors.push(`shifts[${i}]（${s.employeeCode ?? '?'} ${s.date ?? ''}）の値が不正です`);
  });
  (f.rules ?? []).forEach((r, i) => {
    if (!staff.has(r.employeeCode) || !Array.isArray(r.windows) || r.windows.length !== 7 || !Array.isArray(r.tags))
      errors.push(`rules[${i}]（${r.employeeCode ?? '?'}）の値が不正です`);
  });
  (f.patterns ?? []).forEach((p, i) => {
    if (!stores.has(p.storeCode) || !p.name || p.name.length > 10 || !isInt(p.startMin) || !isInt(p.endMin) || !(p.startMin < p.endMin))
      errors.push(`patterns[${i}]（${p.storeCode ?? '?'} ${p.name ?? ''}）の値が不正です`);
  });
  if (errors.length)
    throw new Error(`取込ファイルに不正な行があります（${errors.length} 件）：${errors.slice(0, 5).join('、')}`);
  return f as ImportFile;
}

export function importCounts(f: ImportFile) {
  return {
    店舗: f.stores.length,
    従業員: f.staff.length,
    必要人数: f.requirements.length,
    シフト: f.shifts.length,
    勤務条件: f.rules?.length ?? 0,
    シフトの型: f.patterns?.length ?? 0,
    確定済みの月: f.confirmedMonths.length * f.stores.length,
  };
}
