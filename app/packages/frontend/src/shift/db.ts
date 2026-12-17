import type {
  AppSettingRecord,
  AppUserRecord,
  PeriodConfirmationRecord,
  ProposalEditRecord,
  ProposalRecord,
  RequirementRecord,
  ShiftPatternRecord,
  ShiftRecord,
  ShiftWishRecord,
  StaffCostRecord,
  StaffRecord,
  StaffRuleRecord,
  StoreRecord,
  UniversalAppSchema,
} from '@rayfin-app/shared';

import { getRayfinClient } from '@/lib/rayfin-client';

import { planWrites } from './apply';
import { batchCreate, batchDelete } from './batch';
import type { ImportFile } from './import-file';
import type { Edit, Plan } from './model';
import type { Actor } from './permissions';
import { parseWindows, requestCutoff, todayIso, type Rule } from './rules';
import { confirmKey, monthDates, windowCount, windowMonths } from './periods';
import { parseMarks, serializeMarks, type Pattern, type Wish, type WishMarks } from './wishes';

/**
 * データの読み書き。画面は SQL データベース（シフトの原本）を直接読み書きする。
 * 中継（スプレッドシートや GAS）を挟まないので、確定した瞬間にほかの人の画面にも反映される。
 */

const PAGE = 5000;

type Client = Awaited<ReturnType<typeof getRayfinClient>>;
type EntityName = keyof UniversalAppSchema;
type Row = Record<string, unknown>;

interface Query {
  where(filter: Row): Query;
  orderBy(order: Record<string, 'asc' | 'desc'>): Query;
  first(n: number): Query;
  after(cursor: string): Query;
  executePaginated(): Promise<{ items: Row[]; endCursor?: string | null; hasNextPage: boolean }>;
}
interface EntityApi {
  select(fields: readonly string[]): Query;
  create(row: Row): Promise<Row & { id: string }>;
  update(filter: { id: string }, patch: Row): Promise<unknown>;
  delete(filter: { id: string }): Promise<unknown>;
}
const api = (c: Client, name: EntityName) => c.data[name] as unknown as EntityApi;

const fields = <T>(...f: (keyof T & string)[]) => f;
const FIELDS = {
  Store: fields<StoreRecord>('id', 'storeCode', 'name', 'areaType', 'region', 'openMin', 'closeMin'),
  Staff: fields<StaffRecord>('id', 'employeeCode', 'name', 'homeStoreId', 'employmentType', 'jobTitle'),
  StaffCost: fields<StaffCostRecord>('id', 'staffId', 'viewerEmail', 'hourlyCost'),
  Requirement: fields<RequirementRecord>('id', 'storeId', 'date', 'hour', 'requiredStaff', 'expectedOrdersX100'),
  Shift: fields<ShiftRecord>('id', 'staffId', 'storeId', 'date', 'startMin', 'endMin', 'offWishReason'),
  Proposal: fields<ProposalRecord>(
    'id', 'title', 'authorEmail', 'authorName', 'storeId', 'status', 'deciderEmail', 'deciderName',
    'decidedAt', 'comment', 'createdAt',
  ),
  ProposalEdit: fields<ProposalEditRecord>(
    'id', 'proposalId', 'op', 'shiftId', 'staffId', 'storeId', 'date',
    'fromStartMin', 'fromEndMin', 'toStartMin', 'toEndMin', 'reason',
  ),
  StaffRule: fields<StaffRuleRecord>('id', 'employeeCode', 'windowsJson', 'maxWeeklyMinutes', 'tags', 'note', 'source', 'updatedBy'),
  AppUser: fields<AppUserRecord>('id', 'email', 'name', 'role', 'storeId', 'employeeCode'),
  AppSetting: fields<AppSettingRecord>('id', 'key', 'value'),
  ShiftPattern: fields<ShiftPatternRecord>('id', 'storeId', 'name', 'startMin', 'endMin', 'sortOrder'),
  ShiftWish: fields<ShiftWishRecord>('id', 'employeeCode', 'month', 'marksJson', 'note', 'submittedAt', 'updatedBy'),
  PeriodConfirmation: fields<PeriodConfirmationRecord>('id', 'storeId', 'month', 'confirmedAt', 'confirmedBy'),
} satisfies Record<EntityName, string[]>;

