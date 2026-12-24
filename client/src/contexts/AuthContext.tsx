import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { User } from 'firebase/auth';
import { auth, onAuthStateChanged, signOutUser } from '@/lib/firebase';
import { handleRedirect } from '@/lib/handleRedirect';
import { loginDestination } from '@/lib/loginDestination';
import { useAppStore } from '@/lib/store';
import { Capacitor } from '@capacitor/core';
import { App } from '@capacitor/app';
import { getNativeLaunchSession } from '@/lib/nativeLaunchSession';
import { recordAuthenticatedSession } from '@/lib/nativeReview';
import { apiRequest, queryClient } from '@/lib/queryClient';
import { canRefreshScanSessionInPlace } from '@/lib/scanSession';
import {
  isRetryableSyncError,
  syncFirebaseUserWithBackend,
  type BackendUser,
} from '@/lib/backendUserSync';

export type AuthSyncError = 'temporary' | 'permanent' | null;

interface AuthContextType {
  user: User | null;
  loading: boolean;
  syncError: AuthSyncError;
  refreshUser: () => Promise<boolean>;
  retrySync: () => Promise<void>;
  signOutAfterSyncError: () => Promise<void>;
}

// Exported for the dev-only preview harness, which supplies a sample signed-in user.
export const AuthContext = createContext<AuthContextType>({
  user: null,
  loading: true,
  syncError: null,
  refreshUser: async () => false,
  retrySync: async () => {},
  signOutAfterSyncError: async () => {},
});

export const useAuth = () => {
  return useContext(AuthContext);
};

interface AuthProviderProps {
  children: React.ReactNode;
}

