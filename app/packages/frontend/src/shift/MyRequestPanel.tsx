import { useState } from 'react';
import { CalendarHeart, CalendarPlus, Clock, Inbox, Lock, Moon, Send, SlidersHorizontal, Sparkle } from './icons';

import { submitProposal, type Store } from './db';
import { clampSpan, dayLabel, diffEdits, fmtMin, type Draft, type ShiftItem } from './model';
import { buildIcs, downloadIcs } from './ics';
import type { Actor } from './permissions';
import { confirmKey, hideUnconfirmed, monthOf } from './periods';
import { RuleEditor } from './RuleEditor';
import { weekdayOf, WEEKDAYS } from './rules';

const REASONS = ['体調がすぐれない', '私用', '学校・家庭の用事', 'もっと入れます', 'その他'] as const;

const STATUS: Record<string, { label: string; cls: string }> = {
  pending: { label: '申請中', cls: 'bg-support-soft' },
  approved: { label: '承認されました', cls: 'bg-ok-soft' },
  rejected: { label: '差し戻されました', cls: 'bg-short-soft' },
  confirmed: { label: '確定', cls: 'bg-ok-soft' },
};

/**
 * スタッフ本人の「わたしのシフト」。
 * 日ごとに「お休みしたい」「時間を変えたい」「この日も入れます」を選んで、理由を付けて店長に申請する。
 * 申請は所属店の店長（かエリアマネージャー）の承認で確定する。
 */
