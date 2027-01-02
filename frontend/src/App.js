import React, { useState, useEffect } from 'react';
import { ToastProvider, SharedAuthProvider, useSharedSession, SignerRecovery, AuthRestoreGate } from '@cloistr/ui/components';
import '@cloistr/ui/styles';
import { AuthProvider, useAuth } from './components/AuthContext';
import { useRelayReconnect } from './lib/useRelayReconnect';
import { resolveAuthView } from './lib/authGate';
import { serviceConfig } from './lib/serviceConfig';
import LoginScreen from './components/LoginScreen';
import AuthenticatedApp from './components/AuthenticatedApp';
import ServerUnreachable from './components/ServerUnreachable';
import PublicBoardView from './components/PublicBoardView';
import NewVersionBar from './components/NewVersionBar';
import { parsePublicBoardPath } from './lib/publicBoard';
import './App.css';

/**
 * Mounts the visibilitychange + online relay reconnect (Part 4 of the
 * signer-resilience design). Must be inside SharedAuthProvider so
 * useNostrAuth() is available. Renders nothing itself.
 *
 * @cloistr/ui 0.27.0 will export useRelayReconnect from the package. Until
 * that version is published to the registry, this mounts the local
 * implementation from src/lib/useRelayReconnect.js which is functionally
 * identical.
 */
function RelayReconnectMount() {
  useRelayReconnect();
  return null;
}

function AppContent() {
  const { user, isAuthenticated, loading, signerError, signerAuthPending, clearSignerError, retrySignerAuth, serverUnreachable, retryConnection } = useAuth();
  // Hold rendering while the SHARED session is still resolving.
  //
  // Without this, a 100ms timer was the only thing gating the decision, so an
  // already-signed-in user arriving from another *.cloistr.xyz app got the login
  // modal thrown up over an in-flight SSO restore — it reads as "you are logged
  // out" and is the same defect class already fixed in stash and in
  // @cloistr/ui 0.20.5 (reconnectingKnownSession).
  //
  // isResolving comes from SharedAuthProvider and is bounded by its own 12s
  // backstop, so this cannot hang the app if the restore never completes.
  const { isResolving, hasSharedSession } = useSharedSession();
  const [initializing, setInitializing] = useState(true);
  const [retrying, setRetrying] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => {
      setInitializing(false);
    }, 100);

    return () => clearTimeout(timer);
  }, []);

  // All branching lives in resolveAuthView (src/lib/authGate.js) so it can be
  // unit-tested — this app has no jsdom env, so inline JSX branching is
  // untestable, and this is where a production auth defect lived. See that file
  // for the full production timeline.
  const view = resolveAuthView({
    isAuthenticated: isAuthenticated(),
    loading,
    initializing,
    isResolving,
    signerError,
    signerAuthPending,
    hasSharedSession,
    retrying,
    serverUnreachable,
  });

  if (view === 'server-unreachable') {
    return (
      <main className="app">
        <ServerUnreachable onRetry={retryConnection} />
      </main>
    );
  }

  // "Signing you in securely" — the SAME component the rest of the suite uses.
  // Previously tasks showed a bare "Loading..." here, and showed nothing at all
  // during the JWT exchange, which is the defect AuthRestoreGate was extracted
  // to fix for mail on 2026-08-17.
  if (view === 'restore-gate') {
    return <main><AuthRestoreGate /></main>;
  }

  if (view === 'loading') {
    return (
      <main className="app">
        <div className="loading">
          <div className="spinner"></div>
          <p>Loading...</p>
        </div>
      </main>
    );
  }

  // A NIP-46 signing failure during SSO restore surfaces here as a recovery
  // screen rather than a login screen. The Nostr session is still valid — only
  // the backend JWT exchange failed. The user can retry (re-attempt signing) or
  // go back (return to the login screen with their Nostr session intact).
  //
  // "Go back" leads to LoginScreen, NOT a credential prompt. The Nostr
  // key remains connected in SharedAuthProvider; the user can attempt to
  // log in again from the login options without re-entering any credentials.
  if (view === 'signer-recovery') {
    const handleRetry = async () => {
      setRetrying(true);
      try {
        await retrySignerAuth();
      } finally {
        setRetrying(false);
      }
    };

    return (
      <main className="app">
        <div className="loading">
          <SignerRecovery
            error={signerError}
            onRetry={handleRetry}
            onGoBack={clearSignerError}
            retrying={retrying}
          />
        </div>
      </main>
    );
  }

  // One person, one page: a different account starts afresh, so no open form,
  // list or pending delete of the first one is left.
  return view === 'app' ? <AuthenticatedApp key={user.pubkey} /> : <LoginScreen />;
}

function App() {
  // A public board is readable by anyone: render it outside the auth
  // providers so a visitor never waits on a signer or sees the login prompt.
  const publicBoardId = parsePublicBoardPath(window.location.pathname);
  if (publicBoardId) {
    return <PublicBoardView boardId={publicBoardId} />;
  }

  return (
    <ToastProvider>
      <SharedAuthProvider signerUrl={serviceConfig.signerUrl}>
        <RelayReconnectMount />
        <AuthProvider>
          <AppContent />
          <NewVersionBar />
        </AuthProvider>
      </SharedAuthProvider>
    </ToastProvider>
  );
}

export default App;
