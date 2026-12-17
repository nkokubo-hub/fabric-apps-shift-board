import { useState } from 'react';
import { Save, X } from './icons';

import { saveRule } from './db';
import { fmtMin } from './model';
import { TAG_PRESETS, WEEKDAYS, type Rule, type Window } from './rules';

const TIMES: number[] = [];
for (let m = 6 * 60; m <= 23 * 60; m += 30) TIMES.push(m);

/** よくある条件をワンタップで入れるひな形。 */
const PRESETS: { label: string; apply: (r: Rule) => Rule }[] = [
  {
    label: '平日のみ',
    apply: (r) => ({ ...r, windows: r.windows.map((w, i) => (i === 0 || i === 6 ? null : w ?? [9 * 60, 18 * 60])), tags: addTag(r.tags, '平日のみ') }),
  },
  {
    label: '子育て中（9〜15時・平日）',
    apply: (r) => ({
      ...r,
      windows: r.windows.map((_, i) => (i === 0 || i === 6 ? null : [9 * 60, 15 * 60])),
      tags: addTag(r.tags, '子育て中'),
    }),
  },
  {
    label: '学生（平日は16時から）',
    apply: (r) => ({
      ...r,
      windows: r.windows.map((w, i) => (i === 0 || i === 6 ? w ?? [9 * 60, 21 * 60] : [16 * 60, Math.max(w?.[1] ?? 21 * 60, 17 * 60)])),
      tags: addTag(r.tags, '学生'),
    }),
  },
  {
    label: '土日のみ',
    apply: (r) => ({ ...r, windows: r.windows.map((w, i) => (i === 0 || i === 6 ? w ?? [9 * 60, 18 * 60] : null)), tags: addTag(r.tags, '土日のみ') }),
  },
];

function addTag(tags: string[], t: string) {
  return tags.includes(t) ? tags : [...tags, t];
}

/**
 * 勤務条件の編集（店長が自店のスタッフに、またはスタッフ本人が自分に）。
 * 曜日ごとの「入れる／入れない」と時間帯、週の上限、タグ、メモ。
 */
