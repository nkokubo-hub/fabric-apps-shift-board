import type { StoreRecord } from '@rayfin-app/shared';

import { dayLabel, type GapSummary } from './model';


/**
 * 全店 × 計画週の過不足。不足の人時が多いほど赤く、余りが多いほど青い。
 * 下書きも反映済みの計画で描くので、応援を入れると両方の店の色が同時に変わる。
 */
export function StoreDayGrid({
  stores,
  dates,
  matrix,
  selected,
  onSelect,
}: {
  stores: StoreRecord[];
  dates: string[];
  matrix: Map<string, GapSummary>;
  selected: { storeId: string | null; date: string | null };
  onSelect: (storeId: string, date: string) => void;
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-separate border-spacing-0.5 text-xs" aria-label="全店の過不足">
        <thead>
          <tr>
            <th className="sticky left-0 bg-card px-2 text-left font-medium text-muted-foreground">店舗</th>
            {dates.map((d) => (
              <th key={d} className={`px-1 font-medium ${isWeekend(d) ? 'text-support' : 'text-muted-foreground'}`}>
                {dayLabel(d)}
              </th>
            ))}
            <th className="px-1 font-medium text-muted-foreground">週計</th>
          </tr>
        </thead>
        <tbody>
          {stores.map((s) => {
            let wkShort = 0, wkOver = 0;
            return (
              <tr key={s.id}>
                <th scope="row" className="sticky left-0 whitespace-nowrap bg-card px-2 text-left font-normal">
                  {s.name}
                </th>
                {dates.map((d) => {
                  const g = matrix.get(`${s.id}|${d}`) ?? { shortHours: 0, overHours: 0, shortSlots: 0 };
                  wkShort += g.shortHours;
                  wkOver += g.overHours;
                  const isSel = selected.storeId === s.id && selected.date === d;
                  return (
                    <td key={d} className="p-0">
                      <button
                        type="button"
                        onClick={() => onSelect(s.id, d)}
                        aria-label={`${s.name} ${dayLabel(d)} 不足 ${g.shortHours} 人時 余り ${g.overHours} 人時`}
                        aria-pressed={isSel}
                        className={`h-7 w-full min-w-14 rounded-full px-1 tabular-nums transition hover:scale-[1.04] ${cellColor(g)} ${isSel ? 'ring-2 ring-primary ring-offset-1 ring-offset-card' : ''}`}
                      >
                        {g.shortHours > 0 ? `−${n(g.shortHours)}` : ''}
                        {g.shortHours > 0 && g.overHours > 0 ? ' / ' : ''}
                        {g.overHours > 0 ? `+${n(g.overHours)}` : ''}
                        {g.shortHours === 0 && g.overHours === 0 ? '±0' : ''}
                      </button>
                    </td>
                  );
                })}
                <td className="px-1 text-center tabular-nums text-muted-foreground">
                  <span className="text-short-strong">−{n(wkShort)}</span> / <span className="text-over-strong">+{n(wkOver)}</span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="mt-1 text-[11px] text-muted-foreground">
        ラズベリー色は人が足りない日、ミントブルーは余っている日、ミルク色はちょうどいい日。数字は 不足（−）/ 余り（+）ののべ時間。クリックでその店・日を開きます。
      </p>
    </div>
  );
}

const n = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(1));

function cellColor(g: GapSummary) {
  const net = g.overHours - g.shortHours;
  if (net <= -20) return 'bg-short text-white';
  if (net <= -10) return 'bg-short/60';
  if (net < -2) return 'bg-short-soft';
  if (net >= 20) return 'bg-over text-white';
  if (net >= 10) return 'bg-over/60';
  if (net > 2) return 'bg-over-soft';
  return 'bg-ok-soft';
}

const isWeekend = (d: string) => [0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay());
