
'use client';

import React, { createContext, useCallback, useContext, useEffect, useState, ReactNode } from 'react';
import { Loader2 } from 'lucide-react';
import * as api from '@/lib/api-client';
import { getLastUser, getStoredRefresh, setLastUser } from '@/lib/native/auth-storage';
import { isNative } from '@/lib/native/env';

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
  return appUser;
}

export const AuthProvider = ({ children }: { children: ReactNode }) => {
  const [user, setUser] = useState<AppUser | null>(null);
  const [loading, setLoading] = useState(true);

  // Restore a session on load via the httpOnly refresh-token cookie.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const token = await api.refreshSession();
      let restored = false;
      if (token) {
        try {
          const appUser = await loadCurrentUser();
          if (!cancelled) setUser(appUser);
          restored = true;
        } catch (error) {
          console.error('Failed to restore session:', error);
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
      if (!cancelled) setLoading(false);
    })();

    let pendingBackground = false;
    const retry = async () => {
      if (!pendingBackground || cancelled) return;
      if (!getStoredRefresh()) { pendingBackground = false; setUser(null); return; }
      const token = await api.refreshSession();
      if (cancelled) return;
      if (token) {
        try {
          setUser(await loadCurrentUser());
          pendingBackground = false;
        } catch {
          // still offline; try again on the next trigger
        }
      } else if (!getStoredRefresh()) {
        pendingBackground = false; // the server rejected the token: signed out for real
        setUser(null);
      }
    };
    const timer = isNative() ? setInterval(() => void retry(), 30000) : null;
    window.addEventListener('online', retry);
    return () => {
      cancelled = true;
      window.removeEventListener('online', retry);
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
