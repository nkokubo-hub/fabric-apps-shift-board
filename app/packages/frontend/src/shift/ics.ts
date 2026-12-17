import type { ShiftItem } from './model';

/**
 * 確定シフトを iCalendar（.ics）にする。Google カレンダー・iPhone・Outlook に取り込める。
 *
 * - 時刻は日本時間（Asia/Tokyo、夏時間なし）
 * - UID はシフトごとに固定（同じシフトをもう一度取り込んだとき、アプリ側で同じ予定と分かるように）
 * - 行は CRLF、75 バイトを超える行は RFC 5545 のとおり折り返す
 */
export function buildIcs(args: {
  shifts: ShiftItem[];
  storeName: (storeId: string) => string;
  staffName: string;
  now?: Date;
}): string {
  const { shifts, storeName, staffName, now = new Date() } = args;
  const stamp = utcStamp(now);
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Contoso Coffee//Shift Board//JA',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${esc(`${staffName}さんのシフト`)}`,
    'X-WR-TIMEZONE:Asia/Tokyo',
    'BEGIN:VTIMEZONE',
    'TZID:Asia/Tokyo',
    'BEGIN:STANDARD',
    'DTSTART:19700101T000000',
    'TZOFFSETFROM:+0900',
    'TZOFFSETTO:+0900',
    'TZNAME:JST',
    'END:STANDARD',
    'END:VTIMEZONE',
  ];
  for (const s of [...shifts].sort((a, b) => a.date.localeCompare(b.date) || a.startMin - b.startMin)) {
    const store = storeName(s.storeId);
    lines.push(
      'BEGIN:VEVENT',
      `UID:${uid(s)}`,
      `DTSTAMP:${stamp}`,
      `DTSTART;TZID=Asia/Tokyo:${local(s.date, s.startMin)}`,
      `DTEND;TZID=Asia/Tokyo:${local(s.date, s.endMin)}`,
      `SUMMARY:${esc(`シフト（${store}）`)}`,
      `LOCATION:${esc(store)}`,
      `DESCRIPTION:${esc('Contoso Coffee シフト調整ボードの確定シフトです。変更があったときは、もう一度取り込んでください。')}`,
      'TRANSP:OPAQUE',
      'END:VEVENT',
    );
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}

/** シフトの UID。key（Shift の id）と日付から作る。 */
const uid = (s: ShiftItem) => `${s.key.replace(/[^A-Za-z0-9-]/g, '')}-${s.date.replace(/-/g, '')}@shift-board.contoso-coffee`;

const pad = (n: number) => String(n).padStart(2, '0');

/** 'YYYY-MM-DD' と 0 時からの分 → 'YYYYMMDDTHHMMSS'（24:00 以降は翌日にくり上げ） */
export function local(date: string, min: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCMinutes(min);
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}00`;
}

const utcStamp = (d: Date) =>
  `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;

/** テキストのエスケープ（\ ; , 改行） */
const esc = (t: string) => t.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');

const enc = new TextEncoder();

/** 75 バイトを超える行を折り返す（文字の途中では切らない）。 */
export function fold(line: string): string {
  if (enc.encode(line).length <= 75) return line;
  const parts: string[] = [];
  let cur = '';
  let bytes = 0;
  let limit = 75;
  for (const ch of line) {
    const b = enc.encode(ch).length;
    if (bytes + b > limit) {
      parts.push(cur);
      cur = '';
      bytes = 0;
      limit = 74; // 続きの行は先頭の空白 1 バイトぶん短く
    }
    cur += ch;
    bytes += b;
  }
  parts.push(cur);
  return parts.join('\r\n ');
}

/** ブラウザでファイルとしてダウンロードさせる。 */
export function downloadIcs(text: string, filename: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/calendar;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
