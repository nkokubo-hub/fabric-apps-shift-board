/* eslint-disable react-refresh/only-export-components -- アイコン部品を make() で量産するため */
import type { ReactNode, SVGProps } from 'react';

/**
 * アプリ用の小さなアイコンセット。
 * 線は文字色（currentColor）、面はミント・ラズベリー・ミルクの淡い色で塗る 2 トーン。
 * 角を丸く、線を太めにして、やわらかい印象にしている。
 */
const MINT = '#86d6df';
const RASP = '#f6a5ba';
const MILK = '#f0c993';
const RASP_STRONG = '#ec7a97';
const MINT_STRONG = '#1d8796';

type P = SVGProps<SVGSVGElement>;

function make(body: ReactNode) {
  return function Icon({ className = 'h-4 w-4', ...rest }: P) {
    return (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden
        className={`shrink-0 ${className}`}
        {...rest}
      >
        {body}
      </svg>
    );
  };
}

const heart = (x: number, y: number, s: number, fill: string) => (
  <path
    transform={`translate(${x} ${y}) scale(${s})`}
    d="M0 4.6S-4 2.3-4 -.4A2 2 0 0 1 0 -1.6 2 2 0 0 1 4 -.4C4 2.3 0 4.6 0 4.6z"
    fill={fill}
    strokeWidth={2 / s}
  />
);

export const CalendarHeart = make(
  <>
    <rect x="3" y="5" width="18" height="16" rx="4" fill={MINT} />
    <path d="M3 10h18M8 3v4M16 3v4" />
    {heart(12, 14.5, 0.75, RASP_STRONG)}
  </>,
);

export const Calendar = make(
  <>
    <rect x="3" y="5" width="18" height="16" rx="4" fill={MINT} />
    <path d="M3 10h18M8 3v4M16 3v4" />
    <circle cx="8.5" cy="14.5" r=".6" fill="currentColor" />
    <circle cx="12" cy="14.5" r=".6" fill="currentColor" />
    <circle cx="15.5" cy="14.5" r=".6" fill="currentColor" />
  </>,
);

export const CalendarPlus = make(
  <>
    <rect x="3" y="5" width="18" height="16" rx="4" fill={MINT} stroke="currentColor" />
    <path d="M3 10h18M8 3v4M16 3v4" />
    <path d="M12 12.5v5M9.5 15h5" stroke={MINT_STRONG} />
  </>,
);

export const Lock = make(
  <>
    <rect x="5" y="11" width="14" height="10" rx="3.5" fill={MILK} />
    <path d="M8.5 11V8a3.5 3.5 0 0 1 7 0v3" />
    <circle cx="12" cy="16" r="1" fill="currentColor" />
  </>,
);

export const Send = make(
  <>
    <path d="M3.5 11.5 20.5 4l-6.8 16.5-2.8-6.6z" fill={MINT} />
    <path d="M10.9 13.9 20.5 4" />
  </>,
);

export const SlidersHorizontal = make(
  <>
    <rect x="5" y="4.5" width="14" height="16.5" rx="3" fill={MILK} />
    <rect x="9" y="2.5" width="6" height="4" rx="1.6" fill="#fff" />
    <path d="M9 11h6M9 15h4" />
  </>,
);

export const Bell = make(
  <>
    <path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15z" fill={MILK} />
    <path d="M10 21a2 2 0 0 0 4 0M12 3v2" />
  </>,
);

export const Coins = make(
  <>
    <circle cx="12" cy="12" r="8.5" fill={MILK} />
    <path d="M9 7.5l3 4 3-4M12 11.5V17M9.5 12.5h5M9.5 15h5" />
  </>,
);

export const UserRoundMinus = make(
  <>
    <circle cx="10" cy="8" r="3.5" fill={MINT} />
    <path d="M3.5 20a6.5 6.5 0 0 1 13 0z" fill={MINT} />
    <circle cx="18.5" cy="8.5" r="3.5" fill={RASP_STRONG} stroke="none" />
    <path d="M17 8.5h3" stroke="#fff" />
  </>,
);

