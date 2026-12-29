
'use client';

import React, { createContext, useCallback, useContext, useEffect, useState, ReactNode } from 'react';
import { Loader2 } from 'lucide-react';
import * as api from '@/lib/api-client';
import { getLastUser, getStoredRefresh, setLastUser } from '@/lib/native/auth-storage';
import { isNative } from '@/lib/native/env';
import { setHttpOfflineUser } from '@/lib/offline/http';

export interface AppUser {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
  isAnonymous: boolean;
}

interface AuthContextType {
  user: AppUser | null;
  loading: boolean;
  signInWithEmail: (email: string, password: string) => Promise<void>;
  signUpWithEmail: (email: string, password: string, username: string) => Promise<void>;
  signInAsGuest: () => Promise<void>;
  signOutUser: () => Promise<void>;
  // Re-fetches the current user from the backend (e.g. after a profile edit)
  // so components reading `user` elsewhere (like the header) update without
  // requiring a full re-login.
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType>({
  user: null,
  loading: true,
  signInWithEmail: async () => {},
  signUpWithEmail: async () => {},
  signInAsGuest: async () => {},
  signOutUser: async () => {},
  refreshUser: async () => {},
});

export const useAuth = () => useContext(AuthContext);

// Browser/PWA twin of the native "last user" cache: the refresh cookie is httpOnly so the page cannot tell whether a
// session exists while offline. We remember the last signed-in profile (no secrets) so a reload without network
// opens the app instead of the login screen.
const WEB_LAST_USER_KEY = 'dayflow-web-last-user';

function getWebLastUser(): AppUser | null {
  try {
    const raw = localStorage.getItem(WEB_LAST_USER_KEY);
    return raw ? (JSON.parse(raw) as AppUser) : null;
  } catch {
    return null;
  }
}

function setWebLastUser(user: AppUser | null): void {
  try {
    if (user) localStorage.setItem(WEB_LAST_USER_KEY, JSON.stringify(user));
    else localStorage.removeItem(WEB_LAST_USER_KEY);
  } catch {
    // Storage unavailable: offline reloads just fall back to the login screen.
  }
}

function fromApiUser(apiUser: api.ApiUser): AppUser {
  return {
    uid: apiUser.id,
    email: apiUser.email,
    displayName: apiUser.username,
    photoURL: apiUser.photoUrl,
    isAnonymous: apiUser.isAnonymous,
  };
}

async function loadCurrentUser(): Promise<AppUser> {
  const apiUser = await api.fetchCurrentUser();
  const appUser = fromApiUser(apiUser);
  setLastUser(appUser); // native only: lets the app open offline with the last known profile
  if (!isNative()) setWebLastUser(appUser);
  return appUser;
}

export const AuthProvider = ({ children }: { children: ReactNode }) => {
  const [user, setUserState] = useState<AppUser | null>(null);
  // Point the offline HTTP cache at this user BEFORE any page effect fires, otherwise a page opened by a full reload
  // makes its first requests before the cache exists: they are neither served from nor saved to it.
  const setUser = useCallback((u: AppUser | null) => {
    if (u) setHttpOfflineUser(u.uid);
    setUserState(u);
  }, []);
  const [loading, setLoading] = useState(true);

  // Restore a session on load via the httpOnly refresh-token cookie.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const token = await api.refreshSession();
      let restored = false;
      let userFetchUnreachable = false;
      if (token) {
        try {
          const appUser = await loadCurrentUser();
          if (!cancelled) setUser(appUser);
          restored = true;
        } catch (error) {
          console.error('Failed to restore session:', error);
          // The token refreshed but the profile call could not connect: the session is fine, the network is not.
          userFetchUnreachable = error instanceof TypeError;
        }
      }
      // Native + offline (or server unreachable): a stored refresh token survives anything but a real 401, so keep
      // the user signed in with the last known profile and re-authenticate in the background.
      if (!restored && isNative() && getStoredRefresh()) {
        const cached = getLastUser<AppUser>();
        if (cached && !cancelled) {
          setUser(cached);
          pendingBackground = true;
        }
      }
      // Browser/PWA: the server could not be reached (offline, 5xx), so the session is unknown rather than rejected.
      if (!restored && !isNative() && (api.refreshWasUnreachable() || userFetchUnreachable)) {
        const cached = getWebLastUser();
        if (cached && !cancelled) {
          setUser(cached);
          pendingBackground = true;
        }
      }
      if (!cancelled) setLoading(false);
    })();

    let pendingBackground = false;
    const retry = async () => {
      if (!pendingBackground || cancelled) return;
      if (isNative() && !getStoredRefresh()) { pendingBackground = false; setUser(null); return; }
      const token = await api.refreshSession();
      if (cancelled) return;
      if (token) {
        try {
          setUser(await loadCurrentUser());
          pendingBackground = false;
        } catch {
          // still offline; try again on the next trigger
        }
      } else if (!api.refreshWasUnreachable() && (!isNative() || !getStoredRefresh())) {
        pendingBackground = false; // the server rejected the token: signed out for real
        setWebLastUser(null);
        setUser(null);
      }
    };
    const timer = setInterval(() => void retry(), 30000);
    window.addEventListener('online', retry);
    // A request found the session rejected by the server: sign out locally so protected pages go to /login.
    const onExpired = () => {
      if (cancelled) return;
      pendingBackground = false;
      setWebLastUser(null);
      setLastUser(null);
      setUser(null);
    };
    window.addEventListener(api.SESSION_EXPIRED_EVENT, onExpired);
    return () => {
      cancelled = true;
      window.removeEventListener('online', retry);
      window.removeEventListener(api.SESSION_EXPIRED_EVENT, onExpired);
      if (timer) clearInterval(timer);
    };
  }, []);

  const signInWithEmail = useCallback(async (email: string, password: string) => {
    await api.login(email, password);
    setUser(await loadCurrentUser());
  }, []);

  const signUpWithEmail = useCallback(async (email: string, password: string, username: string) => {
    await api.register(email, password, username);
    setUser(await loadCurrentUser());
  }, []);

  const signInAsGuest = useCallback(async () => {
    await api.guestLogin();
    setUser(await loadCurrentUser());
  }, []);

  const signOutUser = useCallback(async () => {
    await api.logout();
    setLastUser(null);
    setWebLastUser(null);
    setUser(null);
  }, []);

  const refreshUser = useCallback(async () => {
    try {
      setUser(await loadCurrentUser());
    } catch (error) {
      console.error('Failed to refresh user:', error);
    }
  }, []);

  const value: AuthContextType = { user, loading, signInWithEmail, signUpWithEmail, signInAsGuest, signOutUser, refreshUser };

  return (
    <AuthContext.Provider value={value}>
      {loading ? (
         <main className="flex min-h-screen flex-col items-center justify-center bg-background p-4">
            <div className="flex items-center gap-2 text-muted-foreground">
                <Loader2 className="h-6 w-6 animate-spin" />
                <p>Authenticating...</p>
            </div>
         </main>
      ) : children}
    </AuthContext.Provider>
  );
};
