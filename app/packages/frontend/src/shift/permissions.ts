import type { AppUserRecord, ProposalRecord, Role } from '@rayfin-app/shared';
import type { Edit } from './model';

/**
 * 役割と権限。
 *
 * | 操作                               | スタッフ           | 店長               | エリアマネージャー | 管理者 |
 * |------------------------------------|--------------------|--------------------|--------------------|--------|
 * | 全店を見る                         | ○                  | ○                  | ○                  | ○      |
 * | ボードでシフトを組み替える         | ×                  | 自店だけ           | 全店               | 全店   |
 * | 自分のシフトの変更申請             | ○                  | －                 | －                 | －     |
 * | 直接確定（承認なし）               | ×                  | 自店の人を自店で   | ○                  | ○      |
 * | 他人の変更案を承認・差し戻し       | ×                  | 自店に関わるもの   | ○                  | ○      |
 * | 利用者の登録・データ取込           | ×                  | ×                  | ×                  | ○      |
 *
 * 店長が「よその店の人を借りる（応援）」「自店の人をよそに貸す」変更は、
 * 相手の店の店長かエリアマネージャーの承認が要る。
 */

export const ROLES: readonly Role[] = ['スタッフ', '店長', 'エリアマネージャー', '管理者'];
export const isRole = (v: unknown): v is Role => ROLES.includes(v as Role);

export interface Actor {
  email: string | null;
  name: string;
  role: Role | null;
  /** 店長の担当店舗 */
  storeId?: string;
  /** スタッフ本人の従業員番号（Staff.employeeCode） */
  employeeCode?: string;
  /** デモ用に立場を切り替えている（管理者のみ） */
  demo?: boolean;
  /** サインインしているが、利用者として登録されていない */
  unregistered?: boolean;
}

export const VIEWER: Actor = { email: null, name: '閲覧のみ', role: null };

/**
 * メールを比べられる形にする。
 * 招待したゲスト（Entra B2B）は、サインイン名が alice_example.com#EXT#@contoso.onmicrosoft.com の形で来ることがあるので、
 * alice@example.com に戻してから比べる（ドメインに _ は使えないので、最後の _ が @ だったところ）。
 */
export function canonicalEmail(s: string): string {
  const t = s.trim().toLowerCase();
  const m = /^(.+)#ext#@/.exec(t);
  if (!m) return t;
  const i = m[1].lastIndexOf('_');
  return i < 0 ? m[1] : `${m[1].slice(0, i)}@${m[1].slice(i + 1)}`;
}

const norm = canonicalEmail;

/**
 * サインイン中のメールから立場を決める。
 * - 利用者が 1 人も登録されていなければ、最初にサインインした人を管理者として扱う（初期設定のため）。
 *   サインインは Entra ID だけ（社員と、招待したゲスト）なので、知らない人がここに来ることはない
 * - 登録されていない人は何もできない（店長・管理者に登録してもらう）
 */
export function resolveActor(
  email: string | null,
  users: AppUserRecord[] | null,
): Actor {
  if (!email || !users) return VIEWER;
  if (users.length === 0) return { email, name: email, role: '管理者' };
  const u = users.find((x) => norm(x.email) === norm(email));
  if (!u) return { email, name: email, role: null, unregistered: true };
  return { email, name: u.name, role: isRole(u.role) ? u.role : null, storeId: u.storeId, employeeCode: u.employeeCode };
}

const isManagerOf = (a: Actor, storeId: string) => a.role === '店長' && a.storeId === storeId;
const isWide = (a: Actor) => a.role === 'エリアマネージャー' || a.role === '管理者';

/** 店長が、ほかの店の承認なしで確定できる明細か（自店の人を自店で動かすだけ）。 */
function ownStoreOnly(a: Actor, edits: Edit[], homeOf: (staffId: string) => string | undefined) {
  return edits.every((e) => isManagerOf(a, e.storeId) && homeOf(e.staffId) === a.storeId);
}

export function canPropose(a: Actor): boolean {
  return a.role !== null;
}

/** ボードでこの店のシフトを組み替えられるか（店長は自店だけ。スタッフは自分の申請だけ）。 */
export function canEditStore(a: Actor, storeId: string): boolean {
  if (isWide(a)) return true;
  return a.role === '店長' && a.storeId === storeId;
}

/** 自分のシフトの変更申請を出せるか（従業員番号がひも付いたスタッフ）。 */
export function canRequestOwn(a: Actor): boolean {
  return a.role === 'スタッフ' && !!a.employeeCode;
}

/** この明細を、この人が承認なしで確定できるか。 */
export function canConfirmDirectly(a: Actor, edits: Edit[], homeOf: (staffId: string) => string | undefined): boolean {
  if (!a.role || edits.length === 0) return false;
  if (isWide(a)) return true;
  if (a.role === '店長') return ownStoreOnly(a, edits, homeOf);
  return false;
}

/** 変更案に関わる店舗（勤務先と、動かす人の所属店舗）。 */
export function storesInvolved(edits: Edit[], homeOf: (staffId: string) => string | undefined): Set<string> {
  const s = new Set<string>();
  for (const e of edits) {
    s.add(e.storeId);
    const h = homeOf(e.staffId);
    if (h) s.add(h);
  }
  return s;
}

/**
 * この人がこの変更案を承認・差し戻しできるか。
 * - 自分の変更案は判断できない（デモで立場を切り替えている場合を除く）
 * - 店長は、自店が関わる変更案を判断できる。ただし作成者と同じ店の店長は、
 *   ほかの店が関わらない変更案（自店のスタッフが出したもの）だけ。他店が関わるものは相手の店が判断する
 */
export function canDecide(
  a: Actor,
  p: Pick<ProposalRecord, 'authorEmail' | 'storeId' | 'status'>,
  edits: Edit[],
  homeOf: (staffId: string) => string | undefined,
): boolean {
  if (p.status !== 'pending' || !a.role || !a.email) return false;
  if (!a.demo && norm(a.email) === norm(p.authorEmail)) return false;
  if (isWide(a)) return true;
  if (a.role !== '店長' || !a.storeId) return false;
  const involved = storesInvolved(edits, homeOf);
  if (!involved.has(a.storeId)) return false;
  if (p.storeId !== a.storeId) return true;
  return [...involved].every((s) => s === a.storeId);
}

export function canAdmin(a: Actor): boolean {
  return a.role === '管理者' && !a.demo;
}

/** 画面に出す立場の名前（例：京都四条店 店長）。 */
export function actorLabel(a: Actor, storeName: (id: string) => string | undefined): string {
  if (!a.role) return '閲覧のみ';
  const st = a.storeId ? storeName(a.storeId) : undefined;
  return `${st ? `${st} ` : ''}${a.role}${a.demo ? '（デモ）' : ''}`;
}
