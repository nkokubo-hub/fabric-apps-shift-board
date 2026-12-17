import { useEffect, useState } from 'react';
import type { AppUserRecord } from '@rayfin-app/shared';

import { useAuth } from '@/hooks/auth.context';
import { ImportScreen, SettingsScreen, UsersScreen } from '@/shift/AdminScreens';
import { loadUsers } from '@/shift/db';
import { canAdmin, resolveActor } from '@/shift/permissions';
import { ShiftBoard } from '@/shift/ShiftBoard';

const TABS = [
  { id: 'board', label: 'ボード', admin: false },
  { id: 'users', label: '利用者', admin: true },
  { id: 'import', label: '取込', admin: true },
  { id: 'settings', label: '設定', admin: true },
] as const;
type TabId = (typeof TABS)[number]['id'];

const readHash = (): TabId => {
  const h = window.location.hash.replace(/^#/, '');
  return (TABS.find((t) => t.id === h)?.id ?? 'board') as TabId;
};

function App() {
  const { session, signOut } = useAuth();
  const [tab, setTab] = useState<TabId>(readHash);
  const [users, setUsers] = useState<AppUserRecord[] | null>(null);

  useEffect(() => {
    const onHash = () => setTab(readHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  // タブを替えるたびに利用者を読み直す（役割が変わっているかもしれない）
  useEffect(() => {
    let live = true;
    loadUsers().then(
      (u) => live && setUsers(u),
      () => live && setUsers((prev) => prev ?? []),
    );
    return () => {
      live = false;
    };
  }, [tab]);

  const actor = resolveActor(session?.user?.email ?? null, users);
  const admin = canAdmin(actor);
  const tabs = TABS.filter((t) => !t.admin || admin);
  const active: TabId = TABS.find((t) => t.id === tab)?.admin && !admin ? 'board' : tab;

  return (
    <div className="flex h-screen flex-col">
      <nav aria-label="画面" className="flex gap-1 border-b border-border bg-card px-4 pt-2">
        <span aria-hidden className="mr-2 self-center pb-1 text-sm font-bold text-primary">Contoso Coffee</span>
        {tabs.map((t) => (
          <a
            key={t.id}
            href={`#${t.id}`}
            aria-current={t.id === active ? 'page' : undefined}
            className={`rounded-t-md px-3 py-1.5 text-sm ${
              t.id === active
                ? 'border-x border-t border-border bg-background font-bold text-primary'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            {t.label}
          </a>
        ))}
        {signOut && (
          <button
            type="button"
            onClick={() => void signOut()}
            className="ml-auto min-w-0 self-center truncate pb-1 text-xs text-muted-foreground underline"
            title={session?.user?.email ?? undefined}
          >
            サインアウト<span className="hidden sm:inline">（{session?.user?.email}）</span>
          </button>
        )}
      </nav>
      <div className="min-h-0 flex-1 overflow-auto">
        {active === 'board' ? (
          <ShiftBoard />
        ) : active === 'users' ? (
          <UsersScreen />
        ) : active === 'settings' ? (
          <SettingsScreen />
        ) : (
          <ImportScreen />
        )}
      </div>
    </div>
  );
}

export default App;
