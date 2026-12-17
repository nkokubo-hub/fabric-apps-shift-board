import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import fixture from '@/test/fixtures/kyoto-umeda.json';
import { storeFromImport } from '@/test/store-from-import';

import type { ImportFile } from './import-file';
import type { Store } from './db';

let current: Store;
const submitProposal = vi.fn(async () => {});
const decideProposal = vi.fn(async () => {});
const saveWish = vi.fn(async (arg: unknown) => void arg);
const confirmPeriod = vi.fn(async (arg: unknown) => void arg);

vi.mock('./db', async (orig) => {
  const real = await orig<typeof import('./db')>();
  return {
    ...real,
    loadStore: () => Promise.resolve(current),
    submitProposal: (...a: unknown[]) => submitProposal(...(a as [])),
    decideProposal: (...a: unknown[]) => decideProposal(...(a as [])),
    withdrawProposal: vi.fn(),
    saveWish: (a: unknown) => saveWish(a),
    confirmPeriod: (a: unknown) => confirmPeriod(a),
  };
});

let email = 'kyoto@x';
vi.mock('@/hooks/auth.context', () => ({
  useAuth: () => ({ session: { user: { email } } }),
}));

import { ShiftBoard } from './ShiftBoard';

const satShift = Object.values(storeFromImport(fixture as unknown as ImportFile).official).find(
  (s) => s.storeId === 'S10' && s.date === '2026-10-24',
)!;
const users = [
  { id: 'u1', email: 'kyoto@x', name: '京都の店長', role: '店長' as const, storeId: 'S10' },
  { id: 'u2', email: 'umeda@x', name: '梅田の店長', role: '店長' as const, storeId: 'S11' },
  { id: 'u3', email: 'staff@x', name: 'スタッフ本人', role: 'スタッフ' as const, employeeCode: satShift.staffId },
];