export const UserRoundPlus = make(
  <>
    <circle cx="10" cy="8" r="3.5" fill={MINT} />
    <path d="M3.5 20a6.5 6.5 0 0 1 13 0z" fill={MINT} />
    <circle cx="18.5" cy="8.5" r="3.5" fill={MINT_STRONG} stroke="none" />
    <path d="M17 8.5h3M18.5 7v3" stroke="#fff" />
  </>,
);

/** 応援（ふたり＋ハート） */
export const Handshake = make(
  <>
    <circle cx="7.5" cy="10" r="2.8" fill={MINT} />
    <circle cx="16.5" cy="10" r="2.8" fill={MILK} />
    <path d="M2.5 20.5a5 5 0 0 1 10 0z" fill={MINT} />
    <path d="M11.5 20.5a5 5 0 0 1 10 0z" fill={MILK} />
    {heart(12, 4.2, 0.6, RASP_STRONG)}
  </>,
);

export const Undo2 = make(<path d="M9 6.5 4.5 11 9 15.5M4.5 11H14a5 5 0 0 1 0 10h-2" />);
export const Redo2 = make(<path d="M15 6.5l4.5 4.5-4.5 4.5M19.5 11H10a5 5 0 0 0 0 10h2" />);

export const Clock = make(
  <>
    <circle cx="12" cy="12" r="8.5" fill={MINT} />
    <path d="M12 7.5V12l3 2" />
  </>,
);
export const History = Clock;

export const Inbox = make(
  <>
    <path d="M3.5 13 6 5.5h12l2.5 7.5v4.5A2.5 2.5 0 0 1 18 20H6a2.5 2.5 0 0 1-2.5-2.5z" fill={MILK} />
    <path d="M3.5 13H8l1.5 2.5h5L16 13h4.5" />
  </>,
);

export const PencilLine = make(
  <>
    <path d="M15.5 4.5l4 4L9 19l-5 1 1-5z" fill={MINT} />
    <path d="M13.5 6.5l4 4" />
  </>,
);

export const Plus = make(<path d="M12 6v12M6 12h12" />);

export const TriangleAlert = make(
  <>
    <path d="M10.3 4.5a2 2 0 0 1 3.4 0l7 12.2a2 2 0 0 1-1.7 3H5a2 2 0 0 1-1.7-3z" fill={RASP} />
    <path d="M12 9.5v4" />
    <circle cx="12" cy="16.6" r=".5" fill="currentColor" />
  </>,
);

export const Save = make(<path d="M5 12.5l4.5 4.5L19 7.5" />);
export const X = make(<path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />);
export const ChevronDown = make(<path d="M6 9l6 6 6-6" />);

/** お休み */
export const Moon = make(
  <>
    <path d="M19.5 14.5A7.5 7.5 0 1 1 9.5 4.5a9 9 0 0 0 10 10z" fill={MILK} />
    <path d="M17 3.5v3M15.5 5h3" />
  </>,
);

/** この日も入れます */
export const Sparkle = make(
  <>
    <path d="M11 3c.8 4.2 2.8 6.2 7 7-4.2.8-6.2 2.8-7 7-.8-4.2-2.8-6.2-7-7 4.2-.8 6.2-2.8 7-7z" fill={MINT} />
    <path d="M19 15.5v4.5M16.8 17.8h4.4" />
  </>,
);

/** お店 */
export const Shop = make(
  <>
    <path d="M5 11.5V20h14v-8.5" fill="#fff" />
    <path
      d="M5 4.5h14l1.5 5a2.1 2.1 0 0 1-4.2 0 2.1 2.1 0 0 1-4.3 0 2.1 2.1 0 0 1-4.3 0 2.1 2.1 0 0 1-4.2 0z"
      fill={MINT}
    />
    <path d="M10 20v-4.5h4V20" />
  </>,
);

/** スタッフ */
export const Staff = make(
  <>
    <circle cx="12" cy="7.5" r="3.5" fill={MILK} />
    <path d="M5 20.5a7 7 0 0 1 14 0z" fill={MINT} />
    {heart(12, 16.3, 0.55, RASP_STRONG)}
  </>,
);

export const Heart = make(heart(12, 12.5, 1.6, RASP));