export function RuleEditor({
  employeeCode,
  name,
  initial,
  actorEmail,
  onSaved,
  onClose,
  compact,
}: {
  employeeCode: string;
  name: string;
  initial?: Rule;
  actorEmail: string;
  onSaved: () => Promise<void> | void;
  onClose?: () => void;
  compact?: boolean;
}) {
  const [rule, setRule] = useState<Rule>(
    initial ?? { windows: Array.from({ length: 7 }, (): Window => [9 * 60, 21 * 60]), tags: [], source: '設定' },
  );
  const [custom, setCustom] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const setWindow = (i: number, w: Window) => setRule((r) => ({ ...r, windows: r.windows.map((x, j) => (j === i ? w : x)) }));
  const toggleTag = (t: string) =>
    setRule((r) => ({ ...r, tags: r.tags.includes(t) ? r.tags.filter((x) => x !== t) : [...r.tags, t] }));

  const save = async () => {
    setBusy(true);
    setMsg(null);
    try {
      await saveRule(employeeCode, { ...rule, source: '設定' }, actorEmail);
      setMsg({ ok: true, text: '勤務条件を保存しました。' });
      await onSaved();
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={`rounded-2xl border border-border bg-cream p-3 text-xs ${compact ? '' : 'shadow-sm'}`} role="group" aria-label={`${name}さんの勤務条件`}>
      <div className="mb-2 flex items-center gap-2">
        <span className="font-bold">{name}さんの勤務条件</span>
        {initial?.source === '推定' && (
          <span className="rounded-full bg-muted px-2 text-[11px] text-muted-foreground">過去 8 週の勤務からの目安</span>
        )}
        {onClose && (
          <button type="button" aria-label="閉じる" onClick={onClose} className="ml-auto rounded-full p-1 hover:bg-muted">
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      <div className="mb-2 flex flex-wrap gap-1">
        {PRESETS.map((p) => (
          <button
            key={p.label}
            type="button"
            onClick={() => setRule((r) => p.apply(r))}
            className="rounded-full bg-card px-2.5 py-0.5 ring-1 ring-border hover:bg-muted"
          >
            {p.label}
          </button>
        ))}
      </div>

      <table className="w-full">
        <tbody>
          {WEEKDAYS.map((wd, i) => {
            const w = rule.windows[i];
            return (
              <tr key={wd}>
                <th scope="row" className={`w-6 text-left ${i === 0 || i === 6 ? 'text-support' : ''}`}>{wd}</th>
                <td className="py-0.5">
                  <label className="inline-flex items-center gap-1">
                    <input
                      type="checkbox"
                      checked={w !== null}
                      aria-label={`${wd}曜に入れる`}
                      onChange={(e) => setWindow(i, e.target.checked ? [9 * 60, 18 * 60] : null)}
                    />
                    {w ? '入れる' : <span className="text-muted-foreground">入れない</span>}
                  </label>
                </td>
                <td className="py-0.5">
                  {w && (
                    <span className="inline-flex items-center gap-1">
                      <select
                        aria-label={`${wd}曜の開始`}
                        value={snap(w[0])}
                        onChange={(e) => setWindow(i, [Number(e.target.value), Math.max(w[1], Number(e.target.value) + 30)])}
                        className="rounded-full border border-input bg-card px-1.5"
                      >
                        {TIMES.slice(0, -1).map((m) => <option key={m} value={m}>{fmtMin(m)}</option>)}
                      </select>
                      〜
                      <select
                        aria-label={`${wd}曜の終了`}
                        value={snap(w[1])}
                        onChange={(e) => setWindow(i, [Math.min(w[0], Number(e.target.value) - 30), Number(e.target.value)])}
                        className="rounded-full border border-input bg-card px-1.5"
                      >
                        {TIMES.slice(1).map((m) => <option key={m} value={m}>{fmtMin(m)}</option>)}
                      </select>
                    </span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      <label className="mt-2 flex items-center gap-1">
        週の上限
        <input
          type="number"
          min={0}
          max={60}
          step={0.5}
          aria-label="週の上限（時間）"
          value={rule.maxWeeklyMinutes === undefined ? '' : rule.maxWeeklyMinutes / 60}
          onChange={(e) =>
            setRule((r) => ({ ...r, maxWeeklyMinutes: e.target.value === '' ? undefined : Math.round(Number(e.target.value) * 60) }))
          }
          className="w-16 rounded-full border border-input bg-card px-2"
        />
        時間（空欄は上限なし）
      </label>

      <div className="mt-2 flex flex-wrap items-center gap-1">
        <span>タグ</span>
        {[...new Set([...TAG_PRESETS, ...rule.tags])].map((t) => (
          <button
            key={t}
            type="button"
            aria-pressed={rule.tags.includes(t)}
            onClick={() => toggleTag(t)}
            className={`rounded-full px-2 py-0.5 ${rule.tags.includes(t) ? 'bg-primary text-primary-foreground' : 'bg-card ring-1 ring-border'}`}
          >
            {t}
          </button>
        ))}
        <input
          value={custom}
          onChange={(e) => setCustom(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && custom.trim()) {
              setRule((r) => ({ ...r, tags: addTag(r.tags, custom.trim().slice(0, 20)) }));
              setCustom('');
            }
          }}
          placeholder="＋タグ（Enter）"
          aria-label="タグを追加"
          className="w-28 rounded-full border border-input bg-card px-2"
        />
      </div>

      <input
        value={rule.note ?? ''}
        onChange={(e) => setRule((r) => ({ ...r, note: e.target.value }))}
        placeholder="メモ（例：テスト期間の 2 週間は休み）"
        aria-label="メモ"
        maxLength={200}
        className="mt-2 w-full rounded-xl border border-input bg-card px-3 py-1"
      />

      <button
        type="button"
        disabled={busy}
        onClick={save}
        className="mt-2 inline-flex items-center gap-1 rounded-full bg-primary px-4 py-1 font-semibold text-primary-foreground disabled:opacity-50"
      >
        <Save className="h-3.5 w-3.5" aria-hidden />
        保存する
      </button>
      {msg && (
        <p role={msg.ok ? 'status' : 'alert'} className={`mt-1 ${msg.ok ? 'text-ok-strong' : 'text-short-strong'}`}>
          {msg.text}
        </p>
      )}
    </div>
  );
}

const snap = (m: number) => Math.min(23 * 60, Math.max(6 * 60, Math.round(m / 30) * 30));