const NUMERIC = new Set([
  'openMin', 'closeMin', 'hourlyCost', 'hour', 'requiredStaff', 'expectedOrdersX100', 'startMin', 'endMin',
  'fromStartMin', 'fromEndMin', 'toStartMin', 'toEndMin', 'maxWeeklyMinutes', 'sortOrder',
]);
const TIMESTAMPS = new Set(['createdAt', 'decidedAt', 'submittedAt', 'confirmedAt']);

/**
 * 読み込んだ値の後始末。Rayfin のクライアントは 'YYYY-MM-DD' のような文字列を Date に、
 * 'true' を真偽値に変えて返すことがあるので、文字列の列は保存した文字列に戻す。
 */
export function normalize<T>(row: Row): T {
  const out: Row = {};
  for (const [k, v] of Object.entries(row)) {
    if (v === null || v === undefined) continue;
    if (NUMERIC.has(k)) out[k] = Number(v);
    else if (TIMESTAMPS.has(k)) out[k] = v instanceof Date ? v : new Date(v as string);
    else if (k === 'month' && v instanceof Date) out[k] = v.toISOString().slice(0, 7);
    else if (v instanceof Date) {
      const iso = v.toISOString();
      out[k] = iso.endsWith('T00:00:00.000Z') ? iso.slice(0, 10) : iso;
    } else if (typeof v === 'boolean') out[k] = String(v);
    else out[k] = v;
  }
  return out as T;
}

async function readAll<T>(c: Client, name: EntityName, filter?: Row): Promise<T[]> {
  const out: T[] = [];
  let after: string | undefined;
  for (;;) {
    let q = api(c, name).select(FIELDS[name]);
    if (filter) q = q.where(filter);
    q = q.orderBy({ id: 'asc' }).first(PAGE);
    const p = await (after ? q.after(after) : q).executePaginated();
    out.push(...p.items.map((r) => normalize<T>(r)));
    if (!p.hasNextPage || !p.endCursor) return out;
    after = p.endCursor;
  }
}

const byId = <T extends { id: string }>(rows: T[]) => new Map(rows.map((r) => [r.id, r]));

export interface ProposalView extends ProposalRecord {
  edits: Edit[];
}

export interface Store {
  stores: StoreRecord[];
  storeById: Map<string, StoreRecord>;
  staff: StaffRecord[];
  staffById: Map<string, StaffRecord>;
  /** 時給が読めたか（店長・エリアマネージャー・管理者で、時給の行があるとき）。読めなければ人件費は出さない */
  costVisible: boolean;
  requirements: { storeId: string; date: string; hour: number; requiredStaff: number; expectedOrders: number }[];
  official: Plan;
  /** 新しい順 */
  proposals: ProposalView[];
  users: AppUserRecord[];
  settings: Record<string, string>;
  /** 扱う月（今日の月から 3 か月） */
  months: string[];
  /** 扱う範囲の全日（months の 1 日〜末日） */
  dates: string[];
  /** 確定した店 × 月（confirmKey(storeId, month)） */
  confirmed: Set<string>;
  /** 確定の記録（新しい順） */
  confirmations: PeriodConfirmationRecord[];
  /** 従業員（Staff.id）→ 勤務条件 */
  rules: Map<string, Rule>;
  /** 今日（設定の asOfDate があればそれ。デモデータ用） */
  asOf: string;
  /** asOf が設定（デモ）で決まっているか。false なら実際の日付なので、操作の時点の日付で締切を確かめ直す */
  asOfFixed: boolean;
  /** スタッフの変更申請の締切（何日前まで） */
  deadlineDays: number;
  /** この日より前の日付はスタッフから申請できない */
  cutoff: string;
  /** 店（Store.id）→ シフトの型（早番・中番・遅番の順） */
  patterns: Map<string, Pattern[]>;
  /** 月（'2026-11'）→ 従業員（Staff.id）→ 本人が出した希望（出していない人は無い） */
  wishesByMonth: Map<string, Map<string, Wish & { id?: string }>>;
  /** 希望の締切：対象の月の何か月前の 1 日か */
  wishLeadMonths: number;
  /** 確定の目安：月の初日の何日前か */
  confirmLeadDays: number;
}

export const toRule = (r: StaffRuleRecord): Rule => ({
  windows: parseWindows(r.windowsJson),
  maxWeeklyMinutes: r.maxWeeklyMinutes,
  tags: (r.tags ?? '').split(',').map((t) => t.trim()).filter(Boolean),
  note: r.note,
  source: r.source === '設定' ? '設定' : '推定',
});