export function MyRequestPanel({
  store,
  actor,
  onDone,
}: {
  store: Store;
  actor: Actor;
  onDone: () => Promise<void>;
}) {
  const me = store.staff.find((s) => s.employeeCode === actor.employeeCode);
  const home = me ? store.storeById.get(me.homeStoreId) : undefined;
  const [draft, setDraft] = useState<Draft>({});
  const [editing, setEditing] = useState<string | null>(null);
  const [reason, setReason] = useState<string>(REASONS[0]);
  const [memo, setMemo] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [ruleOpen, setRuleOpen] = useState(false);

  // 確定した（働く店 × 月の）シフトだけ。作成中の月は画面で隠す
  const mine = me ? Object.values(hideUnconfirmed(store.official, store.confirmed)).filter((s) => s.staffId === me.id) : [];
  // 並べる日：今日から、所属店が確定した月の日と、確定した応援先のシフトがある日
  const shiftDays = new Set(mine.map((s) => s.date));
  const days = me
    ? store.dates.filter((d) => d >= store.asOf && (store.confirmed.has(confirmKey(me.homeStoreId, monthOf(d))) || shiftDays.has(d)))
    : [];
  const official = Object.fromEntries(mine.map((s) => [s.key, s]));
  const edits = diffEdits(official, draft);
  const myRequests = store.proposals.filter((p) => actor.email && p.authorEmail.toLowerCase() === actor.email.toLowerCase());

  if (!me || !home)
    return (
      <section aria-labelledby="mine-h" className="rounded-3xl border border-border bg-card p-4 text-sm shadow-sm">
        <h2 id="mine-h" className="mb-1 font-bold">わたしのシフト</h2>
        <p className="text-xs text-muted-foreground">
          あなたの従業員番号が利用者に登録されていません。管理者に「利用者」で従業員番号を登録してもらってください。
        </p>
      </section>
    );

  const put = (s: ShiftItem) => setDraft((d) => ({ ...d, [s.key]: s }));
  const drop = (key: string) =>
    setDraft((d) => {
      const n = { ...d };
      if (key in official) n[key] = null;
      else delete n[key];
      return n;
    });
  const undo = (key: string) =>
    setDraft((d) => {
      const n = { ...d };
      delete n[key];
      return n;
    });
  const opts: number[] = [];
  for (let m = home.openMin; m <= home.closeMin; m += 30) opts.push(m);

  const submit = async () => {
    setBusy(true);
    setMessage(null);
    try {
      await submitProposal({
        title: `${me.name}さんの変更申請（${reason}）${memo.trim() ? `：${memo.trim()}` : ''}`.slice(0, 200),
        edits,
        actor,
        storeId: home.id,
        direct: false,
        nameOf: (id) => store.staffById.get(id)?.name ?? id,
      });
      setDraft({});
      setMemo('');
      setMessage({ ok: true, text: `${home.name}の店長に申請しました。` });
      await onDone();
    } catch (e) {
      setMessage({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-labelledby="mine-h" className="rounded-3xl border border-border bg-card p-4 text-sm shadow-sm">
      <h2 id="mine-h" className="flex items-center gap-1.5 font-bold">
        <CalendarHeart className="h-5 w-5" aria-hidden />
        わたしのシフト
      </h2>
      <p className="mb-1 text-xs text-muted-foreground">
        {me.name}さん（{home.name}）。変えたい日を選んで、理由をつけて店長に申請できます。
      </p>
      <p className="mb-2 rounded-xl bg-support-soft px-3 py-1.5 text-xs">
        <Lock className="mr-1 inline h-3 w-3 align-[-1px]" aria-hidden />
        申請できるのは {dayLabel(store.cutoff)} 以降の日です（{store.deadlineDays} 日前まで）。それより前の変更は店長に直接相談してください。
      </p>

      <ul className="flex flex-col gap-1.5" aria-label="確定したわたしのシフト">
        {days.length === 0 && <li className="text-xs text-muted-foreground">確定したシフトはまだありません。</li>}
        {days.map((d) => {
          const today = Object.values({ ...official, ...draft }).filter(
            (s): s is ShiftItem => !!s && s.date === d && s.staffId === me.id,
          );
          const original = mine.filter((s) => s.date === d);
          const removed = original.filter((s) => draft[s.key] === null);
          const changed = original.some((s) => s.key in draft) || today.some((s) => !(s.key in official));
          const locked = d < store.cutoff;
          return (
            <li
              key={d}
              className={`rounded-2xl px-3 py-2 ${changed ? 'bg-support-soft ring-1 ring-support' : locked ? 'bg-muted/60 text-muted-foreground' : 'bg-cream ring-1 ring-border'}`}
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className="w-20 font-semibold">{dayLabel(d)}</span>
                <span className="flex-1 text-xs">
                  {today.length
                    ? today.map((s) => `${s.storeId !== home.id ? `${store.storeById.get(s.storeId)?.name} ` : ''}${fmtMin(s.startMin)}–${fmtMin(s.endMin)}`).join('、')
                    : removed.length
                      ? 'お休み（申請予定）'
                      : 'お休み'}
                </span>
              </div>
              {original
                .filter((s) => s.offWishReason && draft[s.key] !== null)
                .map((s) => (
                  <p key={s.key} className="mt-1 rounded-lg bg-short-soft px-2 py-1 text-[11px] text-short-strong">
                    希望外のシフトです（店長より）：{s.offWishReason}
                  </p>
                ))}
              {locked ? (
                <div className="mt-1 inline-flex items-center gap-1 text-[11px]">
                  <Lock className="h-3 w-3" aria-hidden />
                  締切済み
                </div>
              ) : (
              <div className="mt-1 flex flex-wrap gap-1">
                {today.map((s) => (
                  <span key={s.key} className="contents">
                    <button
                      type="button"
                      onClick={() => setEditing(editing === s.key ? null : s.key)}
                      className="inline-flex items-center gap-1 rounded-full border border-border bg-card px-2.5 py-0.5 text-xs hover:bg-muted"
                    >
                      <Clock className="h-3.5 w-3.5" />
                      時間を変えたい
                    </button>
                    <button
                      type="button"
                      onClick={() => drop(s.key)}
                      className="inline-flex items-center gap-1 rounded-full border border-border bg-card px-2.5 py-0.5 text-xs hover:bg-muted"
                    >
                      <Moon className="h-3.5 w-3.5" />
                      お休みしたい
                    </button>
                  </span>
                ))}
                {today.length === 0 && removed.length === 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      const w = store.rules.get(me.id)?.windows[weekdayOf(d)];
                      const lo = Math.max(home.openMin, w?.[0] ?? 600);
                      const s: ShiftItem = {
                        key: `new:${me.id}:${d}`, staffId: me.id, storeId: home.id, date: d,
                        ...clampSpan(lo, Math.min(lo + 300, w?.[1] ?? 900), home.openMin, home.closeMin),
                      };
                      put(s);
                      setEditing(s.key);
                    }}
                    className="inline-flex items-center gap-1 rounded-full border border-border bg-card px-2.5 py-0.5 text-xs hover:bg-muted"
                  >
                    <Sparkle className="h-3.5 w-3.5" />
                    この日も入れます
                  </button>
                )}
                {changed && (
                  <button
                    type="button"
                    onClick={() => {
                      for (const s of [...original, ...today]) undo(s.key);
                      setEditing(null);
                    }}
                    className="rounded-full px-2.5 py-0.5 text-xs text-muted-foreground underline"
                  >
                    元に戻す
                  </button>
                )}
              </div>
              )}
              {today.map(
                (s) =>
                  editing === s.key && (
                    <div key={s.key} className="mt-1 flex items-center gap-2 text-xs">
                      <select
                        aria-label={`${dayLabel(d)} の開始`}
                        value={s.startMin}
                        onChange={(e) => put({ ...s, ...clampSpan(Number(e.target.value), s.endMin, home.openMin, home.closeMin) })}
                        className="rounded-full border border-input bg-card px-2 py-0.5"
                      >
                        {opts.slice(0, -1).map((m) => <option key={m} value={m}>{fmtMin(m)}</option>)}
                      </select>
                      〜
                      <select
                        aria-label={`${dayLabel(d)} の終了`}
                        value={s.endMin}
                        onChange={(e) => put({ ...s, ...clampSpan(s.startMin, Number(e.target.value), home.openMin, home.closeMin) })}
                        className="rounded-full border border-input bg-card px-2 py-0.5"
                      >
                        {opts.slice(1).map((m) => <option key={m} value={m}>{fmtMin(m)}</option>)}
                      </select>
                    </div>
                  ),
              )}
            </li>
          );
        })}
      </ul>

      {edits.length > 0 && (
        <div className="mt-3 rounded-2xl bg-muted p-3">
          <p className="mb-1 text-xs font-semibold">理由</p>
          <div className="flex flex-wrap gap-1" role="radiogroup" aria-label="理由">
            {REASONS.map((r) => (
              <button
                key={r}
                type="button"
                role="radio"
                aria-checked={reason === r}
                onClick={() => setReason(r)}
                className={`rounded-full px-3 py-0.5 text-xs ${reason === r ? 'bg-primary text-primary-foreground' : 'bg-card ring-1 ring-border'}`}
              >
                {r}
              </button>
            ))}
          </div>
          <input
            value={memo}
            onChange={(e) => setMemo(e.target.value)}
            placeholder="ひとこと（任意）"
            aria-label="ひとこと"
            maxLength={100}
            className="mt-2 w-full rounded-xl border border-input bg-card px-3 py-1 text-xs"
          />
          <button
            type="button"
            disabled={busy}
            onClick={submit}
            className="mt-2 inline-flex items-center gap-1 rounded-full bg-primary px-4 py-1.5 text-sm font-semibold text-primary-foreground shadow-sm disabled:opacity-50"
          >
            <Send className="h-4 w-4" aria-hidden />
            店長に申請する（{edits.length} 件）
          </button>
        </div>
      )}
      {message && (
        <p role={message.ok ? 'status' : 'alert'} className={`mt-2 rounded-xl p-2 text-xs ${message.ok ? 'bg-ok-soft' : 'bg-short-soft text-short-strong'}`}>
          {message.text}
        </p>
      )}

      <div className="mt-3 rounded-2xl bg-over-soft p-3">
        <button
          type="button"
          disabled={mine.length === 0}
          onClick={() =>
            downloadIcs(
              buildIcs({ shifts: mine, storeName: (id) => store.storeById.get(id)?.name ?? '', staffName: me.name }),
              `shift-${days[0] ?? store.asOf}-${me.employeeCode}.ics`,
            )
          }
          className="inline-flex items-center gap-1 rounded-full bg-primary px-4 py-1.5 text-sm font-semibold text-primary-foreground shadow-sm disabled:opacity-50"
        >
          <CalendarPlus className="h-4 w-4" aria-hidden />
          確定シフトをカレンダーに追加（.ics）
        </button>
        <p className="mt-1 text-[11px] text-muted-foreground">
          ダウンロードしたファイルを Google カレンダー（設定 → インポート）や iPhone のカレンダーで開くと、確定したシフト（{mine.length} 件）が入ります。
          申請中の変更は入りません。承認で時間が変わったら、もう一度取り込んでください。
        </p>
      </div>

      <div className="mt-3">
        <button
          type="button"
          onClick={() => setRuleOpen(!ruleOpen)}
          aria-expanded={ruleOpen}
          className="inline-flex items-center gap-1 rounded-full bg-card px-3 py-1 text-xs ring-1 ring-border hover:bg-muted"
        >
          <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden />
          わたしの勤務条件
          {(store.rules.get(me.id)?.tags ?? []).map((t) => (
            <span key={t} className="rounded-full bg-over-soft px-1.5 text-[10px] text-over-strong">{t}</span>
          ))}
        </button>
        {!ruleOpen && store.rules.get(me.id) && (
          <p className="mt-1 text-[11px] text-muted-foreground">
            {summarizeRule(store.rules.get(me.id)!.windows)}
          </p>
        )}
        {ruleOpen && actor.email && (
          <div className="mt-2">
            <RuleEditor
              employeeCode={me.employeeCode}
              name={me.name}
              initial={store.rules.get(me.id)}
              actorEmail={actor.email}
              onSaved={onDone}
              onClose={() => setRuleOpen(false)}
              compact
            />
          </div>
        )}
      </div>

      {myRequests.length > 0 && (
        <div className="mt-3">
          <p className="mb-1 flex items-center gap-1 text-xs font-semibold">
            <Inbox className="h-4 w-4" />
            わたしの申請
          </p>
          <ul className="flex flex-col gap-1 text-xs">
            {myRequests.slice(0, 5).map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-1">
                <span className={`rounded-full px-2 ${STATUS[p.status].cls}`}>{STATUS[p.status].label}</span>
                <span className="text-muted-foreground">{p.title}</span>
                {p.comment && <span className="ml-1">店長より：「{p.comment}」</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function summarizeRule(windows: ([number, number] | null)[]): string {
  const ok = windows.map((w, i) => (w ? WEEKDAYS[i] : null)).filter(Boolean);
  const ng = windows.map((w, i) => (w ? null : WEEKDAYS[i])).filter(Boolean);
  return `入れる曜日：${ok.join('・') || 'なし'}${ng.length ? ` ／ 入れない：${ng.join('・')}` : ''}`;
}
