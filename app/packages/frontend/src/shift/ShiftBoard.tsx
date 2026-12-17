import { useEffect, useMemo, useState } from 'react';
import { Bell, Calendar, ChevronDown, Coins, Handshake, Heart, Lock, Redo2, Shop, Undo2, UserRoundMinus, UserRoundPlus } from './icons';
import type { Role } from '@rayfin-app/shared';

import { AppIcon } from './AppIcon';
import { confirmPeriod } from './db';
import { DayPlanner } from './DayPlanner';
import { MonthCalendar } from './MonthCalendar';
import { MyRequestPanel } from './MyRequestPanel';
import { MyWishPanel } from './MyWishPanel';
import { ProposalPanel } from './ProposalPanel';
import { StoreDayGrid } from './StoreDayGrid';
import { candidateToShift, supportCandidates } from './support';
import { buildDraft, keptShifts, replaceWithDraft, type DraftResult } from './draft';
import { softenEstimated, wishLookup } from './wishes';
import { applyEditsToPlan, dayLabel, fmtMin, hourGaps, laborCost, overlay, storeDayMatrix, summarize, type ShiftItem } from './model';
import { actorLabel, canDecide, canEditStore, ROLES } from './permissions';
import { confirmTargetOf, monthOf, statusOf, weekStart, wishDeadlineOf } from './periods';
import { useShiftBoard, type ShiftBoardState } from './use-shift';

/**
 * シフト調整ボード。
 * - 店長・エリアマネージャー：自店の 1 日を「カップ＋シフトの横棒」で見ながら、その場で組み替える
 * - スタッフ：スマホ向けの「わたしのシフト」だけ
 */
export function ShiftBoard() {
  const b = useShiftBoard();
  const { store, error } = b;

  if (error && !store) return <Message title="読み込めませんでした" body={error} />;
  if (!store) return <Message title="読み込み中…" />;
  if (!store.stores.length)
    return (
      <Message
        title="データがまだありません"
        body="管理者が「取込」タブから、ノートブックが書き出した shift_import.json を取り込んでください。"
      />
    );
  if (b.actor.unregistered)
    return (
      <Message
        title="まだ利用者として登録されていません"
        body={`${b.actor.email} でサインインしています。店長か管理者に、このメールアドレスを「利用者」に登録してもらってください。`}
      />
    );
  if (b.actor.role === 'スタッフ') return <StaffHome b={b} />;
  return <Board b={b} />;
}

/** スタッフ用（スマホ向け）。自分のシフトの確認・申請・カレンダー追加・勤務条件だけ。 */
function StaffHome({ b }: { b: ShiftBoardState }) {
  const store = b.store!;
  const me = store.staff.find((s) => s.employeeCode && s.employeeCode === b.actor.employeeCode);
  const home = me ? store.storeById.get(me.homeStoreId) : undefined;
  useEffect(() => {
    document.title = home ? `${home.name}｜わたしのシフト` : 'わたしのシフト';
  }, [home]);
  return (
    <div className="mx-auto flex max-w-lg flex-col gap-3 p-3 sm:p-4">
      <header className="flex items-center gap-2">
        <AppIcon className="h-10 w-10" />
        <div className="min-w-0">
          <p className="text-[11px] font-semibold tracking-wider text-muted-foreground">Contoso Coffee シフト調整ボード</p>
          <h1 className="text-lg font-bold">{home ? home.name : 'シフト調整ボード'}</h1>
          <p className="truncate text-xs text-muted-foreground">
            {b.actor.name}さん{b.actor.demo ? '（デモ）' : ''}・今日 {dayLabel(store.asOf)}
          </p>
        </div>
        {b.realActor.role === '管理者' && <div className="ml-auto"><DemoSwitcher b={b} /></div>}
      </header>
      {me && <MyWishPanel store={store} me={me} actorEmail={b.actor.email} onDone={b.reload} />}
      <MyRequestPanel store={store} actor={b.actor} onDone={b.reload} />
    </div>
  );
}

