import { useEffect, useState } from 'react';
import type { AppUserRecord, Role, StaffRecord, StoreRecord } from '@rayfin-app/shared';

import { deleteUser, importAll, loadStore, loadUsers, saveSetting, saveUser } from './db';
import { importCounts, parseImportFile, type ImportFile } from './import-file';
import { ROLES } from './permissions';

/** 取込：ノートブックの shift_import.json で店舗・従業員・必要人数・シフトを入れ替える。 */
export function ImportScreen() {
  const [file, setFile] = useState<ImportFile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const onPick = async (f: File | undefined) => {
    setError(null);
    setFile(null);
    setDone(false);
    if (!f) return;
    try {
      setFile(parseImportFile(await f.text()));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const run = async () => {
    if (!file) return;
    if (!window.confirm('店舗・従業員・必要人数・シフトを全件入れ替えます。変更案と履歴も消えます。よろしいですか？')) return;
    setError(null);
    try {
      await importAll(file, setProgress);
      setProgress(null);
      setDone(true);
    } catch (e) {
      setProgress(null);
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div className="flex max-w-2xl flex-col gap-3 p-4 text-sm">
      <h1 className="text-xl font-semibold">取込</h1>
      <p className="text-muted-foreground">
        レイクハウスのノートブック <code>nb02_build_shift_inputs</code> が書き出した
        <code> Files/exports/shift_import.json</code> を選んでください。
      </p>
      <input type="file" accept=".json,application/json" aria-label="取込ファイル" onChange={(e) => onPick(e.target.files?.[0])} />
      {file && (
        <div className="rounded border border-border bg-card p-3">
          <p>
            今日（デモ）：{file.asOfDate}・確定済みの月：{file.confirmedMonths.join('・') || 'なし'}（作成 {file.generatedAt}）
          </p>
          <ul className="mt-1 flex gap-4">
            {Object.entries(importCounts(file)).map(([k, v]) => (
              <li key={k}>
                {k} <span className="font-semibold tabular-nums">{v.toLocaleString()}</span> 件
              </li>
            ))}
          </ul>
          <button
            type="button"
            onClick={run}
            disabled={!!progress}
            className="mt-3 rounded bg-primary px-3 py-1.5 text-primary-foreground disabled:opacity-50"
          >
            全件入れ替える
          </button>
        </div>
      )}
      {progress && <p role="status">{progress}</p>}
      {done && <p role="status" className="text-ok-strong">取り込みました。ボードを開き直してください。</p>}
      {error && (
        <p role="alert" className="rounded-xl bg-short-soft p-2 text-short-strong">
          {error}
        </p>
      )}
    </div>
  );
}

/** 利用者：メールと役割、店長の担当店舗。 */
export function UsersScreen() {
  const [users, setUsers] = useState<AppUserRecord[] | null>(null);
  const [stores, setStores] = useState<StoreRecord[]>([]);
  const [staff, setStaff] = useState<StaffRecord[]>([]);
  const [form, setForm] = useState<{ email: string; name: string; role: Role; storeId: string; employeeCode: string }>({
    email: '', name: '', role: '店長', storeId: '', employeeCode: '',
  });
  const [error, setError] = useState<string | null>(null);

  const reload = async () => {
    try {
      const [u, s] = await Promise.all([loadUsers(), loadStore()]);
      setUsers(u.sort((a, b) => a.email.localeCompare(b.email)));
      setStores(s.stores);
      setStaff(s.staff);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  useEffect(() => {
    const t = setTimeout(() => void reload(), 0);
    return () => clearTimeout(t);
  }, []);

  const storeName = (id?: string) => stores.find((s) => s.id === id)?.name ?? '';

  const add = async () => {
    setError(null);
    if (!form.email.includes('@') || !form.name.trim()) return setError('メールと名前を入れてください。');
    if (form.role === '店長' && !form.storeId) return setError('店長には担当店舗を選んでください。');
    if (form.role === 'スタッフ' && !staff.some((s) => s.employeeCode === form.employeeCode))
      return setError('スタッフには従業員番号（例：E10123）を選んでください。');
    try {
      await saveUser({
        ...form,
        storeId: form.role === '店長' ? form.storeId : undefined,
        employeeCode: form.role === 'スタッフ' ? form.employeeCode : undefined,
      });
      setForm({ email: '', name: '', role: '店長', storeId: '', employeeCode: '' });
      await reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div className="flex max-w-3xl flex-col gap-3 p-4 text-sm">
      <h1 className="text-xl font-semibold">利用者</h1>
      <p className="text-muted-foreground">
        サインインしたメールで役割が決まります。登録されていない人は何もできません。
        スタッフ（アルバイト）は、先に Microsoft Entra 管理センターで本人のメールアドレスを<strong>ゲストとして招待</strong>してから、
        同じメールをここに登録してください。本人は招待メールのリンクから入り、メールに届く確認コードでサインインします
        （Microsoft のアカウントやパスワードは要りません）。最初の 1 人を登録するまでは、最初にサインインした人が管理者になります。
      </p>
      <table className="w-full text-left">
        <thead className="text-xs text-muted-foreground">
          <tr><th>メール</th><th>名前</th><th>役割</th><th>担当店舗／従業員</th><th /></tr>
        </thead>
        <tbody>
          {(users ?? []).map((u) => (
            <tr key={u.id} className="border-t border-border">
              <td>{u.email}</td>
              <td>{u.name}</td>
              <td>{u.role}</td>
              <td>
                {u.role === 'スタッフ'
                  ? (() => {
                      const p = staff.find((s) => s.employeeCode === u.employeeCode);
                      return p ? `${p.employeeCode} ${p.name}（${storeName(p.homeStoreId)}）` : u.employeeCode ?? '未設定';
                    })()
                  : storeName(u.storeId)}
              </td>
              <td>
                <button type="button" className="text-xs text-destructive" onClick={() => deleteUser(u.id).then(reload)}>
                  削除
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="flex flex-wrap items-end gap-2 rounded border border-border bg-card p-3">
        <label className="flex flex-col text-xs">メール
          <input value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className="rounded border border-input bg-background px-2 py-1" />
        </label>
        <label className="flex flex-col text-xs">名前
          <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="rounded border border-input bg-background px-2 py-1" />
        </label>
        <label className="flex flex-col text-xs">役割
          <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as Role })} className="rounded border border-input bg-background px-2 py-1">
            {ROLES.map((r) => <option key={r}>{r}</option>)}
          </select>
        </label>
        {form.role === '店長' && (
          <label className="flex flex-col text-xs">担当店舗
            <select value={form.storeId} onChange={(e) => setForm({ ...form, storeId: e.target.value })} className="rounded border border-input bg-background px-2 py-1">
              <option value="">選ぶ</option>
              {stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </label>
        )}
        {form.role === 'スタッフ' && (
          <label className="flex flex-col text-xs">従業員番号
            <input
              list="staff-codes"
              value={form.employeeCode}
              onChange={(e) => {
                const code = e.target.value;
                const p = staff.find((s) => s.employeeCode === code);
                setForm({ ...form, employeeCode: code, name: form.name || p?.name || '' });
              }}
              placeholder="E10123"
              className="rounded border border-input bg-background px-2 py-1"
            />
            <datalist id="staff-codes">
              {staff.map((s) => <option key={s.id} value={s.employeeCode}>{`${s.name}（${storeName(s.homeStoreId)}）`}</option>)}
            </datalist>
          </label>
        )}
        <button type="button" onClick={add} className="rounded-full bg-primary px-4 py-1.5 text-primary-foreground">追加</button>
      </div>
      {error && <p role="alert" className="text-short-strong">{error}</p>}
    </div>
  );
}

/** 設定：希望の締切・確定の目安・スタッフの変更申請の締切と、デモ用の「今日」。 */
export function SettingsScreen() {
  const [days, setDays] = useState('7');
  const [lead, setLead] = useState('1');
  const [confirmDays, setConfirmDays] = useState('14');
  const [asOf, setAsOf] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    const t = setTimeout(() => {
      loadStore().then(
        (s) => {
          setDays(String(s.deadlineDays));
          setLead(String(s.wishLeadMonths));
          setConfirmDays(String(s.confirmLeadDays));
          setAsOf(s.settings.asOfDate ?? '');
        },
        (e) => setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) }),
      );
    }, 0);
    return () => clearTimeout(t);
  }, []);

  const save = async () => {
    const n = Number(days);
    if (!Number.isInteger(n) || n < 0 || n > 60) return setMsg({ ok: false, text: '締切は 0〜60 日で入れてください。' });
    const m = Number(lead);
    if (!Number.isInteger(m) || m < 1 || m > 3) return setMsg({ ok: false, text: '希望の締切は 1〜3 か月前で入れてください。' });
    const c = Number(confirmDays);
    if (!Number.isInteger(c) || c < 0 || c > 60) return setMsg({ ok: false, text: '確定の目安は 0〜60 日前で入れてください。' });
    try {
      await saveSetting('wishLeadMonths', String(m));
      await saveSetting('confirmLeadDays', String(c));
      await saveSetting('requestDeadlineDays', String(n));
      await saveSetting('asOfDate', asOf);
      setMsg({ ok: true, text: '保存しました。' });
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) });
    }
  };

  return (
    <div className="flex max-w-xl flex-col gap-3 p-4 text-sm">
      <h1 className="text-xl font-semibold">設定</h1>
      <label className="flex items-center gap-2">
        希望の締切：対象の月の
        <input
          type="number"
          min={1}
          max={3}
          value={lead}
          onChange={(e) => setLead(e.target.value)}
          aria-label="希望の締切（か月前）"
          className="w-16 rounded-full border border-input bg-card px-2 py-0.5"
        />
        か月前の 1 日
      </label>
      <label className="flex items-center gap-2">
        確定の目安：月の初日の
        <input
          type="number"
          min={0}
          max={60}
          value={confirmDays}
          onChange={(e) => setConfirmDays(e.target.value)}
          aria-label="確定の目安（日前）"
          className="w-16 rounded-full border border-input bg-card px-2 py-0.5"
        />
        日前
      </label>
      <p className="text-xs text-muted-foreground">
        例：1 か月前・14 日前なら、12 月の希望は 11/1 まで受け付け、店長は 11/17 までに確定します。目安を過ぎても作成中の月は、ボードに注意が出ます。
      </p>
      <label className="flex items-center gap-2">
        スタッフの変更申請は
        <input
          type="number"
          min={0}
          max={60}
          value={days}
          onChange={(e) => setDays(e.target.value)}
          aria-label="締切（日前）"
          className="w-16 rounded-full border border-input bg-card px-2 py-0.5"
        />
        日前まで
      </label>
      <p className="text-xs text-muted-foreground">
        締切を過ぎた日は「わたしのシフト」で選べなくなります。店長は締切後も組み替えられます（直前の変更として注意が出ます）。
      </p>
      <label className="flex items-center gap-2">
        今日の日付（デモ用）
        <input
          type="date"
          value={asOf}
          onChange={(e) => setAsOf(e.target.value)}
          aria-label="今日の日付（デモ用）"
          className="rounded-full border border-input bg-card px-2 py-0.5"
        />
        <button type="button" onClick={() => setAsOf('')} className="text-xs underline">
          空にする（実際の今日）
        </button>
      </label>
      <p className="text-xs text-muted-foreground">
        ダミーデータは過去の日付なので、取込ファイルの「今日」（asOfDate）をここに入れています。実運用では空にしてください。
      </p>
      <button type="button" onClick={save} className="self-start rounded-full bg-primary px-4 py-1.5 text-primary-foreground">
        保存する
      </button>
      {msg && <p role={msg.ok ? 'status' : 'alert'} className={msg.ok ? 'text-ok-strong' : 'text-short-strong'}>{msg.text}</p>}
    </div>
  );
}
