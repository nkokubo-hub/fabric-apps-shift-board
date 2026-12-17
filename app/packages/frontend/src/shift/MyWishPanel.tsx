import { useMemo, useState } from 'react';
import type { StaffRecord } from '@rayfin-app/shared';
import { CalendarHeart, Send } from './icons';

import { saveWish, type Store } from './db';
import { dayLabel, fmtMin } from './model';
import { monthDates, periodStatus, statusOf, weekStart, wishDeadlineOf } from './periods';
import { todayIso, WEEKDAYS, weekdayOf } from './rules';
import { MARK_LABEL, MARK_TEXT, nextMark, wishLookup, type Mark, type WishMarks } from './wishes';

const MARK_CLS: Record<Mark, string> = {
  o: 'bg-primary/15 text-foreground ring-1 ring-primary',
  t: 'bg-cream text-bean ring-1 ring-border',
  x: 'bg-short-soft text-short-strong ring-1 ring-short',
};

/**
 * スタッフ本人の「わたしの希望」（スマホ向け）。いま希望を受け付けている月（いつも 1 か月）について、
 * 日 × 型（早番・中番・遅番）を、タップで ◯ → △ → × と切り替えて提出する。
 * 「曜日ごとに決める」で 1 週間の形を作り、月全部に入れてから、日ごとに直せる。
 * 店長はこの希望から下書きを作る。× の型に入れるときは理由が要り、その理由はここの下の「わたしのシフト」に出る。
 */
