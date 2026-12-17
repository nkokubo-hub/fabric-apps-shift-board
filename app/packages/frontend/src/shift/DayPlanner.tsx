import { useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { Handshake, Plus, TriangleAlert } from './icons';
import type { StaffRecord, StoreRecord } from '@rayfin-app/shared';

import { clampSpan, fmtMin, hoursOf, newKey, type HourGap, type Plan, type ShiftItem } from './model';
import { monthOf } from './periods';
import { RuleEditor } from './RuleEditor';
import { checkShift, type Rule } from './rules';
import { MARK_LABEL, matchPattern, shortName, type Mark, type Pattern, type WishLookup } from './wishes';

/**
 * 1 日の計画画面。上の「カップ（時間帯ごとの必要人数と配置）」と、下の「シフトの横棒」が
 * 同じ時間軸に並ぶので、棒を動かすと真上のカップがその場で変わる。
 *
 * 棒の操作：ドラッグで移動すると、その店の型（早番・中番・遅番）に吸い付く（Alt を押しながらだと 30 分単位）。
 * 両端をドラッグで伸縮（30 分単位。型から外れた「変則」になる）。マウス・タッチ・ペン。
 * キーボード：←→ で前後の型へ、Shift+←→ で終わりを伸縮、Alt+←→ で始まりを伸縮、Delete で削除、Enter で詳細。
 */

const LABEL_W = 'w-48 shrink-0';

interface Props {
  store: StoreRecord;
  date: string;
  gaps: HourGap[];
  gapsBefore: HourGap[];
  shifts: ShiftItem[];
  official: Plan;
  staffById: Map<string, StaffRecord>;
  storeName: (id: string) => string;
  editable: boolean;
  onPut: (s: ShiftItem, record?: boolean) => void;
  onRemove: (key: string) => void;
  ruleOf: (staffId: string) => Rule | undefined;
  canEditRule: (staffId: string) => boolean;
  actorEmail: string | null;
  onRuleSaved: () => Promise<void>;
  /** この店のシフトの型（無ければ 30 分単位だけ） */
  patterns: Pattern[];
  wish: WishLookup;
}

export function DayPlanner(props: Props) {
  const { store, date, gaps, gapsBefore, shifts, official, staffById, storeName, editable } = props;
  const [selected, setSelected] = useState<string | null>(null);
  const [ruleOpen, setRuleOpen] = useState<string | null>(null);
  const open = store.openMin;
  const close = store.closeMin;
  const span = close - open;
  const pct = (m: number) => `${((Math.min(Math.max(m, open), close) - open) / span) * 100}%`;

  const hours: number[] = [];
  for (let h = Math.ceil(open / 60); h * 60 < close; h++) hours.push(h);

  const here = shifts.filter((s) => s.storeId === store.id && s.date === date);
  const staffIds = [...new Set(here.map((s) => s.staffId))].sort((a, b) => {
    const sa = here.find((s) => s.staffId === a)!;
    const sb = here.find((s) => s.staffId === b)!;
    return sa.startMin - sb.startMin || a.localeCompare(b);
  });
  const workingToday = new Set(shifts.filter((s) => s.date === date).map((s) => s.staffId));
  const off = [...staffById.values()].filter((p) => p.homeStoreId === store.id && !workingToday.has(p.id));
  const lentOut = shifts.filter((s) => s.date === date && s.storeId !== store.id && staffById.get(s.staffId)?.homeStoreId === store.id);

  const add = (staffId: string) => {
    const p = props.wish.bestPattern(staffId, store.id, date);
    const span = p ? { startMin: p.startMin, endMin: p.endMin } : clampSpan(open + 60, open + 300, open, close);
    const s: ShiftItem = { key: newKey(), staffId, storeId: store.id, date, ...span };
    props.onPut(s);
    setSelected(s.key);
  };

  return (
    <div className="text-sm">
      {/* 時刻の目盛り */}
      <div className="flex items-end gap-2 pb-1 text-[11px] text-muted-foreground">
        <span className={LABEL_W} />
        <div className="relative h-4 flex-1">
          {hours.map((h) => (
            <span key={h} className="absolute -translate-x-1/2 tabular-nums" style={{ left: pct(h * 60) }}>
              {h}
            </span>
          ))}
        </div>
      </div>

      {/* カップ（必要人数と配置） */}
      <div className="flex items-end gap-2">
        <div className={`${LABEL_W} pb-6 text-[11px] leading-tight text-muted-foreground`}>
          カップ＝必要人数
          <br />
          中身＝配置人数
        </div>
        <CupRow gaps={gaps} before={gapsBefore} open={open} close={close} />
      </div>

      {/* シフトの横棒 */}
      <ul aria-label="この日のシフト" className="mt-2 flex flex-col gap-1">
        {staffIds.map((sid) => {
          const p = staffById.get(sid);
          const mine = here.filter((s) => s.staffId === sid);
          const support = !!p && p.homeStoreId !== store.id;
          return (
            <li key={sid}>
              <div className="flex items-center gap-2">
                <div className={`${LABEL_W} flex min-w-0 items-center gap-1.5`}>
                  <Avatar name={p?.name ?? sid} support={support} />
                  <div className="min-w-0 leading-tight">
                    {props.canEditRule(sid) ? (
                      <button
                        type="button"
                        onClick={() => setRuleOpen(ruleOpen === sid ? null : sid)}
                        aria-expanded={ruleOpen === sid}
                        title="勤務条件を見る・直す"
                        className="block max-w-full truncate text-left font-medium underline decoration-dotted underline-offset-2"
                      >
                        {p?.name ?? sid}
                      </button>
                    ) : (
                      <div className="truncate font-medium">{p?.name ?? sid}</div>
                    )}
                    <div className="truncate text-[11px] text-muted-foreground">
                      {support ? (
                        <span className="inline-flex items-center gap-0.5 text-support">
                          <Handshake className="h-3 w-3" aria-hidden />
                          {storeName(p!.homeStoreId)}から応援
                        </span>
                      ) : (
                        <>
                          {shortType(p?.employmentType)}
                          {(props.ruleOf(sid)?.tags ?? []).slice(0, 2).map((t) => (
                            <span key={t} className="ml-1 rounded-full bg-over-soft px-1.5 text-[10px] text-over-strong">{t}</span>
                          ))}
                        </>
                      )}
                    </div>
                    <DayMarks marks={props.wish.dayMarks(sid, date)} submitted={props.wish.wishOf(sid, monthOf(date)).source === '提出'} />
                  </div>
                </div>
                <Track open={open} close={close} hours={hours} pct={pct}>
                  {mine.map((s) => (
                    <Bar
                      key={s.key}
                      shift={s}
                      original={official[s.key]}
                      name={p?.name ?? sid}
                      support={support}
                      rule={props.ruleOf(s.staffId)}
                      patterns={props.patterns}
                      wish={props.wish.markOfShift(s)}
                      open={open}
                      close={close}
                      pct={pct}
                      editable={editable}
                      selected={selected === s.key}
                      onSelect={() => setSelected(selected === s.key ? null : s.key)}
                      onPut={props.onPut}
                      onRemove={(k) => {
                        props.onRemove(k);
                        setSelected(null);
                      }}
                    />
                  ))}
                </Track>
              </div>
              {ruleOpen === sid && p && props.actorEmail && (
                <div className="ml-50 mt-1">
                  <RuleEditor
                    key={sid}
                    employeeCode={p.employeeCode}
                    name={p.name}
                    initial={props.ruleOf(sid)}
                    actorEmail={props.actorEmail}
                    onSaved={props.onRuleSaved}
                    onClose={() => setRuleOpen(null)}
                  />
                </div>
              )}
              {mine.map(
                (s) =>
                  selected === s.key && (
                    <ShiftEditor
                      key={s.key}
                      shift={s}
                      store={store}
                      original={official[s.key]}
                      editable={editable}
                      patterns={props.patterns}
                      markOf={(p) => props.wish.markOfShift({ ...s, startMin: p.startMin, endMin: p.endMin })?.mark}
                      onPut={props.onPut}
                      onRemove={(k) => {
                        props.onRemove(k);
                        setSelected(null);
                      }}
                    />
                  ),
              )}
            </li>
          );
        })}
        {staffIds.length === 0 && <li className="py-3 text-muted-foreground">この日のシフトはありません。</li>}
      </ul>

      {editable && (
        <p className="mt-2 text-[11px] text-muted-foreground">
          {props.patterns.length
            ? `棒をドラッグすると型（${props.patterns.map((p) => `${p.name} ${fmtMin(p.startMin)}–${fmtMin(p.endMin)}`).join('・')}）に吸い付きます。Alt を押しながらで 30 分単位、両端のドラッグで伸び縮み（変則）。名前の下は本人の希望（◯ 入れる・△ できれば避けたい・× 入れない）。Ctrl+Z で元に戻す。`
            : '棒をドラッグで移動、両端をドラッグで時間を伸び縮み（30 分単位）。キーボードは ←→・Shift+←→・Alt+←→・Delete。Ctrl+Z で元に戻す。'}
        </p>
      )}

      {lentOut.length > 0 && (
        <p className="mt-2 rounded-xl bg-support-soft px-3 py-1.5 text-xs">
          <Handshake className="mr-1 inline h-3.5 w-3.5 text-support" aria-hidden />
          よその店に応援に出ている所属スタッフ：
          {lentOut.map((s) => `${staffById.get(s.staffId)?.name}（${storeName(s.storeId)} ${fmtMin(s.startMin)}–${fmtMin(s.endMin)}）`).join('、')}
        </p>
      )}

      {editable && off.length > 0 && (
        <details className="mt-2">
          <summary className="cursor-pointer text-xs text-muted-foreground">
            この日おやすみの所属スタッフ（{off.length} 人）{props.patterns.length ? '：押すと希望に合う型で入ります' : ''}
          </summary>
          <div className="mt-1 flex flex-wrap gap-1">
            {off.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => add(p.id)}
                aria-label={`＋ ${p.name}`}
                className="inline-flex items-center gap-0.5 rounded-full border border-border bg-cream px-3 py-1 text-xs hover:bg-muted"
              >
                <Plus className="h-3 w-3" aria-hidden /> {p.name}
                {props.wish.dayMarks(p.id, date).length > 0 && (
                  <span className="ml-1 text-[10px] text-muted-foreground">
                    {props.wish.dayMarks(p.id, date).map((m) => `${shortName(m.name)}${MARK_LABEL[m.mark]}`).join(' ')}
                  </span>
                )}
              </button>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}

/** カップの列。時間帯ごとに、シフト表と同じ横位置に並ぶ。 */
function CupRow({ gaps, before, open, close }: { gaps: HourGap[]; before: HourGap[]; open: number; close: number }) {
  const max = Math.max(4, ...gaps.map((g) => Math.max(g.required, g.assigned)));
  const prev = new Map(before.map((g) => [g.hour, g]));
  const span = close - open;
  return (
    <div className="relative h-36 flex-1" role="img" aria-label="時間帯ごとの必要人数と配置人数">
      {gaps.map((g) => {
        const s = Math.max(open, g.hour * 60);
        const e = Math.min(close, g.hour * 60 + 60);
        return (
          <div
            key={g.hour}
            data-testid={`hour-${g.hour}`}
            className="absolute bottom-0 h-full"
            style={{ left: `${((s - open) / span) * 100}%`, width: `${((e - s) / span) * 100}%` }}
            title={`${g.hour}時台：必要 ${g.required} 人／配置 ${g.assigned} 人（見込み客数 ${g.expectedOrders.toFixed(1)} 件）`}
          >
            <Cup g={g} prev={prev.get(g.hour)} max={max} />
          </div>
        );
      })}
    </div>
  );
}

function Cup({ g, prev, max }: { g: HourGap; prev?: HourGap; max: number }) {
  const H = 132;
  const top = 18;
  const base = H - 4;
  const unit = (base - top) / (max + 0.5);
  const y = (v: number) => base - unit * v;
  const W = 40;
  const x = 6;
  const cw = 24;
  const short = g.gap < 0;
  const over = g.gap >= 1;
  const filled = Math.min(g.assigned, g.required);
  const brim = y(g.required);
  const cupH = base - brim;
  const changed = prev && prev.assigned !== g.assigned;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMax meet" className="h-full w-full" aria-hidden>
      {short && <rect x={x} y={brim} width={cw} height={y(filled) - brim} fill="var(--color-short)" opacity={0.45} />}
      <path d={cupPath(x, y(filled), cw, base - y(filled))} fill="var(--color-bean)" opacity={0.92} />
      {g.assigned > g.required && (
        <rect x={x - 1} y={y(g.assigned)} width={cw + 2} height={brim - y(g.assigned)} rx={7} fill="var(--color-over)" opacity={0.9} />
      )}
      <path d={cupPath(x, brim, cw, cupH)} fill="none" stroke="var(--color-foreground)" strokeWidth={1.4} />
      <path
        d={`M ${x + cw} ${brim + cupH * 0.25} q 7 0 7 ${cupH * 0.2} q 0 ${cupH * 0.2} -7 ${cupH * 0.2}`}
        fill="none"
        stroke="var(--color-foreground)"
        strokeWidth={1.4}
      />
      {changed && (
        <line x1={x - 3} x2={x + cw + 3} y1={y(prev!.assigned)} y2={y(prev!.assigned)} stroke="var(--color-foreground)" strokeOpacity={0.55} strokeWidth={1.4} strokeDasharray="2 2" />
      )}
      <text
        x={x + cw / 2}
        y={Math.min(brim, y(g.assigned)) - 5}
        textAnchor="middle"
        fontSize={10}
        fontWeight={700}
        fill={short ? 'var(--color-short-strong)' : over ? 'var(--color-over-strong)' : 'var(--color-muted-foreground)'}
      >
        {g.gap > 0 ? `+${fmt(g.gap)}` : g.gap < 0 ? `−${fmt(-g.gap)}` : '♡'}
      </text>
    </svg>
  );
}

function cupPath(x: number, yTop: number, w: number, h: number): string {
  if (h <= 0) return '';
  const r = Math.min(6, h);
  return `M ${x} ${yTop} L ${x + w} ${yTop} L ${x + w} ${yTop + h - r} Q ${x + w} ${yTop + h} ${x + w - r} ${yTop + h} L ${x + r} ${yTop + h} Q ${x} ${yTop + h} ${x} ${yTop + h - r} Z`;
}

const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

function Track({
  hours,
  pct,
  children,
}: {
  open: number;
  close: number;
  hours: number[];
  pct: (m: number) => string;
  children: React.ReactNode;
}) {
  return (
    <div className="relative h-9 flex-1 rounded-full bg-cream ring-1 ring-border" data-track>
      {hours.map((h) => (
        <span key={h} className="pointer-events-none absolute top-2 h-5 border-l border-dashed border-border" style={{ left: pct(h * 60) }} />
      ))}
      {children}
    </div>
  );
}

type DragMode = 'move' | 'start' | 'end';

/** ドラッグできるシフトの棒。 */
function Bar({
  shift,
  original,
  name,
  support,
  rule,
  patterns,
  wish,
  open,
  close,
  pct,
  editable,
  selected,
  onSelect,
  onPut,
  onRemove,
}: {
  shift: ShiftItem;
  original?: ShiftItem;
  name: string;
  support: boolean;
  rule?: Rule;
  patterns: Pattern[];
  wish?: { mark: Mark; source: '提出' | '推定' };
  open: number;
  close: number;
  pct: (m: number) => string;
  editable: boolean;
  selected: boolean;
  onSelect: () => void;
  onPut: (s: ShiftItem, record?: boolean) => void;
  onRemove: (key: string) => void;
}) {
  const drag = useRef<{ mode: DragMode; x: number; width: number; s: ShiftItem; moved: boolean } | null>(null);
  const [dragging, setDragging] = useState(false);
  const suppressClick = useRef(false);
  const changed = !original || original.startMin !== shift.startMin || original.endMin !== shift.endMin || original.storeId !== shift.storeId;
  const bad = checkShift(rule, shift);

  const put = (startMin: number, endMin: number, record: boolean) => {
    const next = clampSpan(startMin, endMin, open, close);
    if (next.startMin !== shift.startMin || next.endMin !== shift.endMin) onPut({ ...shift, ...next }, record);
  };
  // 型の時刻は開店前・閉店後にはみ出すことがある（準備・片付け）ので、営業時間に丸めない
  const putPattern = (p: Pattern, record: boolean) => {
    if (p.startMin !== shift.startMin || p.endMin !== shift.endMin) onPut({ ...shift, startMin: p.startMin, endMin: p.endMin }, record);
  };

  const onPointerDown = (e: ReactPointerEvent) => {
    if (!editable || e.button > 0) return;
    e.stopPropagation();
    const mode = ((e.currentTarget as HTMLElement).dataset.mode ?? 'move') as DragMode;
    const track = (e.currentTarget as HTMLElement).closest('[data-track]') as HTMLElement | null;
    drag.current = { mode, x: e.clientX, width: track?.getBoundingClientRect().width || 1, s: shift, moved: false };
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
  };
  const onPointerMove = (e: ReactPointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const deltaMin = Math.round((((e.clientX - d.x) / d.width) * (close - open)) / 30) * 30;
    if (deltaMin === 0 && !d.moved) return;
    const first = !d.moved;
    d.moved = true;
    setDragging(true);
    const len = d.s.endMin - d.s.startMin;
    if (d.mode === 'move') {
      if (patterns.length && !e.altKey) {
        // 型に吸い付く：動かした先の真ん中に一番近い型
        const mid = (d.s.startMin + d.s.endMin) / 2 + deltaMin;
        putPattern(nearestPattern(patterns, mid), first);
        return;
      }
      const s = Math.min(Math.max(d.s.startMin + deltaMin, open), close - len);
      put(s, s + len, first);
    } else if (d.mode === 'start') put(Math.min(d.s.startMin + deltaMin, d.s.endMin - 30), d.s.endMin, first);
    else put(d.s.startMin, Math.max(d.s.endMin + deltaMin, d.s.startMin + 30), first);
  };
  const onPointerUp = () => {
    const d = drag.current;
    drag.current = null;
    setDragging(false);
    // ドラッグした直後の click では詳細を開かない
    suppressClick.current = !!d?.moved;
  };
  const onClick = () => {
    if (suppressClick.current) {
      suppressClick.current = false;
      return;
    }
    onSelect();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onSelect();
      return;
    }
    if (!editable) return;
    const step = e.key === 'ArrowLeft' ? -30 : e.key === 'ArrowRight' ? 30 : 0;
    if (step) {
      e.preventDefault();
      if (e.shiftKey) put(shift.startMin, shift.endMin + step, true);
      else if (e.altKey) put(shift.startMin + step, shift.endMin, true);
      else if (patterns.length) {
        const sorted = [...patterns].sort((a, b) => a.startMin - b.startMin || a.endMin - b.endMin);
        const cur = sorted.findIndex((p) => p.startMin === shift.startMin && p.endMin === shift.endMin);
        const i = cur < 0 ? sorted.indexOf(nearestPattern(sorted, (shift.startMin + shift.endMin) / 2)) : cur + step / 30;
        putPattern(sorted[Math.min(Math.max(i, 0), sorted.length - 1)], true);
      } else {
        const len = shift.endMin - shift.startMin;
        const s = Math.min(Math.max(shift.startMin + step, open), close - len);
        put(s, s + len, true);
      }
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      onRemove(shift.key);
    }
  };

  const pat = patterns.length ? matchPattern(patterns, shift) : undefined;
  const typeLabel = patterns.length ? (pat ? pat.name : '変則') : '';
  const offWish = wish && wish.mark !== 'o' ? wish : undefined;
  const label = `${name} ${typeLabel ? `${typeLabel} ` : ''}${fmtMin(shift.startMin)}〜${fmtMin(shift.endMin)}${
    offWish ? `（希望${MARK_LABEL[offWish.mark]}${offWish.source === '推定' ? '・推定' : ''}）` : ''
  }${bad.length ? `（${bad[0].soft ? 'いつもと違う' : '条件外'}：${bad[0].message}）` : ''}`;
  const tip = [
    offWish && `本人の希望：${MARK_LABEL[offWish.mark]}${offWish.source === '推定' ? '（希望が未提出のため勤務条件からの推定）' : ''}`,
    bad.length && `${bad[0].soft ? 'いつもと違う（過去 8 週の目安）' : '勤務条件の外'}：${bad[0].message}`,
  ].filter(Boolean).join('\n');
  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={label}
      aria-expanded={selected}
      title={tip || undefined}
      data-mode="move"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onClick={onClick}
      onKeyDown={onKeyDown}
      className={`group absolute top-1 flex h-7 select-none items-center truncate rounded-full px-3 text-[11px] font-semibold text-white shadow-sm outline-none transition-[box-shadow,filter] focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 ${
        support ? 'bg-support' : 'bg-bean'
      } ${changed ? 'outline-2 outline-offset-2 outline-dashed outline-primary' : ''} ${
        bad.length ? (bad[0].soft ? 'ring-1 ring-muted-foreground/60 ring-offset-1' : 'ring-2 ring-short ring-offset-1') : ''
      } ${editable ? (dragging ? 'cursor-grabbing brightness-110' : 'cursor-grab hover:brightness-110') : 'cursor-pointer'}`}
      style={{ left: pct(shift.startMin), width: pct(open + Math.min(close, shift.endMin) - Math.max(open, shift.startMin)), touchAction: editable ? 'none' : 'auto' }}
    >
      {editable && (
        <span
          aria-hidden
          data-mode="start"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          className="absolute left-0 top-0 h-full w-3.5 cursor-ew-resize rounded-l-full bg-white/0 group-hover:bg-white/25 pointer-coarse:w-5"
        />
      )}
      {bad.length > 0 && !bad[0].soft && <TriangleAlert className="mr-0.5 h-3 w-3 shrink-0" aria-hidden />}
      {offWish && (
        <span
          className={`mr-1 shrink-0 rounded-full px-1.5 text-[10px] font-bold ${
            offWish.mark === 'x' && offWish.source === '提出' ? 'bg-short text-white' : 'bg-white/85 text-bean'
          }`}
        >
          {offWish.mark === 'x' ? '希望外' : '△'}
        </span>
      )}
      <span className="truncate">
        {typeLabel && <span className="mr-1">{typeLabel}</span>}
        {fmtMin(shift.startMin)}–{fmtMin(shift.endMin)}
      </span>
      {editable && (
        <span
          aria-hidden
          data-mode="end"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          className="absolute right-0 top-0 h-full w-3.5 cursor-ew-resize rounded-r-full bg-white/0 group-hover:bg-white/25 pointer-coarse:w-5"
        />
      )}
    </div>
  );
}

/** 選んだ棒の詳細（時刻を選ぶ・ずらす・元に戻す・消す）。 */
export function ShiftEditor({
  shift,
  store,
  original,
  editable,
  patterns = [],
  markOf,
  onPut,
  onRemove,
}: {
  shift: ShiftItem;
  store: StoreRecord;
  original?: ShiftItem;
  editable: boolean;
  patterns?: Pattern[];
  markOf?: (p: Pattern) => Mark | undefined;
  onPut: (s: ShiftItem, record?: boolean) => void;
  onRemove: (key: string) => void;
}) {
  const opts: number[] = [];
  for (let m = store.openMin; m <= store.closeMin; m += 30) opts.push(m);
  const set = (startMin: number, endMin: number) => onPut({ ...shift, ...clampSpan(startMin, endMin, store.openMin, store.closeMin) });
  const nudge = (d: number) => set(shift.startMin + d, shift.endMin + d);
  const btn = 'rounded-full border border-border bg-card px-3 py-1 hover:bg-muted';
  return (
    <div className="ml-50 mt-1 flex flex-wrap items-center gap-2 rounded-2xl border border-border bg-cream p-2 text-xs shadow-sm">
      {patterns.length > 0 && (
        <div role="group" aria-label="型" className="flex flex-wrap gap-1">
          {patterns.map((p) => {
            const on = p.startMin === shift.startMin && p.endMin === shift.endMin;
            const m = markOf?.(p);
            return (
              <button
                key={p.name}
                type="button"
                disabled={!editable}
                aria-pressed={on}
                onClick={() => onPut({ ...shift, startMin: p.startMin, endMin: p.endMin })}
                className={`rounded-full px-3 py-1 font-semibold ${on ? 'bg-bean text-white' : 'border border-border bg-card hover:bg-muted'}`}
              >
                {p.name} {fmtMin(p.startMin)}–{fmtMin(p.endMin)}
                {m && <span className={`ml-1 ${m === 'x' && !on ? 'text-short-strong' : ''}`}>{MARK_LABEL[m]}</span>}
              </button>
            );
          })}
        </div>
      )}
      <label className="flex items-center gap-1">
        開始
        <select aria-label="開始" disabled={!editable} value={shift.startMin} onChange={(e) => set(Number(e.target.value), shift.endMin)} className="rounded-full border border-input bg-card px-2 py-0.5">
          {opts.slice(0, -1).map((m) => <option key={m} value={m}>{fmtMin(m)}</option>)}
        </select>
      </label>
      <label className="flex items-center gap-1">
        終了
        <select aria-label="終了" disabled={!editable} value={shift.endMin} onChange={(e) => set(shift.startMin, Number(e.target.value))} className="rounded-full border border-input bg-card px-2 py-0.5">
          {opts.slice(1).map((m) => <option key={m} value={m}>{fmtMin(m)}</option>)}
        </select>
      </label>
      <span className="text-muted-foreground">{hoursOf(shift)} 時間</span>
      {editable && (
        <>
          <button type="button" onClick={() => nudge(-30)} className={btn}>← 30分前へ</button>
          <button type="button" onClick={() => nudge(30)} className={btn}>30分後へ →</button>
          {original && (original.startMin !== shift.startMin || original.endMin !== shift.endMin || original.storeId !== shift.storeId) && (
            <button type="button" onClick={() => onPut(original)} className={btn}>
              元に戻す（{fmtMin(original.startMin)}–{fmtMin(original.endMin)}）
            </button>
          )}
          <button type="button" onClick={() => onRemove(shift.key)} className="rounded-full border border-destructive px-3 py-1 text-destructive hover:bg-destructive/10">
            このシフトを消す
          </button>
        </>
      )}
    </div>
  );
}

function nearestPattern(patterns: Pattern[], mid: number): Pattern {
  return patterns.reduce((a, b) => (Math.abs((b.startMin + b.endMin) / 2 - mid) < Math.abs((a.startMin + a.endMin) / 2 - mid) ? b : a));
}

/** 名前の下に出す、その日の希望（早◯ 中△ 遅×）。推定なら薄く */
function DayMarks({ marks, submitted }: { marks: { name: string; mark: Mark }[]; submitted: boolean }) {
  if (!marks.length) return null;
  return (
    <div className={`truncate text-[10px] tabular-nums ${submitted ? '' : 'text-muted-foreground'}`} title={submitted ? '本人の希望' : '希望が未提出（勤務条件からの推定）'}>
      {submitted ? '希望 ' : '推定 '}
      {marks.map((m) => (
        <span key={m.name} className={`mr-1 ${m.mark === 'x' ? 'text-short-strong' : ''}`}>
          {shortName(m.name)}
          {MARK_LABEL[m.mark]}
        </span>
      ))}
    </div>
  );
}

const shortType = (t?: string) => (t === 'パート・アルバイト' ? 'パート' : t ?? '');

const AVATAR = ['#cdeef2', '#b6e5eb', '#dcf3f6', '#a9dfe6', '#ead9cf', '#dcc6b8'];

function Avatar({ name, support }: { name: string; support: boolean }) {
  const bg = support ? 'var(--color-support)' : AVATAR[[...name].reduce((a, c) => a + c.charCodeAt(0), 0) % AVATAR.length];
  return (
    <span
      aria-hidden
      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold"
      style={{ background: bg, color: support ? '#fff' : '#3d2a20' }}
    >
      {name.trim().charAt(0)}
    </span>
  );
}