function Board({ b }: { b: ShiftBoardState }) {
  const store = b.store!;
  const { storeId, date, actor } = b;
  const [sameRegion, setSameRegion] = useState(true);
  const [hoverCandidate, setHoverCandidate] = useState<ShiftItem | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const wide = actor.role === 'エリアマネージャー' || actor.role === '管理者';
  const [gridOpen, setGridOpen] = useState(wide);
  const [bellOpen, setBellOpen] = useState(false);
  const [draftReport, setDraftReport] = useState<{ storeId: string; month: string; unfilled: DraftResult['unfilled']; count: number } | null>(null);
  /** 確定の確認を開いた店 × 月（`${storeId}|${month}`）。月・店を変えると一致しなくなり、確認は閉じる */
  const [asking, setAsking] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const wish = useMemo(() => wishLookup(store), [store]);

  const storeName = (id: string) => store.storeById.get(id)?.name ?? id;
  const costOf = (id: string) => store.staffById.get(id)?.hourlyCost ?? 0;
  const homeOf = (id: string) => store.staffById.get(id)?.homeStoreId;
  const ruleOf = (id: string) => store.rules.get(id);

  const previewing = b.preview ? store.proposals.find((p) => p.id === b.preview) : undefined;
  const shown = useMemo(
    () => (previewing ? Object.values(applyEditsToPlan(store.official, previewing.edits)) : b.shifts),
    [previewing, store.official, b.shifts],
  );
  // 応援候補にマウスを乗せている間は、その人が入った場合をカップに先に見せる
  const forChart = useMemo(
    () => (hoverCandidate ? Object.values(overlay(Object.fromEntries(shown.map((s) => [s.key, s])), { [hoverCandidate.key]: hoverCandidate })) : shown),
    [shown, hoverCandidate],
  );
  const officialShifts = useMemo(() => Object.values(store.official), [store.official]);
  // 全店の過不足は、選んだ日を含む週（月〜日）
  const weekDates = useMemo(() => {
    if (!date) return [];
    const d0 = new Date(`${weekStart(date)}T00:00:00Z`);
    return Array.from({ length: 7 }, (_, i) => new Date(d0.getTime() + i * 86_400_000).toISOString().slice(0, 10));
  }, [date]);
  const matrix = useMemo(
    () => storeDayMatrix(shown, store.requirements, store.stores.map((s) => s.id), weekDates),
    [shown, store.requirements, store.stores, weekDates],
  );
  const monthMatrix = useMemo(
    () => (storeId ? storeDayMatrix(shown, store.requirements, [storeId], b.monthDates) : new Map()),
    [shown, store.requirements, storeId, b.monthDates],
  );

  // Ctrl+Z / Ctrl+Shift+Z（Ctrl+Y）で元に戻す／やり直し
  const { undo, redo } = b;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT')) return;
      if (!(e.ctrlKey || e.metaKey)) return;
      if (e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        undo();
      } else if ((e.key.toLowerCase() === 'z' && e.shiftKey) || e.key.toLowerCase() === 'y') {
        e.preventDefault();
        redo();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [undo, redo]);

  // ブラウザのタブにも店名を出す
  const titleStore = storeId ? store.storeById.get(storeId)?.name : undefined;
  useEffect(() => {
    document.title = titleStore ? `${titleStore}｜シフト調整ボード` : 'シフト調整ボード';
  }, [titleStore]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(t);
  }, [toast]);

  const { month, status } = b;
  if (!storeId || !date || !month || !status) return null;
  const st = store.storeById.get(storeId)!;
  const gaps = hourGaps(forChart, store.requirements, storeId, date);
  const before = hourGaps(officialShifts, store.requirements, storeId, date);
  const sum = summarize(gaps);
  const sumBefore = summarize(before);
  const cost = laborCost(forChart, costOf, storeId, date);
  const costBefore = laborCost(officialShifts, costOf, storeId, date);
  const allCost = (list: ShiftItem[]) => store.stores.reduce((y, s) => y + laborCost(list, costOf, s.id, date), 0);
  const companyDelta = allCost(forChart) - allCost(officialShifts);
  const editable = !previewing && canEditStore(actor, storeId);
  const toDecide = store.proposals.filter((p) => canDecide(actor, p, p.edits, homeOf));
  const candidates = editable
    ? supportCandidates({
        shifts: b.shifts, reqs: store.requirements, storeId, date, open: st, staff: store.staff,
        storeFilter: sameRegion && st.region ? (id) => store.storeById.get(id)?.region === st.region : undefined,
        ruleOf,
      })
    : [];

  const patterns = store.patterns.get(storeId) ?? [];
  const members = store.staff.filter((p) => p.homeStoreId === storeId);
  const monthWishes = store.wishesByMonth.get(month);
  const submitted = members.filter((p) => monthWishes?.has(p.id)).length;
  const monthName = `${Number(month.slice(5))}月`;
  const makeDraft = () => {
    const homeOfId = (id: string) => store.staffById.get(id)?.homeStoreId;
    const dates = b.monthDates;
    const r = buildDraft({
      storeId, dates, patterns, reqs: store.requirements, staff: members,
      wishOf: (id) => softenEstimated(wish.wishOf(id, month)), ruleOf,
      busy: keptShifts(b.plan, storeId, dates, homeOfId),
    });
    b.setDraft(replaceWithDraft({ official: store.official, draft: b.draft, plan: b.plan, storeId, dates, homeOf: homeOfId, generated: r.shifts }));
    setDraftReport({ storeId, month, unfilled: r.unfilled, count: r.shifts.length });
    setToast(`希望から ${st.name} の ${monthName}の下書きを作りました（${r.shifts.length} 本）。Ctrl+Z で戻せます。`);
  };

  // この店・この月にかかわる（この店で働く、またはこの店の人の）変更
  const touchesThis = (e: { storeId: string; staffId: string; date: string }) =>
    monthOf(e.date) === month && (e.storeId === storeId || homeOf(e.staffId) === storeId);
  const draftHere = b.edits.some(touchesThis);
  const pendingHere = store.proposals.filter((p) => p.status === 'pending' && p.edits.some(touchesThis));
  const wishDeadline = wishDeadlineOf(month, store.wishLeadMonths);
  const confirmTarget = confirmTargetOf(month, store.confirmLeadDays);
  const confirmation = store.confirmations.find((c) => c.storeId === storeId && c.month === month);
  /** 確定してよい状態か。確認の表示中に月・店を変えたり下書きを作ったりしても、ここで止める */
  const canConfirm = editable && status === '作成中' && !draftHere && pendingHere.length === 0;
  const confirmMonth = async () => {
    if (!canConfirm || asking !== `${storeId}|${month}`) return;
    setConfirming(true);
    try {
      await confirmPeriod({ storeId, month, actorEmail: actor.email ?? '' });
      setAsking(null);
      setToast(`${st.name} の${monthName}を確定しました。スタッフの画面に出ます。`);
      await b.reload();
    } catch (e) {
      setToast(`確定できませんでした：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setConfirming(false);
    }
  };

  const openProposal = (id: string | null) => {
    b.setPreview(id);
    const e = id ? store.proposals.find((p) => p.id === id)?.edits[0] : undefined;
    if (e) {
      b.setStoreId(e.storeId);
      b.setDate(e.date);
    }
  };

  return (
    <div className="flex flex-col gap-3 p-3 sm:p-4">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3">
          <AppIcon className="h-12 w-12 drop-shadow-sm" />
          <div>
            <p className="text-[11px] font-semibold tracking-wider text-muted-foreground">Contoso Coffee シフト調整ボード</p>
            <h1 className="text-2xl font-bold tracking-wide">
              {st.name}
              {!editable && !previewing && <span className="ml-2 align-middle text-xs font-normal text-muted-foreground">（見るだけ）</span>}
            </h1>
            <p className="text-xs text-muted-foreground">
              今日 {dayLabel(store.asOf)}{store.settings.asOfDate ? '（デモ）' : ''}・スタッフの申請は {store.deadlineDays} 日前まで
              {store.settings.lastPlanChange ? ` ／ 最終更新 ${new Date(store.settings.lastPlanChange).toLocaleString('ja-JP')}` : ''}
            </p>
          </div>
        </div>
        <div className="relative flex items-center gap-2 text-sm">
          <button
            type="button"
            onClick={() => setBellOpen(!bellOpen)}
            aria-expanded={bellOpen}
            aria-label={`判断待ち ${toDecide.length} 件`}
            className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-semibold shadow-sm ${
              toDecide.length ? 'bg-support text-white' : 'bg-card text-muted-foreground ring-1 ring-border'
            }`}
          >
            <Bell className="h-3.5 w-3.5" aria-hidden />
            判断待ち {toDecide.length} 件
          </button>
          {bellOpen && (
            <div role="dialog" aria-label="判断待ちの一覧" className="absolute right-0 top-9 z-20 w-80 rounded-2xl border border-border bg-card p-2 shadow-lg">
              {toDecide.length === 0 && <p className="p-2 text-xs text-muted-foreground">判断待ちはありません。</p>}
              {toDecide.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    openProposal(p.id);
                    setBellOpen(false);
                  }}
                  className="block w-full rounded-xl px-3 py-2 text-left text-xs hover:bg-muted"
                >
                  <span className="font-semibold">{p.title}</span>
                  <span className="block text-muted-foreground">{p.authorName}（{storeName(p.storeId)}）・{p.edits.length} 件</span>
                </button>
              ))}
            </div>
          )}
          <span className="rounded-full bg-card px-3 py-1 font-medium shadow-sm ring-1 ring-border">{actorLabel(actor, storeName)}</span>
          {b.realActor.role === '管理者' && <DemoSwitcher b={b} />}
        </div>
      </header>

      {previewing && (
        <div role="status" className="rounded-2xl border border-support bg-support-soft px-4 py-2 text-sm">
          変更案「{previewing.title}」を当てた結果を表示しています（まだ確定していません）。
          <button type="button" className="ml-2 underline" onClick={() => b.setPreview(null)}>
            表示をやめる
          </button>
        </div>
      )}

      <div className="grid items-start gap-3 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <main className="flex min-w-0 flex-col gap-3">
          <section className="rounded-3xl border border-border bg-card p-4 shadow-sm" aria-label="選んだ店舗・日">
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="店舗"
                value={storeId}
                onChange={(e) => b.setStoreId(e.target.value)}
                className="rounded-full border border-input bg-cream px-3 py-1.5 text-sm font-semibold"
              >
                {store.stores.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
              <span className="text-xs text-muted-foreground">営業 {fmtMin(st.openMin)}–{fmtMin(st.closeMin)}</span>
              {!editable && !previewing && (
                <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2.5 py-0.5 text-xs text-muted-foreground">
                  <Lock className="h-3 w-3" aria-hidden />
                  見るだけ（組み替えられるのは自店だけ）
                </span>
              )}
              {editable && (
                <span className="ml-auto flex gap-1">
                  <button type="button" onClick={b.undo} disabled={!b.canUndo} aria-label="元に戻す" title="元に戻す（Ctrl+Z）" className="rounded-full p-1.5 ring-1 ring-border hover:bg-muted disabled:opacity-40">
                    <Undo2 className="h-4 w-4" />
                  </button>
                  <button type="button" onClick={b.redo} disabled={!b.canRedo} aria-label="やり直し" title="やり直し（Ctrl+Shift+Z）" className="rounded-full p-1.5 ring-1 ring-border hover:bg-muted disabled:opacity-40">
                    <Redo2 className="h-4 w-4" />
                  </button>
                </span>
              )}
            </div>

            {/* 月の切り替え（今日の月から 3 か月）と状態 */}
            <div className="mt-3 flex flex-wrap items-center gap-1" role="tablist" aria-label="月">
              {store.months.map((m) => {
                const stt = statusOf(store, storeId, m);
                const sel = m === month;
                return (
                  <button
                    key={m}
                    type="button"
                    role="tab"
                    aria-selected={sel}
                    onClick={() => b.setMonth(m)}
                    className={`rounded-full px-4 py-1.5 text-sm font-semibold transition ${
                      sel ? 'bg-primary text-primary-foreground shadow' : 'bg-muted hover:bg-secondary'
                    }`}
                  >
                    {Number(m.slice(5))}月 <span className={`ml-1 text-xs font-normal ${sel ? '' : stt === '確定' ? 'text-bean' : stt === '作成中' ? 'text-short-strong' : 'text-over-strong'}`}>{stt}</span>
                  </button>
                );
              })}
            </div>

            {/* 期間のバー：希望の提出・締切・確定の目安・下書き・確定 */}
            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-2xl bg-cream px-3 py-2 text-xs ring-1 ring-border" aria-label={`${monthName}の期間`} role="group">
              {patterns.length > 0 && (
                <span>
                  希望の提出 <b className="tabular-nums">{submitted}</b> / {members.length} 人
                  <span className="text-muted-foreground">（締切 {dayLabel(wishDeadline)}{status !== '希望受付中' ? '・締切済み' : ''}）</span>
                </span>
              )}
              {status === '確定' ? (
                <span className="font-semibold text-bean">
                  確定済み{confirmation ? `（${confirmation.confirmedAt.toLocaleDateString('ja-JP')}・${confirmation.confirmedBy}）` : ''}。ここからの変更はスタッフにすぐ見えます
                </span>
              ) : (
                <span className={status === '作成中' && store.asOf > confirmTarget ? 'font-semibold text-short-strong' : 'text-muted-foreground'}>
                  確定の目安 {dayLabel(confirmTarget)}
                  {status === '作成中' && store.asOf > confirmTarget ? '（確定の目安を過ぎています）' : ''}
                  ・確定するまでスタッフには見えません
                </span>
              )}
              {editable && (
                <span className="ml-auto flex flex-wrap gap-2">
                  {patterns.length > 0 && (
                    <button
                      type="button"
                      onClick={makeDraft}
                      className="rounded-full bg-primary px-4 py-1.5 text-xs font-semibold text-primary-foreground shadow-sm hover:brightness-105"
                      title={`所属スタッフのこの店の${monthName}のシフトを、希望と必要人数から組み直します（下書き。保存はしません）`}
                    >
                      希望から下書きを作る
                    </button>
                  )}
                  {status !== '確定' && (
                    <button
                      type="button"
                      onClick={() => setAsking(`${storeId}|${month}`)}
                      disabled={draftHere || pendingHere.length > 0 || status === '希望受付中'}
                      className="rounded-full bg-bean px-4 py-1.5 text-xs font-semibold text-white shadow-sm hover:brightness-110 disabled:opacity-50"
                    >
                      この月を確定する
                    </button>
                  )}
                </span>
              )}
              {editable && status !== '確定' && (draftHere || pendingHere.length > 0 || status === '希望受付中') && (
                <p className="w-full text-muted-foreground">
                  {status === '希望受付中' && `希望の締切（${dayLabel(wishDeadline)}）のあとで確定できます。`}
                  {draftHere && `${monthName}の下書きを保存するか捨ててから確定してください。`}
                  {pendingHere.length > 0 && `判断待ちの変更案があります：${pendingHere.map((p) => `「${p.title}」`).join('、')}`}
                </p>
              )}
            </div>
            {asking === `${storeId}|${month}` && canConfirm && (
              <div role="dialog" aria-label={`${monthName}を確定する`} className="mt-2 rounded-2xl border border-bean bg-card p-3 text-sm shadow">
                <p>
                  {st.name} の{monthName}を確定します。保存してあるシフトが、スタッフの「わたしのシフト」とカレンダーに出ます。
                  確定のあとの変更は、直前の変更として本人に伝わります。
                </p>
                <div className="mt-2 flex gap-2">
                  <button type="button" disabled={confirming} onClick={() => void confirmMonth()} className="rounded-full bg-bean px-4 py-1.5 text-xs font-semibold text-white disabled:opacity-50">
                    確定する
                  </button>
                  <button type="button" disabled={confirming} onClick={() => setAsking(null)} className="rounded-full border border-border px-4 py-1.5 text-xs hover:bg-muted">
                    やめる
                  </button>
                </div>
              </div>
            )}
            {editable && draftReport?.storeId === storeId && draftReport.month === month && (
              <div role="status" className="mt-2 rounded-2xl bg-ok-soft px-3 py-2 text-xs">
                <div className="flex items-start gap-2">
                  <p className="flex-1">
                    {monthName}の下書きを作りました（{draftReport.count} 本）。× の型には入れず、各時間帯に社員を 1 人置いてから、その週の時間が少ない人を先に入れています。△ は ◯ で足りないときだけ。
                    {draftReport.unfilled.length === 0 ? ' 埋まらなかった時間帯はありません。' : ' 埋まらなかった時間帯：'}
                  </p>
                  <button type="button" onClick={() => setDraftReport(null)} className="underline">閉じる</button>
                </div>
                {draftReport.unfilled.length > 0 && <UnfilledDays unfilled={draftReport.unfilled} dates={b.monthDates} onPick={b.setDate} />}
                {draftReport.unfilled.length > 0 && <p className="mt-1 text-muted-foreground">下の「よその店から応援を呼ぶ」で埋めるか、△・× の人に理由を添えて入ってもらいます。</p>}
              </div>
            )}

            {/* 月のカレンダー：その店の日ごとの過不足つき */}
            <MonthCalendar month={month} storeId={storeId} matrix={monthMatrix} selected={date} onPick={b.setDate} />

            <dl className={`mt-3 grid gap-2 text-center ${store.costVisible ? 'grid-cols-3' : 'grid-cols-2'}`}>
              <Kpi icon={<UserRoundMinus className="h-4 w-4" aria-hidden />} label="不足（のべ時間）" value={sum.shortHours} before={sumBefore.shortHours} goodWhenLower tone="red" />
              <Kpi icon={<UserRoundPlus className="h-4 w-4" aria-hidden />} label="余り（のべ時間）" value={sum.overHours} before={sumBefore.overHours} goodWhenLower tone="sky" />
              {store.costVisible && (
              <Kpi
                icon={<Coins className="h-4 w-4" aria-hidden />}
                label="人件費（円）"
                value={cost}
                before={costBefore}
                money
                note={cost !== costBefore ? `全店合計では ${companyDelta === 0 ? '±0' : `${companyDelta > 0 ? '+' : '−'}${Math.abs(companyDelta).toLocaleString('ja-JP')}`}` : undefined}
              />
              )}
            </dl>
            <p className="mt-1 text-[11px] text-muted-foreground">
              のべ時間＝足りない（余っている）人数 × 時間。2 人足りない時間帯が 3 時間あれば「6」。
              {hoverCandidate ? ' いま応援候補を入れた場合を表示しています。' : ''}
            </p>

            <h2 id="gantt-h" className="mt-4 mb-1 flex items-center gap-1.5 font-bold">
              <Calendar className="h-5 w-5" />
              {st.name} {dayLabel(date)} のシフト
            </h2>
            <DayPlanner
              store={st}
              date={date}
              gaps={gaps}
              gapsBefore={before}
              shifts={shown}
              official={store.official}
              staffById={store.staffById}
              storeName={storeName}
              editable={editable}
              onPut={b.putShift}
              onRemove={b.removeShift}
              ruleOf={ruleOf}
              canEditRule={(sid) => !previewing && !!homeOf(sid) && canEditStore(actor, homeOf(sid)!)}
              actorEmail={actor.email}
              onRuleSaved={b.reload}
              patterns={patterns}
              wish={wish}
            />
          </section>

          {editable && (
            <section className="rounded-3xl border border-border bg-card p-4 shadow-sm" aria-labelledby="support-h">
              <h2 id="support-h" className="flex items-center gap-1.5 font-bold">
                <Handshake className="h-5 w-5" aria-hidden />
                よその店から応援を呼ぶ
              </h2>
              <p className="mb-2 text-xs text-muted-foreground">
                不足している時間帯を埋められる人の候補です。所属店から抜けても不足にならない人を先に出しています。勤務条件（曜日・時間帯・週の上限）に合わない人は出しません。マウスを乗せると、入った場合の結果が上のカップに出ます。
              </p>
              {st.region && (
                <label className="mb-2 flex items-center gap-1 text-xs">
                  <input type="checkbox" checked={sameRegion} onChange={(e) => setSameRegion(e.target.checked)} />
                  同じ地方（{st.region}）の店だけ
                </label>
              )}
              {candidates.length === 0 ? (
                <p className="text-xs text-muted-foreground">この日は不足がないか、候補がいません。</p>
              ) : (
                <ul className="flex flex-col gap-1.5 text-sm">
                  {candidates.map((c) => {
                    const p = store.staffById.get(c.staffId)!;
                    const asShift = candidateToShift(c, storeId, date);
                    return (
                      <li
                        key={`${c.staffId}-${c.kind}`}
                        onMouseEnter={() => setHoverCandidate(asShift)}
                        onMouseLeave={() => setHoverCandidate(null)}
                        className="flex flex-wrap items-center gap-2 rounded-2xl bg-cream px-3 py-1.5 ring-1 ring-border hover:ring-support"
                      >
                        <span className="w-28 truncate font-medium">{p.name}</span>
                        <span className="rounded-full bg-muted px-2 text-[11px] text-muted-foreground">{storeName(c.homeStoreId)}</span>
                        <span className="text-xs">
                          {c.kind === 'move'
                            ? `${storeName(c.shift!.storeId)} ${fmtMin(c.shift!.startMin)}–${fmtMin(c.shift!.endMin)} のシフトごと応援へ`
                            : `この日休み → ${fmtMin(c.span.startMin)}–${fmtMin(c.span.endMin)} で入る`}
                        </span>
                        <span className="rounded-full bg-short-soft px-2 text-[11px] font-semibold text-short-strong">不足を {c.fills} 時間ぶん埋める</span>
                        {c.kind === 'move' && (
                          <span className="text-xs text-muted-foreground">
                            抜けたあと所属店は {(c.homeMinGapAfter ?? 0) >= 0 ? '不足なし' : '不足あり'}
                          </span>
                        )}
                        <button
                          type="button"
                          onFocus={() => setHoverCandidate(asShift)}
                          onBlur={() => setHoverCandidate(null)}
                          onClick={() => {
                            setHoverCandidate(null);
                            b.putShift(asShift);
                            setToast(`${p.name}さんを応援に入れました（下書き）。Ctrl+Z で戻せます。`);
                          }}
                          className="ml-auto rounded-full bg-support px-3 py-1 text-xs font-semibold text-white shadow-sm hover:brightness-110"
                        >
                          応援に入れる
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          )}

          <section className="rounded-3xl border border-border bg-card p-4 shadow-sm" aria-label="全店の過不足">
            <button
              type="button"
              onClick={() => setGridOpen(!gridOpen)}
              aria-expanded={gridOpen}
              className="flex w-full items-center gap-1 text-left font-bold"
            >
              <ChevronDown className={`h-4 w-4 transition ${gridOpen ? '' : '-rotate-90'}`} aria-hidden />
              <Shop className="h-5 w-5" />
              全店の過不足（{dayLabel(weekDates[0])}〜の週）
              <span className="ml-2 text-xs font-normal text-muted-foreground">どこが足りなくて、どこに余裕があるか</span>
            </button>
            {gridOpen && (
              <div className="mt-2">
                <StoreDayGrid
                  stores={store.stores}
                  dates={weekDates}
                  matrix={matrix}
                  selected={{ storeId, date }}
                  onSelect={(s, d) => {
                    b.setStoreId(s);
                    b.setDate(d);
                  }}
                />
              </div>
            )}
          </section>
        </main>

        <aside className="flex flex-col gap-4 lg:sticky lg:top-3">
          <ProposalPanel
            store={store}
            actor={actor}
            edits={b.edits}
            shifts={b.shifts}
            storeId={storeId}
            preview={b.preview}
            setPreview={openProposal}
            onDone={b.reload}
            onResetDraft={b.resetDraft}
            onToast={setToast}
            wish={wish}
          />
        </aside>
      </div>

      {toast && (
        <div role="status" className="fixed bottom-4 left-1/2 z-30 -translate-x-1/2 flex items-center gap-1.5 rounded-full bg-bean px-5 py-2 text-sm text-white shadow-lg">
          <Heart className="h-4 w-4" />
          {toast}
        </div>
      )}
    </div>
  );
}

const fmtN = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

/** 下書きで埋まらなかった時間帯を日ごとに。不足の多い 7 日を出し、残りは折りたたむ */
function UnfilledDays({ unfilled, dates, onPick }: { unfilled: DraftResult['unfilled']; dates: string[]; onPick: (d: string) => void }) {
  const days = dates
    .map((d) => ({ d, u: unfilled.filter((x) => x.date === d) }))
    .filter((x) => x.u.length)
    .map((x) => ({ ...x, total: x.u.reduce((n, y) => n + y.short, 0) }));
  const top = new Set([...days].sort((a, b) => b.total - a.total).slice(0, 7).map((x) => x.d));
  const item = ({ d, u }: (typeof days)[number]) => (
    <li key={d}>
      <button type="button" onClick={() => onPick(d)} className="rounded-full bg-short-soft px-2 py-0.5 text-short-strong hover:brightness-95">
        {dayLabel(d)} {u.map((x) => `${x.hour}時 −${fmtN(x.short)}`).join('・')}
      </button>
    </li>
  );
  const rest = days.filter((x) => !top.has(x.d));
  return (
    <>
      <ul className="mt-1 flex flex-wrap gap-1">{days.filter((x) => top.has(x.d)).map(item)}</ul>
      {rest.length > 0 && (
        <details className="mt-1">
          <summary className="cursor-pointer">ほかに {rest.length} 日</summary>
          <ul className="mt-1 flex flex-wrap gap-1">{rest.map(item)}</ul>
        </details>
      )}
    </>
  );
}

function Kpi({
  icon,
  label,
  value,
  before,
  money,
  goodWhenLower,
  tone,
  note,
}: {
  icon?: React.ReactNode;
  label: string;
  value: number;
  before: number;
  money?: boolean;
  goodWhenLower?: boolean;
  tone?: 'red' | 'sky';
  note?: string;
}) {
  const d = Math.round((value - before) * 100) / 100;
  const fmt = (n: number) => (money ? n.toLocaleString('ja-JP') : Number.isInteger(n) ? String(n) : n.toFixed(1));
  const good = goodWhenLower ? d < 0 : undefined;
  return (
    <div
      className={`rounded-2xl p-2 ${tone === 'red' && value > 0 ? 'bg-short-soft' : tone === 'sky' && value > 0 ? 'bg-over-soft' : 'bg-muted'}`}
    >
      <dt className="flex items-center justify-center gap-1 text-xs text-muted-foreground">
        {icon}
        {label}
      </dt>
      <dd className={`text-2xl font-bold tabular-nums ${tone === 'red' && value > 0 ? 'text-short-strong' : tone === 'sky' && value > 0 ? 'text-over-strong' : ''}`}>
        {fmt(value)}
      </dd>
      {d !== 0 && (
        <dd className={`text-xs font-semibold tabular-nums ${good === true ? 'text-ok-strong' : good === false ? 'text-short-strong' : 'text-muted-foreground'}`}>
          {`変更前から ${d > 0 ? '+' : '−'}${fmt(Math.abs(d))}`}
        </dd>
      )}
      {note && <dd className="text-[11px] text-muted-foreground">{note}</dd>}
    </div>
  );
}

/** 管理者が 1 人で承認の流れを試すための立場の切り替え（デモ用。表示に「デモ」と出る）。 */
function DemoSwitcher({ b }: { b: ShiftBoardState }) {
  const store = b.store!;
  const v = b.demo ? `${b.demo.role}|${b.demo.storeId ?? ''}|${b.demo.employeeCode ?? ''}` : '';
  const options: { label: string; value: string }[] = [{ label: '自分の立場（管理者）', value: '' }];
  for (const r of ROLES.filter((r) => r !== '管理者')) {
    if (r === '店長') for (const s of store.stores) options.push({ label: `${s.name} 店長`, value: `店長|${s.id}|` });
    else if (r === 'スタッフ') {
      // 開いている店のスタッフになって申請を試す
      const sid = b.storeId ?? '';
      for (const p of store.staff.filter((p) => p.homeStoreId === sid))
        options.push({ label: `スタッフ：${p.name}（${store.storeById.get(sid)?.name}）`, value: `スタッフ|${sid}|${p.employeeCode}` });
    } else options.push({ label: r, value: `${r}||` });
  }
  if (v && !options.some((o) => o.value === v)) options.push({ label: '（デモ中の立場）', value: v });
  return (
    <label className="flex items-center gap-1 text-xs text-muted-foreground">
      デモ：
      <select
        aria-label="デモ用の立場"
        value={v}
        onChange={(e) => {
          if (!e.target.value) return b.setDemo(null);
          const [role, sid, code] = e.target.value.split('|');
          b.setDemo({ role: role as Role, storeId: sid || undefined, employeeCode: code || undefined });
          if (sid) b.setStoreId(sid);
        }}
        className="rounded-full border border-input bg-card px-2 py-0.5"
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>{o.label}</option>
        ))}
      </select>
    </label>
  );
}

function Message({ title, body }: { title: string; body?: string }) {
  return (
    <div className="p-6">
      <h1 className="flex items-center gap-2 text-xl font-bold">
        <AppIcon className="h-7 w-7" />
        シフト調整ボード
      </h1>
      <p className="mt-2 font-medium">{title}</p>
      {body && <p className="mt-1 text-sm text-muted-foreground">{body}</p>}
    </div>
  );
}
