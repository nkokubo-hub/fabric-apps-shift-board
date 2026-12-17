import { describe, expect, it } from 'vitest';
import type { AppUserRecord } from '@rayfin-app/shared';

import type { Edit } from './model';
import { canConfirmDirectly, canDecide, canEditStore, canRequestOwn, resolveActor, canonicalEmail, type Actor } from './permissions';

const home: Record<string, string> = { kyotoStaff: 'KYOTO', umedaStaff: 'UMEDA' };
const homeOf = (id: string) => home[id];
const edit = (staffId: string, storeId: string): Edit => ({
  op: 'update', shiftId: 'x', staffId, storeId, date: '2026-10-24', from: { startMin: 600, endMin: 900 }, to: { startMin: 600, endMin: 900 },
});
const kyotoMgr: Actor = { email: 'k@x', name: '京都店長', role: '店長', storeId: 'KYOTO' };
const umedaMgr: Actor = { email: 'u@x', name: '梅田店長', role: '店長', storeId: 'UMEDA' };
const area: Actor = { email: 'a@x', name: 'エリア', role: 'エリアマネージャー' };
const staff: Actor = { email: 's@x', name: 'スタッフ', role: 'スタッフ' };

describe('resolveActor', () => {
  const users: AppUserRecord[] = [{ id: '1', email: 'K@X', name: '京都店長', role: '店長', storeId: 'KYOTO' }];
  it('matches email case-insensitively', () => {
    expect(resolveActor('k@x', users)).toMatchObject({ role: '店長', storeId: 'KYOTO' });
  });
  it('gives an unregistered signed-in user nothing (店長に登録してもらう)', () => {
    expect(resolveActor('other@x', users)).toMatchObject({ role: null, unregistered: true });
  });
  it('makes the first signed-in user 管理者 while nobody is registered', () => {
    expect(resolveActor('first@x', []).role).toBe('管理者');
  });
  it('matches an invited guest by the email they were invited with', () => {
    const staffUsers: AppUserRecord[] = [{ id: '2', email: 'Nomura.Miho@example.com', name: '野村', role: 'スタッフ', employeeCode: 'E1' }];
    expect(resolveActor('nomura.miho_example.com#EXT#@contoso.onmicrosoft.com', staffUsers)).toMatchObject({ role: 'スタッフ', employeeCode: 'E1' });
    expect(canonicalEmail('a_b_c_example.co.jp#EXT#@t.onmicrosoft.com')).toBe('a_b_c@example.co.jp');
    expect(canonicalEmail(' K@X ')).toBe('k@x');
  });
  it('is view-only without a session or before users load', () => {
    expect(resolveActor(null, users).role).toBeNull();
    expect(resolveActor('k@x', null).role).toBeNull();
  });
});

describe('canEditStore / canRequestOwn', () => {
  it('a store manager rearranges only their own store', () => {
    expect(canEditStore(kyotoMgr, 'KYOTO')).toBe(true);
    expect(canEditStore(kyotoMgr, 'UMEDA')).toBe(false);
  });
  it('an area manager rearranges any store; スタッフ none', () => {
    expect(canEditStore(area, 'UMEDA')).toBe(true);
    expect(canEditStore(staff, 'KYOTO')).toBe(false);
  });
  it('スタッフ linked to an employee can request changes to own shifts', () => {
    expect(canRequestOwn({ ...staff, employeeCode: 'E1' })).toBe(true);
    expect(canRequestOwn(staff)).toBe(false);
    expect(resolveActor('s@x', [{ id: '9', email: 's@x', name: 'S', role: 'スタッフ', employeeCode: 'E1' }]).employeeCode).toBe('E1');
  });
});

describe('canConfirmDirectly', () => {
  it('lets a store manager confirm own staff in own store', () => {
    expect(canConfirmDirectly(kyotoMgr, [edit('kyotoStaff', 'KYOTO')], homeOf)).toBe(true);
  });
  it('requires approval when a store manager borrows staff from another store', () => {
    expect(canConfirmDirectly(kyotoMgr, [edit('umedaStaff', 'KYOTO')], homeOf)).toBe(false);
  });
  it('lets an area manager confirm anything and never lets スタッフ confirm', () => {
    expect(canConfirmDirectly(area, [edit('umedaStaff', 'KYOTO')], homeOf)).toBe(true);
    expect(canConfirmDirectly(staff, [edit('kyotoStaff', 'KYOTO')], homeOf)).toBe(false);
  });
});

describe('canDecide', () => {
  const p = { authorEmail: 'k@x', storeId: 'KYOTO', status: 'pending' as const };
  const borrow = [edit('umedaStaff', 'KYOTO')];
  it('the lending store manager (梅田) can approve 京都 borrowing 梅田 staff', () => {
    expect(canDecide(umedaMgr, p, borrow, homeOf)).toBe(true);
  });
  it('the author cannot approve their own proposal', () => {
    expect(canDecide(kyotoMgr, p, borrow, homeOf)).toBe(false);
  });
  it('an unrelated store manager cannot decide', () => {
    expect(canDecide({ ...umedaMgr, storeId: 'SAPPORO' }, p, borrow, homeOf)).toBe(false);
  });
  it('in demo mode the same email may decide as another role', () => {
    expect(canDecide({ ...umedaMgr, email: 'k@x', demo: true }, p, borrow, homeOf)).toBe(true);
  });
  it('a store manager approves a proposal from their own store staff that stays in their store', () => {
    const own = { authorEmail: 's@x', storeId: 'KYOTO', status: 'pending' as const };
    expect(canDecide(kyotoMgr, own, [edit('kyotoStaff', 'KYOTO')], homeOf)).toBe(true);
  });
  it('the borrowing store\'s other manager cannot approve borrowing from another store', () => {
    expect(canDecide({ ...kyotoMgr, email: 'k2@x' }, p, borrow, homeOf)).toBe(false);
  });
  it('nobody decides a proposal that is no longer pending', () => {
    expect(canDecide(area, { ...p, status: 'approved' }, borrow, homeOf)).toBe(false);
  });
});
