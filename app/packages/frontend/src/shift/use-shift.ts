import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { useAuth } from '@/hooks/auth.context';

import { loadStore, type Store } from './db';
import { diffEdits, overlay, type Draft, type Plan, type ShiftItem } from './model';
import { hideUnconfirmed, monthDates, monthOf, statusOf, type PeriodStatus } from './periods';
import { resolveActor, type Actor } from './permissions';
import type { Role } from '@rayfin-app/shared';

const POLL_MS = 15_000;
const DEMO_KEY = 'shift-board.demo';

export interface DemoAs {
  role: Role;
  storeId?: string;
  employeeCode?: string;
}

function readDemo(): DemoAs | null {
  try {
    const v = localStorage.getItem(DEMO_KEY);
    return v ? (JSON.parse(v) as DemoAs) : null;
  } catch {
    return null;
  }
}
function writeDemo(v: DemoAs | null) {
  try {
    if (v) localStorage.setItem(DEMO_KEY, JSON.stringify(v));
    else localStorage.removeItem(DEMO_KEY);
  } catch {
    /* 保存できない環境ではこのタブの中だけ */
  }
}

/**
 * ボードの状態：読み込んだデータ、選んでいる店舗・日、下書き、立場。
 * 下書きは画面の中だけにあり、重ねた結果（plan）で過不足をその場で計算し直す。
 */
export function useShiftBoard() {
  const { session } = useAuth();
  const email = session?.user?.email ?? null;

  const [store, setStore] = useState<Store | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pickedStoreId, setStoreId] = useState<string | null>(null);
  const [pickedDate, setPickedDate] = useState<string | null>(null);
  const [pickedMonth, setPickedMonth] = useState<string | null>(null);
  // 下書きと、元に戻す／やり直しの履歴
  const [hist, setHist] = useState<{ draft: Draft; past: Draft[]; future: Draft[] }>({ draft: {}, past: [], future: [] });
  const draft = hist.draft;
  const [preview, setPreview] = useState<string | null>(null);
  const [demo, setDemoState] = useState<DemoAs | null>(readDemo);
  const loading = useRef(false);

  const reload = useCallback(async () => {
    if (loading.current) return;
    loading.current = true;
    try {
      const s = await loadStore();
      setStore(s);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      loading.current = false;
    }
  }, []);

  useEffect(() => {
    const first = setTimeout(() => void reload(), 0);
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') void reload();
    }, POLL_MS);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, [reload]);

  const realActor = useMemo(() => resolveActor(email, store?.users ?? null), [email, store]);
  const actor: Actor = useMemo(() => {
    if (demo && realActor.role === '管理者') {
      // デモ中は本人の名前を出さない（変更案や履歴に残るため）。スタッフはその人の名前、店長などは立場の名前にする
      const staffName = demo.employeeCode ? store?.staff.find((s) => s.employeeCode === demo.employeeCode)?.name : undefined;
      const storeName = demo.storeId ? store?.storeById.get(demo.storeId)?.name : undefined;
      return {
        ...realActor,
        name: staffName ?? `${storeName ? `${storeName} ` : ''}${demo.role}（デモ）`,
        role: demo.role,
        storeId: demo.role === 'スタッフ' ? undefined : demo.storeId,
        employeeCode: demo.employeeCode,
        demo: true,
      };
    }
    return realActor;
  }, [demo, realActor, store]);

  const setDemo = useCallback((v: DemoAs | null) => {
    writeDemo(v);
    setDemoState(v);
  }, []);

  // 選んでいない（または無くなった）ときの店舗は、店長なら担当店舗、スタッフなら所属店、それ以外は先頭
  const ownStore = actor.storeId ?? store?.staff.find((s) => s.employeeCode && s.employeeCode === actor.employeeCode)?.homeStoreId;
  const storeId =
    !store || !store.stores.length
      ? null
      : pickedStoreId && store.storeById.has(pickedStoreId)
        ? pickedStoreId
        : ownStore && store.storeById.has(ownStore)
          ? ownStore
          : store.stores[0].id;
  // 月：選んだ月。無ければ、この店で最初の「作成中」の月（無ければ今日の月）
  const month =
    !store || !store.months.length
      ? null
      : pickedMonth && store.months.includes(pickedMonth)
        ? pickedMonth
        : (store.months.find((m) => storeId && statusOf(store, storeId, m) === '作成中') ?? store.months[0]);
  const monthDays = useMemo(() => (month ? monthDates(month) : []), [month]);
  const status: PeriodStatus | null = store && storeId && month ? statusOf(store, storeId, month) : null;
  // 日：選んだ日がこの月にあればそれ、無ければ月の初日
  const date = !month ? null : pickedDate && monthOf(pickedDate) === month ? pickedDate : monthDays[0];
  /** 日を選ぶと、月もその日の月になる */
  const setDate = useCallback((d: string) => {
    setPickedDate(d);
    setPickedMonth(monthOf(d));
  }, []);
  const setMonth = useCallback((m: string) => {
    setPickedMonth(m);
    setPickedDate(null);
  }, []);

  // スタッフには、確定した（働く店 × 月の）シフトだけを見せる。画面で隠すだけで、データは読める
  const official: Plan = useMemo(
    () => (!store ? {} : actor.role === 'スタッフ' ? hideUnconfirmed(store.official, store.confirmed) : store.official),
    [store, actor.role],
  );
  const plan = useMemo(() => overlay(official, draft), [official, draft]);
  const edits = useMemo(() => diffEdits(official, draft), [official, draft]);
  const shifts = useMemo(() => Object.values(plan), [plan]);

  /** 下書きを変える。record=false はドラッグ中の連続した変更（履歴を積まない） */
  const change = useCallback((fn: (d: Draft) => Draft, record = true) => {
    setHist((h) => {
      const next = fn(h.draft);
      if (next === h.draft) return h;
      return record ? { draft: next, past: [...h.past.slice(-49), h.draft], future: [] } : { ...h, draft: next };
    });
  }, []);
  const setDraft = useCallback((d: Draft) => change(() => d), [change]);
  const putShift = useCallback(
    (s: ShiftItem, record = true) => change((d) => ({ ...d, [s.key]: s }), record),
    [change],
  );
  const removeShift = useCallback(
    (key: string) =>
      change((d) => {
        const next = { ...d };
        if (key in official) next[key] = null;
        else delete next[key];
        return next;
      }),
    [official, change],
  );
  const resetDraft = useCallback(() => setHist({ draft: {}, past: [], future: [] }), []);
  const undo = useCallback(
    () =>
      setHist((h) =>
        h.past.length ? { draft: h.past[h.past.length - 1], past: h.past.slice(0, -1), future: [h.draft, ...h.future] } : h,
      ),
    [],
  );
  const redo = useCallback(
    () => setHist((h) => (h.future.length ? { draft: h.future[0], past: [...h.past, h.draft], future: h.future.slice(1) } : h)),
    [],
  );

  return {
    store, error, reload,
    actor, realActor, demo, setDemo,
    storeId, setStoreId, date, setDate, month, setMonth, monthDates: monthDays, status,
    draft, setDraft, putShift, removeShift, resetDraft,
    undo, redo, canUndo: hist.past.length > 0, canRedo: hist.future.length > 0,
    official, plan, shifts, edits,
    preview, setPreview,
  };
}

export type ShiftBoardState = ReturnType<typeof useShiftBoard>;