export function datesBetween(from: string, to: string): string[] {
  const out: string[] = [];
  if (!from || !to) return out;
  for (let d = new Date(`${from}T00:00:00Z`); d <= new Date(`${to}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1))
    out.push(d.toISOString().slice(0, 10));
  return out;
}

export const toPlan = (rows: ShiftRecord[]): Plan =>
  Object.fromEntries(
    rows.map((s) => [
      s.id,
      { key: s.id, staffId: s.staffId, storeId: s.storeId, date: s.date, startMin: s.startMin, endMin: s.endMin, ...(s.offWishReason ? { offWishReason: s.offWishReason } : {}) },
    ]),
  );

export const toEdit = (e: ProposalEditRecord): Edit => ({
  op: e.op,
  shiftId: e.shiftId,
  staffId: e.staffId,
  storeId: e.storeId,
  date: e.date,
  from: e.fromStartMin !== undefined && e.fromEndMin !== undefined ? { startMin: e.fromStartMin, endMin: e.fromEndMin } : undefined,
  to: e.toStartMin !== undefined && e.toEndMin !== undefined ? { startMin: e.toStartMin, endMin: e.toEndMin } : undefined,
  ...(e.reason ? { reason: e.reason } : {}),
});

export async function loadUsers(): Promise<AppUserRecord[]> {
  return readAll<AppUserRecord>(await getRayfinClient(), 'AppUser');
}

export async function loadStore(): Promise<Store> {
  const c = await getRayfinClient();
  const [stores, staffRows, reqs, shifts, proposals, edits, users, settings, ruleRows, costs, patternRows, wishRows, confirmRows] = await Promise.all([
    readAll<StoreRecord>(c, 'Store'),
    readAll<StaffRecord>(c, 'Staff'),
    readAll<RequirementRecord>(c, 'Requirement'),
    readAll<ShiftRecord>(c, 'Shift'),
    readAll<ProposalRecord>(c, 'Proposal'),
    readAll<ProposalEditRecord>(c, 'ProposalEdit'),
    readAll<AppUserRecord>(c, 'AppUser'),
    readAll<AppSettingRecord>(c, 'AppSetting'),
    readAll<StaffRuleRecord>(c, 'StaffRule'),
    // サーバー側のポリシーで、自分が見てよい行（viewerEmail が自分）しか返ってこない
    readAll<StaffCostRecord>(c, 'StaffCost').catch(() => [] as StaffCostRecord[]),
    readAll<ShiftPatternRecord>(c, 'ShiftPattern').catch(() => [] as ShiftPatternRecord[]),
    readAll<ShiftWishRecord>(c, 'ShiftWish').catch(() => [] as ShiftWishRecord[]),
    readAll<PeriodConfirmationRecord>(c, 'PeriodConfirmation').catch(() => [] as PeriodConfirmationRecord[]),
  ]);
  const costById = new Map(costs.map((x) => [x.staffId, x.hourlyCost]));
  const staff = staffRows.map((p) => (costById.has(p.id) ? { ...p, hourlyCost: costById.get(p.id) } : p));
  stores.sort((a, b) => a.storeCode.localeCompare(b.storeCode));
  staff.sort((a, b) => a.employeeCode.localeCompare(b.employeeCode));
  const editsBy = new Map<string, Edit[]>();
  for (const e of edits) editsBy.set(e.proposalId, [...(editsBy.get(e.proposalId) ?? []), toEdit(e)]);
  const s = Object.fromEntries(settings.map((x) => [x.key, x.value]));
  const idByCode = new Map(staff.map((p) => [p.employeeCode, p.id]));
  const rules = new Map<string, Rule>();
  for (const r of ruleRows) {
    const id = idByCode.get(r.employeeCode);
    if (id) rules.set(id, toRule(r));
  }
  const asOf = /^\d{4}-\d{2}-\d{2}$/.test(s.asOfDate ?? '') ? s.asOfDate : todayIso();
  const deadlineDays = Number.isFinite(Number(s.requestDeadlineDays)) && s.requestDeadlineDays !== undefined ? Number(s.requestDeadlineDays) : 7;
  const patterns = groupPatterns(patternRows);
  const months = windowMonths(asOf, windowCount(settingNum(s.wishLeadMonths, 1)));
  return {
    ...assembleStore({ stores, staff, settings: s, months, rules, asOf, deadlineDays, patterns, confirmRows }),
    asOfFixed: /^\d{4}-\d{2}-\d{2}$/.test(s.asOfDate ?? ''),
    costVisible: costs.length > 0,
    requirements: reqs.map((r) => ({
      storeId: r.storeId, date: r.date, hour: r.hour, requiredStaff: r.requiredStaff, expectedOrders: r.expectedOrdersX100 / 100,
    })),
    official: toPlan(shifts),
    proposals: proposals
      .map((p) => ({ ...p, edits: editsBy.get(p.id) ?? [] }))
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()),
    users,
    wishesByMonth: wishesByMonth(wishRows, months, idByCode, [...new Set(patternRows.map((p) => p.name))]),
  };
}

const settingNum = (v: string | undefined, dflt: number) => (v !== undefined && v !== '' && Number.isFinite(Number(v)) ? Number(v) : dflt);

/** 読み込んだ行から、月・確定まわりを組み立てる（テスト用の Store もこれを使う） */
export function assembleStore(a: {
  stores: StoreRecord[];
  staff: StaffRecord[];
  settings: Record<string, string>;
  months: string[];
  rules: Map<string, Rule>;
  asOf: string;
  deadlineDays: number;
  patterns: Map<string, Pattern[]>;
  confirmRows: PeriodConfirmationRecord[];
}) {
  return {
    stores: a.stores,
    storeById: byId(a.stores),
    staff: a.staff,
    staffById: byId(a.staff),
    settings: a.settings,
    months: a.months,
    dates: a.months.flatMap(monthDates),
    confirmed: new Set(a.confirmRows.map((r) => confirmKey(r.storeId, r.month))),
    confirmations: [...a.confirmRows].sort((x, y) => y.confirmedAt.getTime() - x.confirmedAt.getTime()),
    rules: a.rules,
    asOf: a.asOf,
    deadlineDays: a.deadlineDays,
    cutoff: requestCutoff(a.asOf, a.deadlineDays),
    patterns: a.patterns,
    wishLeadMonths: settingNum(a.settings.wishLeadMonths, 1),
    confirmLeadDays: settingNum(a.settings.confirmLeadDays, 14),
  };
}

export function groupPatterns(rows: { storeId: string; name: string; startMin: number; endMin: number; sortOrder: number }[]): Map<string, Pattern[]> {
  const out = new Map<string, Pattern[]>();
  for (const r of rows) out.set(r.storeId, [...(out.get(r.storeId) ?? []), { name: r.name, startMin: r.startMin, endMin: r.endMin, sortOrder: r.sortOrder }]);
  for (const v of out.values()) v.sort((a, b) => a.sortOrder - b.sortOrder);
  return out;
}

/** 月ごとの希望（同じ人が同じ月に何度も出したら最後のもの） */
export function wishesByMonth(rows: ShiftWishRecord[], months: string[], idByCode: Map<string, string>, names: string[]) {
  const out = new Map<string, Map<string, Wish & { id?: string }>>(months.map((m) => [m, new Map()]));
  const sorted = [...rows].sort((a, b) => a.submittedAt.getTime() - b.submittedAt.getTime());
  for (const w of sorted) {
    const id = idByCode.get(w.employeeCode);
    const m = out.get(w.month);
    if (id && m)
      m.set(id, { id: w.id, marks: parseMarks(w.marksJson, names, monthDates(w.month).length), source: '提出', submittedAt: w.submittedAt, note: w.note });
  }
  return out;
}

/** 本人の希望を保存する（同じ人・同じ月の行があれば上書き）。 */
export async function saveWish(args: { employeeCode: string; month: string; marks: WishMarks; note?: string; actorEmail: string }): Promise<void> {
  const c = await getRayfinClient();
  const body = {
    employeeCode: args.employeeCode,
    month: args.month,
    marksJson: serializeMarks(args.marks),
    note: args.note?.trim().slice(0, 200) || null,
    submittedAt: new Date(),
    updatedBy: args.actorEmail.slice(0, 200),
  };
  const rows = await readAll<ShiftWishRecord>(c, 'ShiftWish', { employeeCode: { eq: args.employeeCode } });
  const same = rows.filter((r) => r.month === args.month);
  if (same.length) {
    await api(c, 'ShiftWish').update({ id: same[0].id }, body);
    for (const extra of same.slice(1)) await api(c, 'ShiftWish').delete({ id: extra.id });
  } else await api(c, 'ShiftWish').create(Object.fromEntries(Object.entries(body).filter(([, v]) => v !== null)));
}

/** 店 × 月を確定する（同じ店・月の行が既にあれば何もしない）。 */
export async function confirmPeriod(args: { storeId: string; month: string; actorEmail: string }): Promise<void> {
  const c = await getRayfinClient();
  const rows = await readAll<PeriodConfirmationRecord>(c, 'PeriodConfirmation', { storeId: { eq: args.storeId } });
  if (rows.some((r) => r.month === args.month)) return;
  await api(c, 'PeriodConfirmation').create({ storeId: args.storeId, month: args.month, confirmedAt: new Date(), confirmedBy: args.actorEmail.slice(0, 200) });
  await setSetting(c, 'lastPlanChange', new Date().toISOString()).catch(() => {});
}

// ------------------------------------------------------------------ 書き込み

/** 設定を 1 つ保存する（管理者の「設定」画面から）。空文字は削除。 */
export async function saveSetting(key: string, value: string): Promise<void> {
  const c = await getRayfinClient();
  if (value === '') {
    for (const r of await readAll<AppSettingRecord>(c, 'AppSetting', { key: { eq: key } })) await api(c, 'AppSetting').delete({ id: r.id });
    return;
  }
  await setSetting(c, key, value);
}

/** 勤務条件を保存する（店長・本人）。同じ従業員番号の行があれば上書き。 */
export async function saveRule(employeeCode: string, rule: Rule, actorEmail: string): Promise<void> {
  const c = await getRayfinClient();
  const body = Object.fromEntries(
    Object.entries({
      employeeCode,
      windowsJson: JSON.stringify(rule.windows),
      maxWeeklyMinutes: rule.maxWeeklyMinutes,
      tags: rule.tags.join(',').slice(0, 200) || undefined,
      note: rule.note?.trim().slice(0, 200) || undefined,
      source: '設定',
      updatedBy: actorEmail.slice(0, 200),
    }).filter(([, v]) => v !== undefined),
  );
  const rows = await readAll<StaffRuleRecord>(c, 'StaffRule', { employeeCode: { eq: employeeCode } });
  if (rows.length) {
    await api(c, 'StaffRule').update({ id: rows[0].id }, { maxWeeklyMinutes: null, tags: null, note: null, ...body });
    for (const extra of rows.slice(1)) await api(c, 'StaffRule').delete({ id: extra.id });
  } else await api(c, 'StaffRule').create(body);
}

async function setSetting(c: Client, key: string, value: string) {
  const rows = await readAll<AppSettingRecord>(c, 'AppSetting', { key: { eq: key } });
  if (rows.length) await api(c, 'AppSetting').update({ id: rows[0].id }, { value });
  else await api(c, 'AppSetting').create({ key, value });
}

export class ConflictError extends Error {
  constructor(readonly conflicts: string[]) {
    super(`今の確定シフトと合わないため反映できません（${conflicts.length} 件）。作り直してください。`);
    this.name = 'ConflictError';
  }
}

/** 今の DB の確定シフトを読み直して突き合わせ、問題がなければ書く。 */
async function applyToOfficial(c: Client, edits: Edit[], nameOf: (id: string) => string) {
  const official = toPlan(await readAll<ShiftRecord>(c, 'Shift'));
  const w = planWrites(official, edits, nameOf);
  if (w.conflicts.length) throw new ConflictError(w.conflicts);
  for (const id of w.deletes) await api(c, 'Shift').delete({ id });
  for (const u of w.updates)
    await api(c, 'Shift').update({ id: u.id }, { storeId: u.storeId, startMin: u.startMin, endMin: u.endMin, offWishReason: u.offWishReason ?? null });
  for (const row of w.creates) await api(c, 'Shift').create(row);
  await setSetting(c, 'lastPlanChange', new Date().toISOString()).catch(() => {});
}

const editRow = (proposalId: string, e: Edit): Row =>
  Object.fromEntries(
    Object.entries({
      proposalId,
      op: e.op,
      shiftId: e.shiftId,
      staffId: e.staffId,
      storeId: e.storeId,
      date: e.date,
      fromStartMin: e.from?.startMin,
      fromEndMin: e.from?.endMin,
      toStartMin: e.to?.startMin,
      toEndMin: e.to?.endMin,
      reason: e.reason?.trim().slice(0, 200) || undefined,
    }).filter(([, v]) => v !== undefined),
  );

/**
 * 変更案を保存する。direct（承認なしで確定できる人）なら、先に突き合わせてから原本に反映し、
 * 状態を「確定」にする。そうでなければ「承認待ち」で保存するだけ。
 */
export async function submitProposal(args: {
  title: string;
  edits: Edit[];
  actor: Actor;
  storeId: string;
  direct: boolean;
  nameOf: (staffId: string) => string;
}): Promise<void> {
  const { title, edits, actor, storeId, direct, nameOf } = args;
  if (!edits.length) throw new Error('変更がありません。');
  if (!actor.email) throw new Error('サインイン中のメールが分かりません。');
  const c = await getRayfinClient();
  if (direct) {
    const w = planWrites(toPlan(await readAll<ShiftRecord>(c, 'Shift')), edits, nameOf);
    if (w.conflicts.length) throw new ConflictError(w.conflicts);
  }
  const p = await api(c, 'Proposal').create({
    title,
    authorEmail: actor.email,
    authorName: actor.name,
    storeId,
    status: 'pending',
    createdAt: new Date(),
  });
  for (const e of edits) await api(c, 'ProposalEdit').create(editRow(p.id, e));
  if (!direct) return;
  await applyToOfficial(c, edits, nameOf);
  await api(c, 'Proposal').update(
    { id: p.id },
    { status: 'confirmed', deciderEmail: actor.email, deciderName: actor.name, decidedAt: new Date() },
  );
}

/** 承認（原本に反映）または差し戻し。承認で突き合わせに失敗したら ConflictError。 */
export async function decideProposal(args: {
  proposal: ProposalView;
  approve: boolean;
  actor: Actor;
  comment?: string;
  nameOf: (staffId: string) => string;
}): Promise<void> {
  const { proposal, approve, actor, comment, nameOf } = args;
  const c = await getRayfinClient();
  if (approve) await applyToOfficial(c, proposal.edits, nameOf);
  await api(c, 'Proposal').update(
    { id: proposal.id },
    Object.fromEntries(
      Object.entries({
        status: approve ? 'approved' : 'rejected',
        deciderEmail: actor.email ?? undefined,
        deciderName: actor.name,
        decidedAt: new Date(),
        comment: comment?.trim() || undefined,
      }).filter(([, v]) => v !== undefined),
    ),
  );
}

/** 自分の承認待ちの変更案を取り下げる（明細ごと消す）。 */
export async function withdrawProposal(proposal: ProposalView): Promise<void> {
  const c = await getRayfinClient();
  const edits = await readAll<ProposalEditRecord>(c, 'ProposalEdit', { proposalId: { eq: proposal.id } });
  for (const e of edits) await api(c, 'ProposalEdit').delete({ id: e.id });
  await api(c, 'Proposal').delete({ id: proposal.id });
}

// ------------------------------------------------------------------ 利用者

export async function saveUser(row: Omit<AppUserRecord, 'id'> & { id?: string }): Promise<void> {
  const c = await getRayfinClient();
  const body = Object.fromEntries(
    Object.entries({
      email: row.email.trim(), name: row.name.trim(), role: row.role,
      storeId: row.storeId || undefined, employeeCode: row.employeeCode?.trim() || undefined,
    })
      .filter(([, v]) => v !== undefined),
  );
  if (row.id) await api(c, 'AppUser').update({ id: row.id }, { storeId: null, employeeCode: null, ...body });
  else await api(c, 'AppUser').create(body);
}

export async function deleteUser(id: string): Promise<void> {
  await api(await getRayfinClient(), 'AppUser').delete({ id });
}

// ------------------------------------------------------------------ 取込

/**
 * ノートブックの取込ファイルで、店舗・従業員・必要人数・シフトを全件入れ替える。
 * 変更案・履歴・確定の記録も消え、confirmedMonths の月を全店確定にする。利用者（AppUser）は残すが、
 * 店長の担当店舗は storeCode で付け直す。
 */
export async function importAll(f: ImportFile, onProgress: (label: string) => void): Promise<void> {
  const c = await getRayfinClient();

  const oldStores = await readAll<StoreRecord>(c, 'Store');
  const codeOfOldStore = new Map(oldStores.map((s) => [s.id, s.storeCode]));
  const users = await readAll<AppUserRecord>(c, 'AppUser');

  for (const name of ['ProposalEdit', 'Proposal', 'PeriodConfirmation', 'Shift', 'Requirement', 'ShiftPattern', 'Staff', 'Store'] as const) {
    onProgress(`${name} を削除中…`);
    const ids = (await readAll<{ id: string }>(c, name)).map((r) => r.id);
    await batchDelete(name, ids);
  }

  onProgress('店舗を登録中…');
  const storeIds = await batchCreate('Store', f.stores.map((s) => Object.fromEntries(Object.entries(s).filter(([, v]) => v !== undefined && v !== null))));
  const storeId = new Map(f.stores.map((s, i) => [s.storeCode, storeIds[i]]));

  onProgress('従業員を登録中…');
  const staffIds = await batchCreate(
    'Staff',
    f.staff.map((s) =>
      Object.fromEntries(
        Object.entries({
          employeeCode: s.employeeCode, name: s.name, homeStoreId: storeId.get(s.homeStoreCode),
          employmentType: s.employmentType, jobTitle: s.jobTitle,
        }).filter(([, v]) => v !== undefined && v !== null),
      ),
    ),
  );
  const staffId = new Map(f.staff.map((s, i) => [s.employeeCode, staffIds[i]]));

  onProgress('必要人数を登録中…');
  await batchCreate(
    'Requirement',
    f.requirements.map((r) => ({
      storeId: storeId.get(r.storeCode), date: r.date, hour: r.hour, requiredStaff: r.requiredStaff,
      expectedOrdersX100: Math.round(r.expectedOrders * 100),
    })),
  );

  onProgress('シフトの型を登録中…');
  await batchCreate(
    'ShiftPattern',
    (f.patterns ?? []).map((p) => ({ storeId: storeId.get(p.storeCode), name: p.name, startMin: p.startMin, endMin: p.endMin, sortOrder: p.sortOrder })),
  );

  onProgress('シフトを登録中…');
  await batchCreate(
    'Shift',
    f.shifts.map((s) => ({
      staffId: staffId.get(s.employeeCode), storeId: storeId.get(s.storeCode), date: s.date, startMin: s.startMin, endMin: s.endMin,
    })),
  );

  onProgress('確定済みの月を登録中…');
  const now = new Date();
  await batchCreate(
    'PeriodConfirmation',
    f.confirmedMonths.flatMap((month) => [...storeId.values()].map((id) => ({ storeId: id, month, confirmedAt: now, confirmedBy: '取込' }))),
  );

  onProgress('勤務条件の目安を登録中…');
  // 店長・本人が設定した条件（source='設定'）は残し、推定のものだけ入れ替える
  const oldRules = await readAll<StaffRuleRecord>(c, 'StaffRule');
  const keep = new Set(oldRules.filter((r) => r.source === '設定').map((r) => r.employeeCode));
  await batchDelete('StaffRule', oldRules.filter((r) => r.source !== '設定').map((r) => r.id));
  await batchCreate(
    'StaffRule',
    (f.rules ?? [])
      .filter((r) => !keep.has(r.employeeCode))
      .map((r) => ({
        employeeCode: r.employeeCode,
        windowsJson: JSON.stringify(r.windows),
        maxWeeklyMinutes: r.maxWeeklyMinutes,
        ...(r.tags.length ? { tags: r.tags.join(',') } : {}),
        source: '推定',
      })),
  );

  onProgress('利用者の担当店舗を付け直し中…');
  for (const u of users) {
    const code = u.storeId ? codeOfOldStore.get(u.storeId) : undefined;
    const next = code ? storeId.get(code) : undefined;
    if (u.storeId && next !== u.storeId) await api(c, 'AppUser').update({ id: u.id }, { storeId: next ?? null });
  }

  onProgress('設定を保存中…');
  await setSetting(c, 'asOfDate', f.asOfDate);
  await setSetting(c, 'importedAt', new Date().toISOString());
  await setSetting(c, 'params', JSON.stringify(f.params).slice(0, 2000));
  await setSetting(c, 'lastPlanChange', new Date().toISOString());
}