/** 月を切り替えて、カレンダーの日を選ぶ（'10/24(土)'） */
function pickDay(label: string) {
  const m = Number(label.split('/')[0]);
  fireEvent.click(screen.getByRole('tab', { name: new RegExp(`^${m}月`) }));
  fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${label.replace(/[()]/g, '\\$&')}`) }));
}

const kpi = (label: string) => within(screen.getByText(label).parentElement!).getAllByRole('definition')[0].textContent;

beforeEach(() => {
  current = storeFromImport(fixture as unknown as ImportFile, { users });
  email = 'kyoto@x';
  submitProposal.mockClear();
  decideProposal.mockClear();
  confirmPeriod.mockClear();
});

describe('ShiftBoard', () => {
  it('opens the manager on their own store and shows shortage', async () => {
    render(<ShiftBoard />);
    expect(await screen.findByRole('heading', { name: /京都四条店 .* のシフト/ })).toBeVisible();
    expect(screen.getByText('京都四条店 店長')).toBeVisible();
    pickDay('11/2(月)'); // 作成中の月：必要人数だけあって、まだ誰も入っていない
    expect(Number(kpi('不足（のべ時間）'))).toBeGreaterThan(0);
  });

  it('calling support updates the chart numbers on the same screen, before anything is saved', async () => {
    render(<ShiftBoard />);
    await screen.findByRole('heading', { name: /京都四条店 .* のシフト/ });
    pickDay('10/24(土)');
    const before = Number(kpi('不足（のべ時間）'));
    const [first] = screen.getAllByRole('button', { name: '応援に入れる' });
    await act(async () => fireEvent.click(first));
    const after = Number(kpi('不足（のべ時間）'));
    expect(after).toBeLessThan(before);
    expect(screen.getByText(/変更前から −/)).toBeVisible();
    // 下書きに 1 件、梅田の人なので承認が要る
    const draft = screen.getByRole('region', { name: '変更案（下書き）' });
    expect(within(draft).getAllByRole('listitem')).toHaveLength(1);
    expect(within(draft).getByRole('button', { name: '承認を依頼する' })).toBeEnabled();
    expect(within(draft).getByText(/梅田店.*承認が要ります/)).toBeVisible();
    expect(submitProposal).not.toHaveBeenCalled();
  });

  it('sends a proposal for approval with the edits', async () => {
    render(<ShiftBoard />);
    await screen.findByRole('heading', { name: /京都四条店 .* のシフト/ });
    pickDay('10/24(土)');
    await act(async () => fireEvent.click(screen.getAllByRole('button', { name: '応援に入れる' })[0]));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '承認を依頼する' })));
    expect(submitProposal).toHaveBeenCalledTimes(1);
    const arg = (submitProposal.mock.calls[0] as unknown[])[0] as { direct: boolean; edits: { storeId: string }[] };
    expect(arg.direct).toBe(false);
    expect(arg.edits[0].storeId).toBe('S10');
  });

  it('the lending store manager sees the pending proposal and can approve it', async () => {
    const shift = Object.values(current.official).find((s) => s.storeId === 'S11' && s.date === '2026-10-24')!;
    current = {
      ...current,
      proposals: [
        {
          id: 'p1', title: '土曜の京都に応援', authorEmail: 'kyoto@x', authorName: '京都の店長', storeId: 'S10',
          status: 'pending', createdAt: new Date('2026-10-20T10:00:00Z'),
          edits: [{ op: 'update', shiftId: shift.key, staffId: shift.staffId, storeId: 'S10', date: shift.date,
            from: { startMin: shift.startMin, endMin: shift.endMin }, to: { startMin: shift.startMin, endMin: shift.endMin } }],
        },
      ],
    };
    email = 'umeda@x';
    render(<ShiftBoard />);
    const pending = await screen.findByRole('region', { name: '承認待ち（1）' });
    fireEvent.click(within(pending).getByRole('button', { name: '画面で確認' }));
    await waitFor(() => expect(screen.getByText(/を当てた結果を表示しています/)).toBeVisible());
    await act(async () => fireEvent.click(within(pending).getByRole('button', { name: '承認する' })));
    expect(decideProposal).toHaveBeenCalledTimes(1);
  });

  it('a store manager can only view another store (no support panel, locked)', async () => {
    render(<ShiftBoard />);
    await screen.findByRole('heading', { name: /京都四条店 .* のシフト/ });
    fireEvent.change(screen.getByRole('combobox', { name: '店舗' }), { target: { value: 'S11' } });
    expect(await screen.findByText('見るだけ（組み替えられるのは自店だけ）')).toBeVisible();
    expect(screen.queryByRole('button', { name: '応援に入れる' })).toBeNull();
  });

  it('a staff member asks for a day off from "わたしのシフト" in a few clicks', async () => {
    email = 'staff@x';
    render(<ShiftBoard />);
    const mine = await screen.findByRole('region', { name: 'わたしのシフト' });
    expect(screen.queryByRole('button', { name: '応援に入れる' })).toBeNull();
    const sat = within(mine).getByText('10/24(土)').closest('li')!;
    fireEvent.click(within(sat).getByRole('button', { name: 'お休みしたい' }));
    fireEvent.click(within(mine).getByRole('radio', { name: '私用' }));
    await act(async () => fireEvent.click(within(mine).getByRole('button', { name: /店長に申請する（1 件）/ })));
    expect(submitProposal).toHaveBeenCalledTimes(1);
    const arg = (submitProposal.mock.calls[0] as unknown[])[0] as {
      direct: boolean; storeId: string; title: string; edits: { op: string; shiftId?: string }[];
    };
    expect(arg.direct).toBe(false);
    expect(arg.storeId).toBe('S10');
    expect(arg.title).toContain('私用');
    expect(arg.edits).toEqual([expect.objectContaining({ op: 'delete', shiftId: satShift.key })]);
  });

  it('staff see a support shift once the working store confirms, even if the home store has not', async () => {
    email = 'staff@x';
    const sup = { key: 'sup1', staffId: satShift.staffId, storeId: 'S11', date: '2026-11-05', startMin: 600, endMin: 1140 };
    current = {
      ...current,
      official: { ...current.official, [sup.key]: sup },
      confirmed: new Set([...current.confirmed, 'S11|2026-11']),
    };
    render(<ShiftBoard />);
    const mine = await screen.findByRole('region', { name: 'わたしのシフト' });
    const day = within(mine).getByText('11/5(木)').closest('li')!;
    expect(within(day).getByText(/10:00/)).toBeVisible();
  });

  it('staff cannot request days before the deadline (7 days from 10/14 → from 10/21)', async () => {
    email = 'staff@x';
    render(<ShiftBoard />);
    const mine = await screen.findByRole('region', { name: 'わたしのシフト' });
    const mon = within(mine).getByText('10/19(月)').closest('li')!;
    expect(within(mon).getByText('締切済み')).toBeVisible();
    expect(within(mon).queryByRole('button')).toBeNull();
    const sat = within(mine).getByText('10/24(土)').closest('li')!;
    expect(within(sat).queryByText('締切済み')).toBeNull();
  });

  it('warns the manager when a change breaks someone\'s availability', async () => {
    const rules = new Map(current.rules);
    // 土曜に入っている京都のスタッフを「平日のみ」にする
    rules.set(satShift.staffId, { windows: [null, [480, 1200], [480, 1200], [480, 1200], [480, 1200], [480, 1200], null], tags: ['平日のみ'], source: '設定' });
    current = { ...current, rules };
    render(<ShiftBoard />);
    await screen.findByRole('heading', { name: /京都四条店 .* のシフト/ });
    pickDay('10/24(土)');
    // その人のシフトを 30 分ずらす（＝変更に含まれる）と、条件外の注意が出る
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`条件外：.*土曜は勤務できない`) }));
    fireEvent.click(screen.getByRole('button', { name: '30分後へ →' }));
    const draft = screen.getByRole('region', { name: '変更案（下書き）' });
    expect(within(draft).getByText(/勤務条件の外になります/)).toBeVisible();
    expect(within(draft).getByText(/土曜は勤務できない/)).toBeVisible();
  });

  it('staff can download this week\'s confirmed shifts as an .ics file', async () => {
    email = 'staff@x';
    const created: Blob[] = [];
    const origCreate = URL.createObjectURL;
    URL.createObjectURL = (b: Blob) => {
      created.push(b);
      return 'blob:test';
    };
    URL.revokeObjectURL = () => {};
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    try {
      render(<ShiftBoard />);
      const mine = await screen.findByRole('region', { name: 'わたしのシフト' });
      fireEvent.click(within(mine).getByRole('button', { name: /カレンダーに追加/ }));
      expect(click).toHaveBeenCalledTimes(1);
      const text = await created[0].text();
      expect(text).toContain('BEGIN:VCALENDAR');
      expect(text).toContain('DTSTART;TZID=Asia/Tokyo:20261024T');
    } finally {
      click.mockRestore();
      URL.createObjectURL = origCreate;
    }
  });

  it('someone who signed up but is not registered sees nothing but a note', async () => {
    email = 'stranger@example.com';
    render(<ShiftBoard />);
    expect(await screen.findByText('まだ利用者として登録されていません')).toBeVisible();
    expect(screen.queryByRole('region', { name: '全店の過不足' })).toBeNull();
  });

  it('a manager without readable wage rows sees no labor cost (wages are filtered on the server)', async () => {
    current = { ...current, costVisible: false };
    render(<ShiftBoard />);
    await screen.findByText('不足（のべ時間）');
    expect(screen.queryByText('人件費（円）')).toBeNull();
  });

  it('staff do not see labor cost', async () => {
    email = 'staff@x';
    render(<ShiftBoard />);
    await screen.findByRole('region', { name: 'わたしのシフト' });
    expect(screen.queryByText('人件費（円）')).toBeNull();
  });

  it('dragging a bar snaps it to a pattern, and Ctrl+Z undoes it', async () => {
    const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      width: 720, height: 36, top: 0, left: 0, right: 720, bottom: 36, x: 0, y: 0, toJSON: () => ({}),
    } as DOMRect);
    try {
      render(<ShiftBoard />);
      await screen.findByRole('heading', { name: /京都四条店 .* のシフト/ });
      pickDay('10/24(土)');
      const bar = screen.getAllByRole('button', { name: /^\S+ \S+ (?:\S+ )?\d+:\d{2}〜\d+:\d{2}/ })[0];
      const before = bar.getAttribute('aria-label')!;
      // 京都は 8:00〜20:00 の 12 時間 = 720px → 1px が 1 分。150 分動かすと、真ん中が一番近い型に吸い付く
      fireEvent.pointerDown(bar, { clientX: 100, button: 0, pointerId: 1 });
      fireEvent.pointerMove(bar, { clientX: 250, pointerId: 1 });
      fireEvent.pointerUp(bar, { clientX: 250, pointerId: 1 });
      const after = screen.getAllByRole('button', { name: /^\S+ \S+ (?:\S+ )?\d+:\d{2}〜\d+:\d{2}/ }).map((b) => b.getAttribute('aria-label')!);
      expect(after).not.toContain(before);
      const who = before.split(' ').slice(0, 2).join(' ');
      expect(after.filter((x) => x.startsWith(who)).some((x) => / (早番 7:30〜16:30|中番 10:00〜19:00|遅番 11:30〜20:30)/.test(x))).toBe(true);
      const draft = screen.getByRole('region', { name: '変更案（下書き）' });
      expect(within(draft).getAllByRole('listitem')).toHaveLength(1);
      fireEvent.keyDown(window, { key: 'z', ctrlKey: true });
      expect(within(draft).queryAllByRole('listitem')).toHaveLength(0);
      fireEvent.keyDown(window, { key: 'z', ctrlKey: true, shiftKey: true });
      expect(within(draft).getAllByRole('listitem')).toHaveLength(1);
    } finally {
      rect.mockRestore();
    }
  });

  it('Alt+drag moves a bar in 30-minute steps (an irregular shift)', async () => {
    const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      width: 720, height: 36, top: 0, left: 0, right: 720, bottom: 36, x: 0, y: 0, toJSON: () => ({}),
    } as DOMRect);
    try {
      render(<ShiftBoard />);
      await screen.findByRole('heading', { name: /京都四条店 .* のシフト/ });
      pickDay('10/24(土)');
      const bar = screen.getAllByRole('button', { name: /早番 7:30〜16:30/ })[0];
      const who = bar.getAttribute('aria-label')!.split(' ').slice(0, 2).join(' ');
      fireEvent.pointerDown(bar, { clientX: 100, button: 0, pointerId: 1 });
      fireEvent.pointerMove(bar, { clientX: 130, pointerId: 1, altKey: true });
      fireEvent.pointerUp(bar, { clientX: 130, pointerId: 1 });
      expect(screen.getAllByRole('button', { name: new RegExp(`^${who} 変則 8:00〜17:00`) }).length).toBeGreaterThan(0);
    } finally {
      rect.mockRestore();
    }
  });

  it('a submitted × needs a reason before the change can be confirmed', async () => {
    const st = storeFromImport(fixture as unknown as ImportFile, { users });
    const sat = 23; // 10/24 は 10 月の 24 日目
    const off = st.staff.find((p) => p.homeStoreId === 'S10' && !Object.values(st.official).some((s) => s.staffId === p.id && s.date === '2026-10-24'))!;
    const marks = Object.fromEntries((st.patterns.get('S10') ?? []).map((p) => [p.name, Array(31).fill('o')]));
    for (const k of Object.keys(marks)) marks[k][sat] = 'x';
    st.wishesByMonth.get('2026-10')!.set(off.id, { marks, source: '提出' });
    current = st;
    render(<ShiftBoard />);
    await screen.findByRole('heading', { name: /京都四条店 .* のシフト/ });
    pickDay('10/24(土)');
    fireEvent.click(screen.getByText(/この日おやすみの所属スタッフ/));
    fireEvent.click(screen.getByRole('button', { name: `＋ ${off.name}` }));
    const draft = screen.getByRole('region', { name: '変更案（下書き）' });
    const confirm = within(draft).getByRole('button', { name: /希望外 1 件を含めて確定する/ });
    expect(confirm).toBeDisabled();
    fireEvent.change(within(draft).getByRole('textbox', { name: new RegExp(`${off.name} .*希望外に入れる理由`) }), { target: { value: '社員が足りないため。本人了承済み' } });
    expect(confirm).toBeEnabled();
  });

  it('staff tap ◯ → △ → × per pattern and submit their wish', async () => {
    email = 'staff@x';
    saveWish.mockClear();
    render(<ShiftBoard />);
    await screen.findByRole('region', { name: /わたしの希望/ });
    const cell = screen.getByRole('button', { name: /^12\/5\(土\) 早番：/ });
    const first = cell.getAttribute('aria-label')!;
    fireEvent.click(cell);
    expect(cell.getAttribute('aria-label')).not.toBe(first);
    fireEvent.click(screen.getByRole('button', { name: /希望を提出する/ }));
    await waitFor(() => expect(saveWish).toHaveBeenCalledTimes(1));
    const arg = saveWish.mock.calls[0][0] as { month: string; marks: Record<string, string[]> };
    expect(arg.month).toBe('2026-12');
    expect(Object.keys(arg.marks)).toEqual(['早番', '中番', '遅番']);
  });

  it('a wish sent after the real deadline passed is refused', async () => {
    email = 'staff@x';
    saveWish.mockClear();
    // 「今日」が設定ではなく実際の日付。画面を開いたのは 10/14、送ったのは 12 月の締切（11/1）のあと
    current = { ...current, asOfFixed: false };
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-05T03:00:00Z'));
    try {
      render(<ShiftBoard />);
      await screen.findByRole('region', { name: /わたしの希望/ });
      fireEvent.click(screen.getByRole('button', { name: /^12\/5\(土\) 早番：/ }));
      fireEvent.click(screen.getByRole('button', { name: /希望を提出する/ }));
      expect(await screen.findByText(/締切を過ぎています。店長に相談してください/)).toBeVisible();
      expect(saveWish).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('staff wish uses a weekday template for the whole month', async () => {
    email = 'staff@x';
    saveWish.mockClear();
    render(<ShiftBoard />);
    const panel = await screen.findByRole('region', { name: /わたしの希望/ });
    const mon = within(panel).getByRole('button', { name: /^毎週 月曜 遅番：/ });
    fireEvent.click(mon); // ◯ → △
    fireEvent.click(mon); // △ → ×
    fireEvent.click(within(panel).getByRole('button', { name: 'この形で 12月 全部に入れる' }));
    fireEvent.click(within(panel).getByRole('button', { name: /希望を提出する/ }));
    await waitFor(() => expect(saveWish).toHaveBeenCalledTimes(1));
    const arg = saveWish.mock.calls[0][0] as { month: string; marks: Record<string, string[]> };
    expect(arg.month).toBe('2026-12');
    for (const day of [7, 14, 21, 28]) expect(arg.marks.遅番[day - 1]).toBe('x');
    expect(arg.marks.遅番[7]).toBe('o'); // 12/8(火)
    expect(arg.marks.早番[6]).toBe('o'); // 月曜の早番はそのまま
  });

  it('wish grid for a 28-day month saves 28 marks', async () => {
    email = 'staff@x';
    saveWish.mockClear();
    current = storeFromImport({ ...(fixture as unknown as ImportFile), asOfDate: '2026-12-14' }, { users });
    render(<ShiftBoard />);
    const panel = await screen.findByRole('region', { name: /わたしの希望/ });
    expect(panel).toHaveTextContent('2月');
    fireEvent.click(within(panel).getByRole('button', { name: /希望を提出する/ }));
    await waitFor(() => expect(saveWish).toHaveBeenCalledTimes(1));
    const arg = saveWish.mock.calls[0][0] as { month: string; marks: Record<string, string[]> };
    expect(arg.month).toBe('2027-02');
    expect(arg.marks.早番).toHaveLength(28);
  });

  it('my shifts show confirmed months only', async () => {
    email = 'staff@x';
    const nov = { ...satShift, key: 'nov1', date: '2026-11-02' }; // 11 月は保存済みだが未確定
    current = { ...current, official: { ...current.official, [nov.key]: nov } };
    const created: Blob[] = [];
    const origCreate = URL.createObjectURL;
    URL.createObjectURL = (b: Blob) => {
      created.push(b);
      return 'blob:test';
    };
    URL.revokeObjectURL = () => {};
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    try {
      render(<ShiftBoard />);
      const mine = await screen.findByRole('region', { name: 'わたしのシフト' });
      expect(within(mine).getByText('10/24(土)')).toBeVisible();
      expect(within(mine).queryByText('11/2(月)')).toBeNull();
      fireEvent.click(within(mine).getByRole('button', { name: /カレンダーに追加/ }));
      const text = await created[0].text();
      expect(text).toContain('20261024T');
      expect(text).not.toContain('20261102T');
    } finally {
      click.mockRestore();
      URL.createObjectURL = origCreate;
    }
  });

  it('staff get the phone-style page only (no board, no all-store table)', async () => {
    email = 'staff@x';
    render(<ShiftBoard />);
    await screen.findByRole('region', { name: 'わたしのシフト' });
    expect(screen.queryByRole('region', { name: '全店の過不足' })).toBeNull();
    expect(screen.queryByRole('region', { name: '選んだ店舗・日' })).toBeNull();
  });

  it('shows the store name as the page title (and in the browser tab)', async () => {
    render(<ShiftBoard />);
    expect(await screen.findByRole('heading', { level: 1, name: '京都四条店' })).toBeVisible();
    expect(document.title).toBe('京都四条店｜シフト調整ボード');
    fireEvent.change(screen.getByRole('combobox', { name: '店舗' }), { target: { value: 'S11' } });
    expect(await screen.findByRole('heading', { level: 1, name: /梅田店/ })).toHaveTextContent('（見るだけ）');
  });

  it('staff see their own store as the title', async () => {
    email = 'staff@x';
    render(<ShiftBoard />);
    expect(await screen.findByRole('heading', { level: 1, name: '京都四条店' })).toBeVisible();
  });
  it('opens on the first month being built', async () => {
    render(<ShiftBoard />);
    await screen.findByRole('heading', { name: /京都四条店 .* のシフト/ });
    expect(screen.getByRole('tab', { name: /^11月 作成中/ })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: /^10月 確定/ })).toBeVisible();
    expect(screen.getByRole('tab', { name: /^12月 希望受付中/ })).toBeVisible();
  });

  it('draft for the month fills days across the month', async () => {
    render(<ShiftBoard />);
    await screen.findByRole('heading', { name: /京都四条店 .* のシフト/ });
    fireEvent.click(screen.getByRole('button', { name: '希望から下書きを作る' }));
    const draft = screen.getByRole('region', { name: '変更案（下書き）' });
    expect(within(draft).getAllByText(/11\/2\(月\)/).length).toBeGreaterThan(0);
  });

  it('building month shows 保存する instead of 確定する', async () => {
    render(<ShiftBoard />);
    await screen.findByRole('heading', { name: /京都四条店 .* のシフト/ });
    fireEvent.click(screen.getByRole('button', { name: '希望から下書きを作る' }));
    const draft = screen.getByRole('region', { name: '変更案（下書き）' });
    expect(within(draft).getByRole('button', { name: /保存する/ })).toBeVisible();
    expect(within(draft).queryByRole('button', { name: /確定する/ })).toBeNull();
  });

  it('saving a building month says it is saved, not confirmed', async () => {
    render(<ShiftBoard />);
    await screen.findByRole('heading', { name: /京都四条店 .* のシフト/ });
    fireEvent.click(screen.getByRole('button', { name: '希望から下書きを作る' }));
    const draft = screen.getByRole('region', { name: '変更案（下書き）' });
    await act(async () => fireEvent.click(within(draft).getByRole('button', { name: /保存する/ })));
    expect(submitProposal).toHaveBeenCalledTimes(1);
    expect(screen.getAllByText(/保存しました。確定するまでスタッフには見えません/).length).toBeGreaterThan(0);
  });

  it('switching month closes the confirm dialog so it cannot confirm another month', async () => {
    render(<ShiftBoard />);
    await screen.findByRole('heading', { name: /京都四条店 .* のシフト/ });
    await screen.findByRole('tab', { name: /^11月/, selected: true });
    fireEvent.click(screen.getByRole('button', { name: 'この月を確定する' }));
    expect(screen.getByRole('dialog', { name: /11月を確定する/ })).toBeVisible();
    fireEvent.click(screen.getByRole('tab', { name: /^12月/ }));
    expect(screen.queryByRole('dialog', { name: /を確定する/ })).toBeNull();
    expect(confirmPeriod).not.toHaveBeenCalled();
  });

  it('a draft made while the confirm dialog is open blocks confirming', async () => {
    render(<ShiftBoard />);
    await screen.findByRole('heading', { name: /京都四条店 .* のシフト/ });
    await screen.findByRole('tab', { name: /^11月/, selected: true });
    fireEvent.click(screen.getByRole('button', { name: 'この月を確定する' }));
    fireEvent.click(screen.getByRole('button', { name: '希望から下書きを作る' }));
    expect(screen.queryByRole('dialog', { name: /11月を確定する/ })).toBeNull();
    expect(confirmPeriod).not.toHaveBeenCalled();
  });

  it('confirm month is disabled while a draft remains in that month', async () => {
    render(<ShiftBoard />);
    await screen.findByRole('heading', { name: /京都四条店 .* のシフト/ });
    fireEvent.click(screen.getByRole('button', { name: '希望から下書きを作る' }));
    expect(screen.getByRole('button', { name: 'この月を確定する' })).toBeDisabled();
    expect(screen.getByText(/下書きを保存するか捨ててから/)).toBeVisible();
    fireEvent.click(screen.getByRole('tab', { name: /^10月/ }));
    fireEvent.click(screen.getByRole('tab', { name: /^11月/ }));
    const draft = screen.getByRole('region', { name: '変更案（下書き）' });
    expect(within(draft).getAllByRole('listitem').length).toBeGreaterThan(0);
  });

  it('confirm month is disabled while a proposal for that month is pending', async () => {
    const st = storeFromImport(fixture as unknown as ImportFile, { users });
    const who = st.staff.find((p) => p.homeStoreId === 'S11')!;
    current = {
      ...st,
      proposals: [{
        id: 'p1', title: '11/2 梅田から応援', authorEmail: 'kyoto@x', authorName: '京都の店長', storeId: 'S10', status: 'pending', createdAt: new Date(),
        edits: [{ op: 'add', staffId: who.id, storeId: 'S10', date: '2026-11-02', to: { startMin: 540, endMin: 900 } }],
      }],
    };
    render(<ShiftBoard />);
    await screen.findByRole('heading', { name: /京都四条店 .* のシフト/ });
    expect(screen.getByRole('button', { name: 'この月を確定する' })).toBeDisabled();
    expect(screen.getByText(/判断待ちの変更案があります/)).toHaveTextContent('11/2 梅田から応援');
  });

  it('confirm month writes a confirmation', async () => {
    render(<ShiftBoard />);
    await screen.findByRole('heading', { name: /京都四条店 .* のシフト/ });
    fireEvent.click(screen.getByRole('button', { name: 'この月を確定する' }));
    const dlg = screen.getByRole('dialog', { name: /11月を確定/ });
    await act(async () => fireEvent.click(within(dlg).getByRole('button', { name: '確定する' })));
    expect(confirmPeriod).toHaveBeenCalledWith(expect.objectContaining({ storeId: 'S10', month: '2026-11' }));
  });

  it('late-change warning only in confirmed months', async () => {
    const st = storeFromImport(fixture as unknown as ImportFile, { users });
    current = { ...st, confirmed: new Set() }; // 10 月がまだ確定していない
    render(<ShiftBoard />);
    await screen.findByRole('heading', { name: /京都四条店 .* のシフト/ });
    pickDay('10/19(月)');
    fireEvent.click(screen.getByText(/この日おやすみの所属スタッフ/));
    fireEvent.click(screen.getAllByRole('button', { name: /^＋ / })[0]);
    const draft = screen.getByRole('region', { name: '変更案（下書き）' });
    expect(within(draft).queryByText(/申請の締切.*を過ぎた日です/)).toBeNull();
  });
});
