import { dayLabel, type GapSummary } from './model';
import { monthDates } from './periods';

const HEAD = ['月', '火', '水', '木', '金', '土', '日'];

/**
 * 1 か月のカレンダー（月曜始まり）。各日に、その店の不足（ラズベリー）・余り（ミント）を出す。
 * 日を押すと、その日の画面（カップ＋シフトの棒）に切り替わる。
 */
export function MonthCalendar({
  month,
  storeId,
  matrix,
  selected,
  onPick,
}: {
  month: string;
  storeId: string;
  /** `${storeId}|${date}` → その日の過不足（下書きを重ねた計画で） */
  matrix: Map<string, GapSummary>;
  selected: string | null;
  onPick: (date: string) => void;
}) {
  const days = monthDates(month);
  const lead = (new Date(`${days[0]}T00:00:00Z`).getUTCDay() + 6) % 7;
  return (
    <div className="mt-3" aria-label={`${Number(month.slice(5))}月のカレンダー`} role="group">
      <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-medium text-muted-foreground">
        {HEAD.map((h, i) => (
          <span key={h} className={i >= 5 ? 'text-support' : ''}>{h}</span>
        ))}
      </div>
      <div className="mt-1 grid grid-cols-7 gap-1">
        {Array.from({ length: lead }, (_, i) => <span key={`e${i}`} />)}
        {days.map((d) => {
          const g = matrix.get(`${storeId}|${d}`);
          const sel = d === selected;
          const net = g ? g.overHours - g.shortHours : 0;
          const badge = !g || (g.shortHours === 0 && g.overHours === 0) ? '' : g.shortHours > 0 ? `不足 ${fmtN(g.shortHours)}` : net > 2 ? `余り ${fmtN(g.overHours)}` : 'ちょうど';
          return (
            <button
              key={d}
              type="button"
              aria-pressed={sel}
              aria-label={`${dayLabel(d)}${badge ? ` ${badge}` : ''}`}
              onClick={() => onPick(d)}
              className={`flex min-h-12 flex-col items-center rounded-2xl px-1 py-1 text-xs transition ${
                sel ? 'bg-primary text-primary-foreground shadow' : 'bg-muted hover:bg-secondary'
              }`}
            >
              <span className="font-semibold">{Number(d.slice(8))}</span>
              {badge && (
                <span
                  className={`mt-0.5 rounded-full px-1.5 text-[11px] font-bold tabular-nums ${
                    sel ? 'bg-white/20' : g!.shortHours >= 10 ? 'bg-short text-white' : g!.shortHours > 0 ? 'bg-short-soft text-short-strong' : net > 2 ? 'bg-over-soft text-over-strong' : 'bg-ok-soft'
                  }`}
                >
                  {badge}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

const fmtN = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