export function MyWishPanel({
  store,
  me,
  actorEmail,
  onDone,
}: {
  store: Store;
  me: StaffRecord;
  actorEmail: string | null;
  onDone: () => Promise<void>;
}) {
  const patterns = store.patterns.get(me.homeStoreId) ?? [];
  const look = useMemo(() => wishLookup(store), [store]);
  // 希望を受け付けている月（所属店で）。無ければ出さない
  const month = store.months.find((m) => statusOf(store, me.homeStoreId, m) === '希望受付中');
  const dates = useMemo(() => (month ? monthDates(month) : []), [month]);
  const current = month ? look.wishOf(me.id, month) : { marks: {}, source: '推定' as const, note: undefined, submittedAt: undefined };
  const [marks, setMarks] = useState<WishMarks | null>(null);
  // 曜日（日〜土）× 型 の形。初めは全部 ◯
  const [tpl, setTpl] = useState<Record<string, Mark[]>>({});
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  if (!patterns.length || !month) return null;
  const deadline = wishDeadlineOf(month, store.wishLeadMonths);
  const monthName = `${Number(month.slice(5))}月`;
  const shown = marks ?? current.marks;
  const dirty = marks !== null || note !== null;
  const tplOf = (name: string) => tpl[name] ?? Array<Mark>(7).fill('o');
  const applyTemplate = () => {
    setMarks(Object.fromEntries(patterns.map((p) => [p.name, dates.map((d) => tplOf(p.name)[weekdayOf(d)])])));
    setMessage(null);
  };
  // 週（月〜日）ごとにまとめる
  const weeks: { start: string; days: { d: string; i: number }[] }[] = [];
  dates.forEach((d, i) => {
    const ws = weekStart(d);
    if (weeks.at(-1)?.start !== ws) weeks.push({ start: ws, days: [] });
    weeks.at(-1)!.days.push({ d, i });
  });

  const toggle = (name: string, i: number) => {
    const base = marks ?? current.marks;
    setMarks({ ...base, [name]: base[name].map((m, j) => (j === i ? nextMark(m) : m)) });
    setMessage(null);
  };
  const allDay = (i: number, m: Mark) => {
    const base = marks ?? current.marks;
    setMarks(Object.fromEntries(Object.entries(base).map(([k, v]) => [k, v.map((x, j) => (j === i ? m : x))])));
  };

  const submit = async () => {
    if (!actorEmail) return;
    // 画面を開いたあとに締切を過ぎていないか、送る時点の日付で確かめ直す
    const now = store.asOfFixed ? store.asOf : todayIso();
    const stillOpen = periodStatus({ month, asOf: now, confirmed: false, leadMonths: store.wishLeadMonths }) === '希望受付中';
    if (!stillOpen) {
      setMessage({ ok: false, text: '締切を過ぎています。店長に相談してください。' });
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      await saveWish({ employeeCode: me.employeeCode, month, marks: shown, note: note ?? current.note, actorEmail });
      setMarks(null);
      setNote(null);
      setMessage({ ok: true, text: '希望を提出しました。締切までは何度でも出し直せます。' });
      await onDone();
    } catch (e) {
      setMessage({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-labelledby="wish-h" className="rounded-3xl border border-border bg-card p-4 text-sm shadow-sm">
      <h2 id="wish-h" className="mb-1 flex items-center gap-1.5 font-bold">
        <CalendarHeart className="h-5 w-5" aria-hidden />
        わたしの希望（{monthName}）
      </h2>
      <p className="mb-2 text-xs text-muted-foreground">
        タップで <b>◯ 入れる</b> → <b>△ できれば避けたい</b> → <b>× 入れない</b>。店長はこの希望から下書きを作ります。
        <span className="ml-1 font-semibold">締切 {dayLabel(deadline)}</span>
      </p>
      <p className="mb-2 text-xs">
        {current.source === '提出'
          ? `提出済み（${current.submittedAt?.toLocaleString('ja-JP') ?? ''}）`
          : 'まだ提出していません。いまの表示は勤務条件からの推定です。'}
      </p>

      <details className="mb-2 rounded-2xl bg-cream p-2 ring-1 ring-border" open={current.source !== '提出'}>
        <summary className="cursor-pointer text-xs font-semibold">曜日ごとに決める（毎週同じなら、ここで作ってまとめて入れる）</summary>
        <table className="mt-1 w-full table-fixed border-separate border-spacing-1 text-center text-xs">
          <thead>
          <tr>
            <th className="w-20 text-left font-normal text-muted-foreground">曜日</th>
            {patterns.map((p) => (
              <th key={p.name} className="font-semibold">
                {p.name}
                <span className="block text-[10px] font-normal text-muted-foreground">
                  {fmtMin(p.startMin)}–{fmtMin(p.endMin)}
                </span>
              </th>
            ))}
          </tr>
          </thead>
          <tbody>
            {[1, 2, 3, 4, 5, 6, 0].map((wd) => (
              <tr key={wd}>
                <th className={`text-left font-semibold ${wd === 0 || wd === 6 ? 'text-support' : ''}`}>{WEEKDAYS[wd]}曜</th>
                {patterns.map((p) => {
                  const m = tplOf(p.name)[wd];
                  return (
                    <td key={p.name}>
                      <button
                        type="button"
                        onClick={() => setTpl({ ...tpl, [p.name]: tplOf(p.name).map((x, j) => (j === wd ? nextMark(x) : x)) })}
                        aria-label={`毎週 ${WEEKDAYS[wd]}曜 ${p.name}：${MARK_TEXT[m]}`}
                        className={`h-10 w-full rounded-xl text-base font-bold ${MARK_CLS[m]}`}
                      >
                        {MARK_LABEL[m]}
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
        <button type="button" onClick={applyTemplate} className="mt-1 w-full rounded-full bg-primary px-4 py-1.5 text-xs font-semibold text-primary-foreground shadow-sm hover:brightness-110">
          この形で {monthName} 全部に入れる
        </button>
      </details>

      {weeks.map((w, wi) => (
        <details key={w.start} open={wi === 0} className="mb-1">
          <summary className="cursor-pointer text-xs font-semibold">
            {dayLabel(w.days[0].d)}〜{dayLabel(w.days[w.days.length - 1].d)}
            <span className="ml-1 font-normal text-muted-foreground">
              （× {w.days.reduce((n, { i }) => n + patterns.filter((p) => shown[p.name]?.[i] === 'x').length, 0)}）
            </span>
          </summary>
          <table className="w-full table-fixed border-separate border-spacing-1 text-center text-xs">
            <thead>
          <tr>
            <th className="w-20 text-left font-normal text-muted-foreground">日</th>
            {patterns.map((p) => (
              <th key={p.name} className="font-semibold">
                {p.name}
                <span className="block text-[10px] font-normal text-muted-foreground">
                  {fmtMin(p.startMin)}–{fmtMin(p.endMin)}
                </span>
              </th>
            ))}
          </tr>
            </thead>
            <tbody>
              {w.days.map(({ d, i }) => (
                <tr key={d}>
                  <th className="text-left font-semibold">
                    <button
                      type="button"
                      onClick={() => allDay(i, patterns.every((p) => shown[p.name]?.[i] === 'x') ? 'o' : 'x')}
                      title="この日をまとめて × ／ ◯ にする"
                      className="underline decoration-dotted underline-offset-2"
                    >
                      {dayLabel(d)}
                    </button>
                  </th>
                  {patterns.map((p) => {
                    const m = shown[p.name]?.[i] ?? 'o';
                    return (
                      <td key={p.name}>
                        <button
                          type="button"
                          onClick={() => toggle(p.name, i)}
                          aria-label={`${dayLabel(d)} ${p.name}：${MARK_TEXT[m]}`}
                          className={`h-10 w-full rounded-xl text-base font-bold ${MARK_CLS[m]}`}
                        >
                          {MARK_LABEL[m]}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      ))}

      <label className="mt-2 block text-xs">
        店長へのひとこと（任意）
        <input
          value={note ?? current.note ?? ''}
          onChange={(e) => setNote(e.target.value)}
          maxLength={200}
          placeholder="例：テスト期間なので水曜は早く帰りたいです"
          className="mt-1 w-full rounded-xl border border-input bg-cream px-3 py-1.5"
        />
      </label>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={busy || !actorEmail || (current.source === '提出' && !dirty)}
          onClick={submit}
          className="inline-flex items-center gap-1 rounded-full bg-primary px-4 py-1.5 font-semibold text-primary-foreground shadow-sm hover:brightness-110 disabled:opacity-50"
        >
          <Send className="h-4 w-4" aria-hidden />
          {current.source === '提出' ? '出し直す' : '希望を提出する'}
        </button>
        {dirty && (
          <button type="button" onClick={() => { setMarks(null); setNote(null); }} className="rounded-full border border-border px-4 py-1.5 text-xs hover:bg-muted">
            変更をやめる
          </button>
        )}
      </div>
      {message && (
        <p role={message.ok ? 'status' : 'alert'} className={`mt-2 rounded-xl p-2 text-xs ${message.ok ? 'bg-ok-soft' : 'bg-short-soft text-short-strong'}`}>
          {message.text}
        </p>
      )}
    </section>
  );
}
