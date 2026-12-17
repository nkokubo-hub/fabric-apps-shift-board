import { useState } from 'react';
import { History, Inbox, PencilLine } from './icons';

import { ConflictError, decideProposal, submitProposal, withdrawProposal, type ProposalView, type Store } from './db';
import { dayLabel, findOverlaps, fmtMin, type Edit, type ShiftItem } from './model';
import { canConfirmDirectly, canDecide, canPropose, storesInvolved, type Actor } from './permissions';
import { confirmKey, monthOf } from './periods';
import { ruleViolations } from './rules';
import { MARK_LABEL, type WishLookup } from './wishes';

const STATUS: Record<string, string> = {
  pending: '承認待ち',
  approved: '承認',
  rejected: '差し戻し',
  confirmed: '直接確定',
};

/**
 * 右側のパネル：①下書き（変更案）②承認待ち ③履歴。
 * 承認待ちは「画面で確認」で、その変更案を当てた結果をボードに重ねて見られる。
 */
export function ProposalPanel({
  store,
  actor,
  edits,
  shifts,
  storeId,
  preview,
  setPreview,
  onDone,
  onResetDraft,
  onToast,
  wish,
}: {
  store: Store;
  actor: Actor;
  edits: Edit[];
  shifts: ShiftItem[];
  storeId: string;
  preview: string | null;
  setPreview: (id: string | null) => void;
  onDone: () => Promise<void>;
  onResetDraft: () => void;
  onToast?: (text: string) => void;
  wish?: WishLookup;
}) {
  const [title, setTitle] = useState('');
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string; details?: string[] } | null>(null);

  const homeOf = (id: string) => store.staffById.get(id)?.homeStoreId;
  const nameOf = (id: string) => store.staffById.get(id)?.name ?? id;
  const storeName = (id: string) => store.storeById.get(id)?.name ?? id;
  const direct = canConfirmDirectly(actor, edits, homeOf);
  const touched = new Set(edits.map((e) => `${e.staffId}|${e.date}`));
  const overlaps = findOverlaps(shifts, (s) => touched.has(`${s.staffId}|${s.date}`));
  const touchedStaff = new Set(edits.map((e) => e.staffId));
  const allWarnings = ruleViolations(shifts, (id) => store.rules.get(id), nameOf, (id) => touchedStaff.has(id))
    .filter((v) => !v.date || touched.has(`${v.staffId}|${v.date}`));
  const ruleWarnings = allWarnings.filter((v) => !v.soft);
  const softWarnings = allWarnings.filter((v) => v.soft);
  const isConfirmed = (e: { storeId: string; date: string }) => store.confirmed.has(confirmKey(e.storeId, monthOf(e.date)));
  // 直前の変更の注意は、確定した月だけ（作成中の月はスタッフにまだ見えていない）
  const late = [...new Set(edits.filter((e) => e.date < store.cutoff && isConfirmed(e)).map((e) => e.date))];
  // 作成中の月だけの変更は「保存する」（確定するまでスタッフには見えない）
  const verb = edits.some(isConfirmed) ? '確定する' : '保存する';
  // 本人の希望の外に入れる追加・変更。本人が出した × は理由が要る（本人の画面に出る）。△・推定は注意だけ
  const offWish = edits.flatMap((e) => {
    if (!wish || !e.to || e.op === 'delete') return [];
    const m = wish.markOfShift({ key: '', staffId: e.staffId, storeId: e.storeId, date: e.date, ...e.to });
    return m && m.mark !== 'o' ? [{ e, key: editKey(e), mark: m.mark, hard: m.mark === 'x' && m.source === '提出', estimated: m.source === '推定' }] : [];
  });
  const hardOff = offWish.filter((o) => o.hard);
  const missingReason = hardOff.filter((o) => !reasons[o.key]?.trim());
  const withReasons = edits.map((e) => {
    const r = reasons[editKey(e)]?.trim();
    return r && hardOff.some((o) => o.e === e) ? { ...e, reason: r.slice(0, 200) } : e;
  });

  const run = async (fn: () => Promise<void>, ok: string) => {
    setBusy(true);
    setMessage(null);
    try {
      await fn();
      setMessage({ kind: 'ok', text: ok });
      onToast?.(ok);
      await onDone();
    } catch (e) {
      if (e instanceof ConflictError) setMessage({ kind: 'error', text: e.message, details: e.conflicts });
      else setMessage({ kind: 'error', text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };

  const submit = () =>
    run(async () => {
      await submitProposal({
        title: title.trim() || defaultTitle(edits, storeName),
        edits: withReasons,
        actor,
        // 作成者の店（店長は担当店舗、それ以外は開いている店舗）
        storeId: actor.storeId ?? storeId,
        direct,
        nameOf,
      });
      setTitle('');
      setReasons({});
      onResetDraft();
    }, !direct ? '承認を依頼しました。' : verb === '保存する' ? '保存しました。確定するまでスタッフには見えません。' : 'シフトを確定しました。');

  // 自分が判断するものを先に
  const pending = store.proposals
    .filter((p) => p.status === 'pending')
    .sort((a, b) => Number(canDecide(actor, b, b.edits, homeOf)) - Number(canDecide(actor, a, a.edits, homeOf)));
  // 変更案の履歴と、月の確定を、新しい順に混ぜる
  const history = [
    ...store.proposals.filter((p) => p.status !== 'pending').map((p) => ({ at: (p.decidedAt ?? p.createdAt).getTime(), p, c: undefined })),
    ...store.confirmations.map((c) => ({ at: c.confirmedAt.getTime(), p: undefined, c })),
  ]
    .sort((a, b) => b.at - a.at)
    .slice(0, 10);

  return (
    <div className="flex flex-col gap-4 text-sm">
      <section aria-labelledby="draft-h" className="rounded-3xl border border-border bg-card p-4 shadow-sm">
        <h2 id="draft-h" className="mb-2 flex items-center gap-1.5 font-bold">
          <PencilLine className="h-5 w-5" aria-hidden />
          変更案（下書き）
        </h2>
        {edits.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            シフトの棒をクリックして時刻を変えるか、「応援を呼ぶ」から人を入れると、ここに変更が並びます。
            グラフと全店の表はその場で変わります。
          </p>
        ) : (
          <>
            <EditList edits={edits} nameOf={nameOf} storeName={storeName} />
            {overlaps.length > 0 && (
              <p role="alert" className="mt-2 rounded-xl bg-short-soft p-2 text-xs text-short-strong">
                同じ人のシフトが重なっています：
                {overlaps.map((o) => `${nameOf(o.staffId)}（${dayLabel(o.date)}）`).join('、')}
              </p>
            )}
            {ruleWarnings.length > 0 && (
              <div role="note" className="mt-2 rounded-xl bg-short-soft p-2 text-xs text-short-strong">
                勤務条件の外になります（本人に確認してから出してください）：
                <ul className="list-disc pl-4">
                  {ruleWarnings.map((v, i) => <li key={i}>{v.message}{v.date ? `（${dayLabel(v.date)}）` : ''}</li>)}
                </ul>
              </div>
            )}
            {softWarnings.length > 0 && (
              <div role="note" className="mt-2 rounded-xl bg-muted p-2 text-xs text-muted-foreground">
                いつもの勤務パターン（過去 8 週の目安）と違います：
                <ul className="list-disc pl-4">
                  {softWarnings.map((v, i) => <li key={i}>{v.message}{v.date ? `（${dayLabel(v.date)}）` : ''}</li>)}
                </ul>
              </div>
            )}
            {hardOff.length > 0 && (
              <div role="note" className="mt-2 rounded-xl bg-short-soft p-2 text-xs text-short-strong">
                本人が「×（入れない）」と出した型に入れます。理由を書いてください（本人の「わたしのシフト」に表示されます）。
                <ul className="mt-1 flex flex-col gap-1.5">
                  {hardOff.map((o) => (
                    <li key={o.key}>
                      <label className="block">
                        {dayLabel(o.e.date)} {nameOf(o.e.staffId)} {fmtMin(o.e.to!.startMin)}–{fmtMin(o.e.to!.endMin)}
                        <input
                          value={reasons[o.key] ?? ''}
                          onChange={(ev) => setReasons({ ...reasons, [o.key]: ev.target.value })}
                          maxLength={200}
                          aria-label={`${nameOf(o.e.staffId)} ${dayLabel(o.e.date)} を希望外に入れる理由`}
                          placeholder="例：土曜の昼に社員が足りないため。本人に電話で了承済み"
                          className="mt-0.5 w-full rounded-lg border border-input bg-card px-2 py-1 text-foreground"
                        />
                      </label>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {offWish.some((o) => !o.hard) && (
              <div role="note" className="mt-2 rounded-xl bg-muted p-2 text-xs text-muted-foreground">
                希望に沿っていない可能性があります（理由は不要）：
                <ul className="list-disc pl-4">
                  {offWish.filter((o) => !o.hard).map((o) => (
                    <li key={o.key}>
                      {dayLabel(o.e.date)} {nameOf(o.e.staffId)}：希望 {MARK_LABEL[o.mark]}{o.estimated ? '（未提出のため推定）' : ''}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {late.length > 0 && (
              <p role="note" className="mt-2 rounded-xl bg-support-soft p-2 text-xs">
                {late.map(dayLabel).join('・')} は申請の締切（{store.deadlineDays} 日前）を過ぎた日です。直前の変更になるので、本人に直接伝えてください。
              </p>
            )}
            <label className="mt-2 block text-xs">
              目的（承認者に伝わります）
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={defaultTitle(edits, storeName)}
                maxLength={200}
                className="mt-1 w-full rounded-xl border border-input bg-cream px-3 py-1.5"
              />
            </label>
            <div className="mt-2 flex gap-2">
              <button
                type="button"
                disabled={busy || !canPropose(actor) || overlaps.length > 0 || missingReason.length > 0}
                onClick={submit}
                title={missingReason.length ? '希望外に入れる理由を書いてください' : undefined}
                className="rounded-full bg-primary px-4 py-1.5 font-semibold text-primary-foreground shadow-sm hover:brightness-110 disabled:opacity-50"
              >
                {hardOff.length ? `希望外 ${hardOff.length} 件を含めて${direct ? verb : '承認を依頼する'}` : direct ? verb : '承認を依頼する'}
              </button>
              <button type="button" disabled={busy} onClick={onResetDraft} className="rounded-full border border-border px-4 py-1.5 hover:bg-muted">
                下書きを捨てる
              </button>
            </div>
            {!direct && canPropose(actor) && (
              <p className="mt-1 text-[11px] text-muted-foreground">
                {approverHint(actor, edits, homeOf, storeName)}
              </p>
            )}
          </>
        )}
        {message && (
          <div
            role={message.kind === 'error' ? 'alert' : 'status'}
            className={`mt-2 rounded-xl p-2 text-xs ${message.kind === 'error' ? 'bg-short-soft text-short-strong' : 'bg-ok-soft text-foreground'}`}
          >
            {message.text}
            {message.details && (
              <ul className="mt-1 list-disc pl-4">
                {message.details.map((d) => <li key={d}>{d}</li>)}
              </ul>
            )}
          </div>
        )}
      </section>

      <section aria-labelledby="pending-h" className="rounded-3xl border border-border bg-card p-4 shadow-sm">
        <h2 id="pending-h" className="mb-2 flex items-center gap-1.5 font-bold">
          <Inbox className="h-5 w-5" aria-hidden />
          承認待ち（{pending.length}）
        </h2>
        {pending.length === 0 && <p className="text-xs text-muted-foreground">承認待ちの変更案はありません。</p>}
        <ul className="flex flex-col gap-3">
          {pending.map((p) => (
            <PendingItem
              key={p.id}
              p={p}
              actor={actor}
              canDecideIt={canDecide(actor, p, p.edits, homeOf)}
              isMine={!!actor.email && p.authorEmail.toLowerCase() === actor.email.toLowerCase()}
              previewing={preview === p.id}
              setPreview={setPreview}
              nameOf={nameOf}
              storeName={storeName}
              busy={busy}
              onDecide={(approve, comment) =>
                run(
                  () => decideProposal({ proposal: p, approve, actor, comment, nameOf }).then(() => setPreview(null)),
                  approve ? '承認し、シフトに反映しました。' : '差し戻しました。',
                )
              }
              onWithdraw={() => run(() => withdrawProposal(p), '取り下げました。')}
            />
          ))}
        </ul>
      </section>

      <section aria-labelledby="hist-h" className="rounded-3xl border border-border bg-card p-4 shadow-sm">
        <h2 id="hist-h" className="mb-2 flex items-center gap-1.5 font-bold">
          <History className="h-5 w-5" aria-hidden />
          履歴
        </h2>
        {history.length === 0 && <p className="text-xs text-muted-foreground">まだありません。</p>}
        <ul className="flex flex-col gap-2 text-xs">
          {history.map(({ p, c }) =>
            c ? (
              <li key={`c-${c.id}`} className="border-b border-border/60 pb-1">
                <span className="mr-1 rounded-full bg-bean px-2 text-white">確定</span>
                <span className="font-medium">{Number(c.month.slice(5))}月（{storeName(c.storeId)}）</span>
                <div className="text-muted-foreground">
                  {c.confirmedBy}（{c.confirmedAt.toLocaleString('ja-JP')}）
                </div>
              </li>
            ) : (
            <li key={p!.id} className="border-b border-border/60 pb-1">
              <span className={`mr-1 rounded-full px-2 ${p!.status === 'rejected' ? 'bg-short-soft' : 'bg-ok-soft'}`}>{STATUS[p!.status]}</span>
              <span className="font-medium">{p!.title}</span>
              <div className="text-muted-foreground">
                {p!.authorName}
                {p!.deciderName && p!.status !== 'confirmed' ? ` → ${p!.deciderName}` : ''}
                {p!.decidedAt ? `（${p!.decidedAt.toLocaleString('ja-JP')}）` : ''}
                {p!.comment ? `：「${p!.comment}」` : ''}
              </div>
            </li>
            ),
          )}
        </ul>
      </section>
    </div>
  );
}

function PendingItem({
  p,
  actor,
  canDecideIt,
  isMine,
  previewing,
  setPreview,
  nameOf,
  storeName,
  busy,
  onDecide,
  onWithdraw,
}: {
  p: ProposalView;
  actor: Actor;
  canDecideIt: boolean;
  isMine: boolean;
  previewing: boolean;
  setPreview: (id: string | null) => void;
  nameOf: (id: string) => string;
  storeName: (id: string) => string;
  busy: boolean;
  onDecide: (approve: boolean, comment?: string) => void;
  onWithdraw: () => void;
}) {
  const [comment, setComment] = useState('');
  return (
    <li className={`rounded-2xl border p-3 ${previewing ? 'border-support bg-support-soft' : 'border-border bg-cream'}`}>
      {canDecideIt && (
        <span className="mb-1 inline-block rounded-full bg-support px-2 text-[11px] font-semibold text-white">あなたの判断待ち</span>
      )}
      <div className="font-medium">{p.title}</div>
      <div className="text-xs text-muted-foreground">
        {p.authorName}（{storeName(p.storeId)}）・{p.createdAt.toLocaleString('ja-JP')}
      </div>
      <EditList edits={p.edits} nameOf={nameOf} storeName={storeName} />
      <div className="mt-2 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setPreview(previewing ? null : p.id)}
          className="rounded-full border border-border bg-card px-3 py-1 text-xs hover:bg-muted"
        >
          {previewing ? '確認をやめる' : '画面で確認'}
        </button>
        {isMine && !actor.demo && (
          <button type="button" disabled={busy} onClick={onWithdraw} className="rounded-full border border-border bg-card px-3 py-1 text-xs">
            取り下げる
          </button>
        )}
      </div>
      {canDecideIt && (
        <div className="mt-2">
          <input
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder="コメント（差し戻しの理由など）"
            maxLength={400}
            aria-label="コメント"
            className="w-full rounded-xl border border-input bg-card px-3 py-1 text-xs"
          />
          <div className="mt-1 flex gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => onDecide(true, comment)}
              className="rounded-full bg-primary px-4 py-1 text-xs font-semibold text-primary-foreground shadow-sm disabled:opacity-50"
            >
              承認する
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => onDecide(false, comment)}
              className="rounded-full border border-destructive px-4 py-1 text-xs text-destructive disabled:opacity-50"
            >
              差し戻す
            </button>
          </div>
        </div>
      )}
    </li>
  );
}

function EditList({ edits, nameOf, storeName }: { edits: Edit[]; nameOf: (id: string) => string; storeName: (id: string) => string }) {
  return (
    <ul className="mt-1 flex flex-col gap-0.5 text-xs" aria-label="変更の明細">
      {edits.map((e, i) => (
        <li key={i} className="tabular-nums">
          <span className="text-muted-foreground">{dayLabel(e.date)}</span> {nameOf(e.staffId)}：{describe(e, storeName)}
          {e.reason && <span className="ml-1 rounded-full bg-short-soft px-1.5 text-short-strong">希望外：{e.reason}</span>}
        </li>
      ))}
    </ul>
  );
}

const editKey = (e: Edit) => `${e.op}|${e.shiftId ?? ''}|${e.staffId}|${e.date}|${e.to?.startMin ?? ''}|${e.to?.endMin ?? ''}`;

function describe(e: Edit, storeName: (id: string) => string): string {
  const sp = (s?: { startMin: number; endMin: number }) => (s ? `${fmtMin(s.startMin)}–${fmtMin(s.endMin)}` : '');
  if (e.op === 'add') return `追加 ${storeName(e.storeId)} ${sp(e.to)}`;
  if (e.op === 'delete') return `削除 ${sp(e.from)}`;
  return `${sp(e.from)} → ${storeName(e.storeId)} ${sp(e.to)}`;
}

function defaultTitle(edits: Edit[], storeName: (id: string) => string): string {
  const stores = [...new Set(edits.map((e) => storeName(e.storeId)))].join('・');
  return `${stores}のシフト調整（${edits.length} 件）`;
}

function approverHint(
  actor: Actor,
  edits: Edit[],
  homeOf: (id: string) => string | undefined,
  storeName: (id: string) => string,
): string {
  const others = [...storesInvolved(edits, homeOf)].filter((s) => s !== actor.storeId);
  if (actor.role === '店長' && others.length)
    return `よその店（${others.map(storeName).join('・')}）の人や店に関わるため、その店の店長かエリアマネージャーの承認が要ります。`;
  return '店長・エリアマネージャーの承認が要ります。';
}
