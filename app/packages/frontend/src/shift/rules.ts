import { dayLabel, fmtMin, hoursOf, type ShiftItem } from './model';
import { weekStart } from './periods';

/**
 * 勤務条件と申請の締切（画面にも DB にも依存しない）。
 */

export const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土'] as const;
/** よく使うタグ。自由に足せる */
export const TAG_PRESETS = ['子育て中', '学生', '平日のみ', '土日のみ', '夕方から', '15時まで', 'Wワーク', '扶養内'] as const;

export type Window = [number, number] | null;

export interface Rule {
  /** 曜日（0=日〜6=土）ごとの勤務できる時間帯。null は勤務不可 */
  windows: Window[];
  maxWeeklyMinutes?: number;
  tags: string[];
  note?: string;
  source: '推定' | '設定';
}

export const ANYTIME: Window[] = Array.from({ length: 7 }, () => [0, 24 * 60] as [number, number]);

export function parseWindows(json: string | undefined): Window[] {
  try {
    const v = JSON.parse(json ?? '');
    if (Array.isArray(v) && v.length === 7)
      return v.map((w) => (Array.isArray(w) && w.length === 2 && Number.isFinite(w[0]) && Number.isFinite(w[1]) ? [w[0], w[1]] : null));
  } catch {
    /* 壊れていたら制限なしとして扱う */
  }
  return ANYTIME;
}

export const weekdayOf = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();

export interface Violation {
  staffId: string;
  date?: string;
  kind: 'day' | 'time' | 'weekly';
  message: string;
  /** 推定（過去の勤務からの目安）の条件に対するもの。「いつもと違う」程度の注意 */
  soft: boolean;
}

/** 1 本のシフトが勤務条件に合っているか。 */
export function checkShift(rule: Rule | undefined, s: ShiftItem, name = ''): Violation[] {
  if (!rule) return [];
  const wd = weekdayOf(s.date);
  const w = rule.windows[wd];
  const who = name ? `${name}さん ` : '';
  const soft = rule.source === '推定';
  if (w === null)
    return [{
      staffId: s.staffId, date: s.date, kind: 'day', soft,
      message: soft ? `${who}いつもは${WEEKDAYS[wd]}曜に入っていない` : `${who}${WEEKDAYS[wd]}曜は勤務できない`,
    }];
  if (s.startMin < w[0] || s.endMin > w[1])
    return [{
      staffId: s.staffId, date: s.date, kind: 'time', soft,
      message: soft
        ? `${who}いつもの${WEEKDAYS[wd]}曜は ${fmtMin(w[0])}〜${fmtMin(w[1])}`
        : `${who}${WEEKDAYS[wd]}曜は ${fmtMin(w[0])}〜${fmtMin(w[1])} まで`,
    }];
  return [];
}

/** 計画（週）全体の条件違反。only で対象の人を絞れる。 */
export function ruleViolations(
  shifts: ShiftItem[],
  ruleOf: (staffId: string) => Rule | undefined,
  nameOf: (staffId: string) => string = () => '',
  only?: (staffId: string) => boolean,
): Violation[] {
  const out: Violation[] = [];
  const weekly = new Map<string, number>();
  for (const s of shifts) {
    if (only && !only(s.staffId)) continue;
    out.push(...checkShift(ruleOf(s.staffId), s, nameOf(s.staffId)));
    const k = `${s.staffId}|${weekStart(s.date)}`;
    weekly.set(k, (weekly.get(k) ?? 0) + hoursOf(s) * 60);
  }
  for (const [k, min] of weekly) {
    const [staffId, week] = k.split('|');
    const max = ruleOf(staffId)?.maxWeeklyMinutes;
    if (max !== undefined && min > max)
      out.push({
        staffId, kind: 'weekly', soft: ruleOf(staffId)?.source === '推定',
        message: `${nameOf(staffId) ? `${nameOf(staffId)}さん ` : ''}${dayLabel(week)}〜の週 ${min / 60} 時間（${ruleOf(staffId)?.source === '推定' ? 'いつもは最大' : '上限'} ${max / 60} 時間）`,
      });
  }
  return out;
}

/** 申請の締切。asOf（今日）から days 日後より前の日付は、スタッフからは申請できない。 */
export function requestCutoff(asOf: string, days: number): string {
  const d = new Date(`${asOf}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export const isBeforeCutoff = (date: string, cutoff: string) => date < cutoff;

export function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