export const AuthProvider: React.FC<AuthProviderProps> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncError, setSyncError] = useState<AuthSyncError>(null);
  const syncAbortRef = useRef<AbortController | null>(null);
  const verifiedUid = useRef<string | null>(null);
  const { setCurrentUser } = useAppStore();

  const applyBackendUser = useCallback((backendUser: BackendUser) => {
    const previous = useAppStore.getState().currentUser;
    setCurrentUser({
      id: backendUser.id,
      name: backendUser.displayName || backendUser.username,
      email: backendUser.email,
      avatar: backendUser.photoURL || '',
      isAdmin: backendUser.isAdmin,
      imageAdmin: backendUser.imageAdmin || false,
      plan: backendUser.plan,
      subscriptionStatus: backendUser.subscriptionStatus,
      onboardingComplete: backendUser.onboardingComplete || false,
      totalLogins: backendUser.totalLogins || 0,
      nativeMobileLogins: backendUser.nativeMobileLogins || 0,
      username: backendUser.username
    });
    if (previous?.id === backendUser.id && previous.plan !== backendUser.plan) {
      void queryClient.invalidateQueries();
    }
    const selectedPlan = localStorage.getItem('selectedPlan');
    if (selectedPlan === 'SUPER_HERO' && backendUser.plan === 'SIDE_KICK' && loginDestination() === '/') {
      localStorage.removeItem('selectedPlan');
      sessionStorage.setItem('showUpgradeOnLoad', 'true');
      setTimeout(() => {
        window.location.href = '/profile';
      }, 500);
    } else if (selectedPlan) {
      localStorage.removeItem('selectedPlan');
    }
  }, [setCurrentUser]);

  // Network-only sync. Callers must re-check auth state before committing the
  // returned backend identity into React or the persisted app store.
  const syncUserWithBackend = useCallback(async (
    firebaseUser: User,
    nativeLogin?: { sessionId: string; platform: "android" | "ios" },
    options?: { signal?: AbortSignal; onRetry?: () => void },
  ) => {
    const backendUser = await syncFirebaseUserWithBackend(firebaseUser, {
      nativeLogin,
      signal: options?.signal,
      onRetry: options?.onRetry,
    });
    return backendUser;
  }, []);

  const completeFirebaseSession = useCallback(async (
    firebaseUser: User,
    isCurrent: () => boolean = () => auth.currentUser?.uid === firebaseUser.uid,
  ) => {
    if (!isCurrent()) return false;
    syncAbortRef.current?.abort();
    const controller = new AbortController();
    syncAbortRef.current = controller;
    verifiedUid.current = null;
    setLoading(true);
    setSyncError(null);
    setUser(null);
    // Never show a persisted user from another or partially-created session.
    setCurrentUser(null);

    try {
      const backendUser = await syncUserWithBackend(
        firebaseUser,
        getNativeLaunchSession(),
        {
          signal: controller.signal,
          onRetry: () => {
            if (!isCurrent() || controller.signal.aborted) return;
            setSyncError('temporary');
            setLoading(false);
          },
        },
      );
      if (!isCurrent() || controller.signal.aborted) return false;
      // Count only after backend identity confirmation, never token refresh or a failed sync.
      // The existing launch identifier is stable across callbacks/retries for this app opening.
      try {
        const launch = getNativeLaunchSession();
        let sessionId = launch?.sessionId ?? window.sessionStorage.getItem("mcv:review:authenticated-opening");
        if (!sessionId) {
          sessionId = crypto.randomUUID();
          window.sessionStorage.setItem("mcv:review:authenticated-opening", sessionId);
        }
        recordAuthenticatedSession(window.localStorage, sessionId);
      } catch { /* Optional local milestone must never affect authentication. */ }
      applyBackendUser(backendUser);
      verifiedUid.current = firebaseUser.uid;
      setUser(firebaseUser);
      setSyncError(null);
      return true;
    } catch (error) {
      if (!isCurrent() || controller.signal.aborted) return false;
      console.error('Backend account sync failed; blocking app access:', error);
      setUser(null);
      setCurrentUser(null);
      setSyncError(isRetryableSyncError(error) ? 'temporary' : 'permanent');
      return false;
    } finally {
      if (syncAbortRef.current === controller) syncAbortRef.current = null;
      if (isCurrent() && !controller.signal.aborted) setLoading(false);
    }
  }, [applyBackendUser, setCurrentUser, syncUserWithBackend]);

  const refreshExistingSession = useCallback(async (firebaseUser: User) => {
    if (syncAbortRef.current) return;
    const controller = new AbortController();
    syncAbortRef.current = controller;
    const timeout = window.setTimeout(() => controller.abort(), 10_000);
    try {
      // Lightweight read-only refresh: no login/badge sync on every focus.
      const response = await apiRequest("GET", "/api/auth/me", undefined, controller.signal);
      const { user: backendUser } = await response.json() as { user: BackendUser };
      if (auth.currentUser?.uid !== firebaseUser.uid || controller.signal.aborted) return;
      if (!backendUser || backendUser.id !== useAppStore.getState().currentUser?.id) return;
      applyBackendUser(backendUser);
      setUser(firebaseUser);
      setSyncError(null);
      return backendUser.plan === 'SUPER_HERO';
    } catch (error) {
      if (auth.currentUser?.uid !== firebaseUser.uid || controller.signal.aborted) return;
      if (!(error instanceof Error && /^(401|403):/.test(error.message))) {
        console.error('Temporary backend account refresh failure:', error);
        return;
      }
      console.error('Backend account refresh failed; blocking app access:', error);
      verifiedUid.current = null;
      setUser(null);
      setCurrentUser(null);
      setSyncError('permanent');
    } finally {
      window.clearTimeout(timeout);
      if (syncAbortRef.current === controller) syncAbortRef.current = null;
    }
  }, [applyBackendUser, setCurrentUser, syncUserWithBackend]);

  // Function to refresh user data from backend
  const refreshUser = async () => {
    if (user) {
      return (await refreshExistingSession(user)) === true;
    }
    return false;
  };

  // Checkout can finish in another tab/device. Refresh without blanking an
  // already-verified session, and avoid overlapping focus/resume requests.
  useEffect(() => {
    if (!user) return;
    let lastRefresh = 0;
    const refresh = () => {
      if (document.visibilityState !== 'visible' || Date.now() - lastRefresh < 5000) return;
      lastRefresh = Date.now();
      void refreshExistingSession(user);
    };
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    const timer = window.setInterval(refresh, 60_000);
    return () => {
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
      window.clearInterval(timer);
    };
  }, [user, refreshExistingSession]);

  const retrySync = async () => {
    const firebaseUser = auth.currentUser;
    if (!firebaseUser) {
      setSyncError(null);
      setUser(null);
      setCurrentUser(null);
      return;
    }
    await completeFirebaseSession(firebaseUser);
  };

  const signOutAfterSyncError = async () => {
    verifiedUid.current = null;
    syncAbortRef.current?.abort();
    syncAbortRef.current = null;
    await signOutUser();
    setUser(null);
    setCurrentUser(null);
    setSyncError(null);
    setLoading(false);
  };

  useEffect(() => {
    let disposed = false;
    let authStateGeneration = 0;
    let appStateListener: { remove: () => Promise<void> } | null = null;

    const removeAppStateListener = async () => {
      const listener = appStateListener;
      appStateListener = null;
      if (listener) {
        await listener.remove().catch(error => {
          console.error('Failed to remove native app-state listener:', error);
        });
      }
    };

    try {
      // Handle redirect result from Google authentication
      handleRedirect();

      const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
        // A same-identity notification while returning from the phone camera
        // must not replace the scan with the global loading screen. Initial
        // login/account changes still require full backend verification.
        if (canRefreshScanSessionInPlace(
          import.meta.env.DEV || import.meta.env.PHONE_PREVIEW === true,
          queryClient.getQueryData<{ visualV1: boolean }>(['/api/cards/scan/config'])?.visualV1 === true,
          verifiedUid.current,
          firebaseUser?.uid,
        )) {
          await refreshExistingSession(firebaseUser!);
          return;
        }
        const generation = ++authStateGeneration;
        syncAbortRef.current?.abort();
        syncAbortRef.current = null;
        await removeAppStateListener();
        if (disposed || generation !== authStateGeneration) return;

        if (firebaseUser) {
          const isCurrent = () =>
            !disposed &&
            generation === authStateGeneration &&
            auth.currentUser?.uid === firebaseUser.uid;
          const synced = await completeFirebaseSession(firebaseUser, isCurrent);
          if (disposed || generation !== authStateGeneration) return;

          if (synced && Capacitor.isNativePlatform()) {
            const listener = await App.addListener('appStateChange', ({ isActive }) => {
              if (isActive && auth.currentUser?.uid === firebaseUser.uid) {
                // Refresh in place on resume. The initial login remains gated,
                // but an already-valid session should not blank the app while
                // checking backend account/subscription state.
                void refreshExistingSession(firebaseUser);
              }
            });
            if (disposed || generation !== authStateGeneration) {
              await listener.remove();
            } else {
              appStateListener = listener;
            }
          }
        } else {
          verifiedUid.current = null;
          setUser(null);
          setCurrentUser(null);
          setSyncError(null);
          setLoading(false);
        }
      });

      return () => {
        disposed = true;
        authStateGeneration += 1;
        syncAbortRef.current?.abort();
        syncAbortRef.current = null;
        unsubscribe();
        void removeAppStateListener();
      };
    } catch (error) {
      console.error('Firebase auth error:', error);
      // If Firebase auth fails, still mark as not loading
      setLoading(false);
    }
  }, [completeFirebaseSession, refreshExistingSession, setCurrentUser]);

  const value = {
    user,
    loading,
    syncError,
    refreshUser,
    retrySync,
    signOutAfterSyncError,
  };

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
};