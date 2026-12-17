//-----------------------------------------------------------------------
// <copyright company="Microsoft Corporation">
//        Copyright (c) Microsoft Corporation.  All rights reserved.
//        Licensed under the MIT license. See LICENSE file in the project root for full license information.
// </copyright>
//-----------------------------------------------------------------------

import type { ReactNode } from 'react';
import { AppIcon } from '@/shift/AppIcon';
import { Shop, Staff } from '@/shift/icons';

import { useAuth } from '@/hooks/auth.context';

interface AuthGateProps {
  children: ReactNode;
}

export function AuthGate({ children }: AuthGateProps) {
  const {
    isLoading,
    isAuthenticated,
    canSignIn,
    signIn,
    isSigningIn,
    signInError,
    config,
    error,
  } = useAuth();

  if (isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <div className="text-sm text-muted-foreground">
          つないでいます…
        </div>
      </div>
    );
  }

  if (config.kind === 'not-deployed') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-4">
        <div className="w-full max-w-md text-center">
          <h2 className="mb-2 text-lg font-semibold text-foreground">
            Configure this app to sign in
          </h2>
          <p className="mb-4 text-sm text-muted-foreground">
            Signing in needs a Fabric backend. Start{' '}
            <code className="rounded bg-muted px-1 py-0.5">npm run dev</code>{' '}
            with an approved workspace, or deploy this app, then reload.
          </p>
        </div>
      </div>
    );
  }

  if (config.kind === 'incomplete') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-4">
        <div className="w-full max-w-md text-center">
          <h2 className="mb-2 text-lg font-semibold text-foreground">
            This app is missing its Rayfin configuration
          </h2>
          <p className="mb-4 text-sm text-muted-foreground">
            The dev server started without {config.missing.join(', ')}. Check
            the warnings it printed, then restart it.
          </p>
        </div>
      </div>
    );
  }

  if (config.kind === 'config-error') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-4">
        <div className="w-full max-w-md text-center">
          <h2 className="mb-2 text-lg font-semibold text-foreground">
            Couldn't load this app's configuration
          </h2>
          <p className="mb-4 text-sm text-muted-foreground">
            The app stopped rather than fall back to the values it was built
            with, which in a promoted environment point at the wrong backend.
            Redeploy this stage, then reload.
          </p>
          <p className="text-xs text-muted-foreground">{config.message}</p>
        </div>
      </div>
    );
  }

  if (error && !canSignIn) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-4">
        <div className="w-full max-w-md rounded-xl border border-border bg-card p-6 text-center shadow-lg">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-primary">
            Fabric App
          </p>
          <h2 className="mb-2 text-lg font-semibold text-card-foreground">
            Couldn't sign you in
          </h2>
          <p className="text-sm text-muted-foreground">{error.message}</p>
        </div>
      </div>
    );
  }

  if (!isAuthenticated && canSignIn) {
    return (
      <SignInScreen
        autoError={error}
        signIn={signIn}
        isSigningIn={isSigningIn}
        signInError={signInError}
      />
    );
  }

  if (!isAuthenticated) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-4">
        <div className="w-full max-w-md text-center">
          <h2 className="mb-2 text-lg font-semibold text-foreground">
            Sign-in is unavailable
          </h2>
          <p className="mb-4 text-sm text-muted-foreground">
            This app requires an authenticated session. Check the authentication
            configuration, then reload to try again.
          </p>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}

/**
 * サインイン画面。入口は Microsoft（Entra ID）の 1 つだけ。
 * - 店長・本部：会社のアカウント
 * - スタッフ（アルバイト）：会社の Entra に「ゲスト」として招待されたメールアドレス。
 *   Microsoft のアカウントがなくても、メールに届く確認コード（ワンタイムパスコード）で入れる。
 */
function SignInScreen({
  autoError,
  signIn,
  isSigningIn,
  signInError,
}: {
  autoError: Error | null;
  signIn: () => Promise<void>;
  isSigningIn: boolean;
  signInError: Error | null;
}) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-4">
      <div className="w-full max-w-md">
        <div className="mb-4 flex items-center justify-center gap-2">
          <AppIcon className="h-11 w-11" />
          <h1 className="text-xl font-bold">シフト調整ボードにサインイン</h1>
        </div>

        <section className="rounded-3xl border border-border bg-card p-5 shadow-sm">
          {autoError && (
            <p role="alert" className="mb-2 text-sm text-destructive">
              自動でサインインできませんでした：{autoError.message}
            </p>
          )}
          <button
            type="button"
            className="w-full rounded-full bg-primary px-4 py-3 text-base font-semibold text-primary-foreground shadow-sm hover:brightness-110 disabled:opacity-60"
            disabled={isSigningIn}
            onClick={() => void signIn()}
          >
            {isSigningIn ? 'サインイン中…' : autoError ? 'もう一度 Microsoft でサインイン' : 'Microsoft でサインイン'}
          </button>

          <div className="mt-4 grid gap-3 text-sm">
            <section aria-labelledby="mgr-h" className="rounded-2xl bg-over-soft/60 p-3">
              <h2 id="mgr-h" className="mb-1 flex items-center gap-1.5 font-bold">
                <Shop className="h-5 w-5" />
                店長・本部の方
              </h2>
              <p className="text-xs text-muted-foreground">会社のアカウントでそのまま入れます。</p>
            </section>
            <section aria-labelledby="staff-h" className="rounded-2xl bg-cream p-3">
              <h2 id="staff-h" className="mb-1 flex items-center gap-1.5 font-bold">
                <Staff className="h-5 w-5" />
                スタッフの方
              </h2>
              <ol className="list-decimal space-y-0.5 pl-5 text-xs text-muted-foreground">
                <li>店長から届いた<strong>招待メール</strong>のリンクを開く（はじめての 1 回だけ）</li>
                <li>上のボタンを押して、招待されたメールアドレスを入れる</li>
                <li>そのメールに届く<strong>確認コード</strong>を入れる</li>
              </ol>
              <p className="mt-1 text-xs text-muted-foreground">Microsoft のアカウントやパスワードは要りません。</p>
            </section>
          </div>
        </section>

        {signInError && (
          <p role="alert" className="mt-3 rounded-xl bg-short-soft p-2 text-sm text-short-strong">
            {signInError.message}
          </p>
        )}
      </div>
    </div>
  );
}
