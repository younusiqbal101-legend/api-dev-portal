import { createContext, ReactNode, useCallback, useContext, useEffect, useState } from 'react';
import { api } from '../api';
import { TOKEN_KEY } from '../api/client';
import { askOpenTabs, onSignOutElsewhere, signOutOpenTabs } from './tabSession';
import type { Role, User } from '../types';

interface AuthState {
  user: User | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  logout: () => void;
  hasRole: (...roles: Role[]) => boolean;
}

const Ctx = createContext<AuthState>(null as unknown as AuthState);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let live = true;
    (async () => {
      // A new tab (e.g. "Open link in new tab") borrows the sign-in of an open portal tab
      if (!sessionStorage.getItem(TOKEN_KEY)) {
        const token = await askOpenTabs();
        if (!live) return;
        if (!token) return setLoading(false);
        sessionStorage.setItem(TOKEN_KEY, token);
      }
      await api.auth.me().then((u) => live && setUser(u)).catch(() => sessionStorage.removeItem(TOKEN_KEY));
      if (live) setLoading(false);
    })();
    onSignOutElsewhere(() => setUser(null));
    return () => { live = false; onSignOutElsewhere(null); };
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    const r = await api.auth.login(email, password);
    sessionStorage.setItem(TOKEN_KEY, r.token);
    setUser(r.user);
  }, []);

  const logout = useCallback(() => {
    sessionStorage.removeItem(TOKEN_KEY);
    signOutOpenTabs();
    setUser(null);
  }, []);

  const hasRole = useCallback((...roles: Role[]) => !!user && (user.roles.includes('ADMIN') || roles.some((r) => user.roles.includes(r))), [user]);

  return <Ctx.Provider value={{ user, loading, login, logout, hasRole }}>{children}</Ctx.Provider>;
}

export const useAuth = () => useContext(Ctx);
