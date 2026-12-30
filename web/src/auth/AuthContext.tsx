import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, ApiError, setCsrf, setUnauthorizedHandler } from '../services/api';
import { useI18n } from '../i18n';
import type { Lang, User } from '../types';
import { clearApiCache } from '../hooks';
import { forgetOwnPhone } from '../utils/device';

// Last known session (user + CSRF token) so the app keeps working offline. The session itself is an HttpOnly cookie.
const CACHE = 'srbh.session';
const PICKED = 'srbh.lang.picked';
const readCache = (): { user: User; csrf: string } | null => {
  try { return JSON.parse(localStorage.getItem(CACHE) ?? 'null'); } catch { return null; }
};
const writeCache = (v: { user: User; csrf: string } | null) => {
  try { v ? localStorage.setItem(CACHE, JSON.stringify(v)) : localStorage.removeItem(CACHE); } catch { /* ignore */ }
};

interface AuthCtx {
  user: User | null; loading: boolean;
  login: (username: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  setLanguage: (l: Lang) => Promise<void>;
  updateCsrf: (t: string) => void;
}
const Ctx = createContext<AuthCtx>(null!);

export function AuthProvider({ children }: { children: ReactNode }) {
  const { lang, setLang } = useI18n();
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  const accept = useCallback(async (r: { user: User; csrfToken: string }) => {
    setCsrf(r.csrfToken);
    writeCache({ user: r.user, csrf: r.csrfToken });
    // A language picked on the login screen becomes this user's saved choice; otherwise their saved language
    // follows them to any device.
    const picked = (() => { try { return localStorage.getItem(PICKED) as Lang | null; } catch { return null; } })();
    try { localStorage.removeItem(PICKED); } catch { /* ignore */ }
    let user = r.user;
    if (picked && picked !== r.user.language) {
      user = { ...r.user, language: picked };
      writeCache({ user, csrf: r.csrfToken });
      void api('/auth/preferences', { method: 'PUT', body: { language: picked } }).catch(() => undefined);
    } else if (r.user.language && r.user.language !== lang) await setLang(r.user.language);
    setUser(user);
  }, [lang, setLang]);

  // Pending offline orders are NOT cleared: they belong to their waiter and sync when that waiter logs in again.
  const clear = useCallback(() => { setCsrf(''); writeCache(null); clearApiCache(); setUser(null); }, []);

  useEffect(() => {
    setUnauthorizedHandler(clear);
    addEventListener('srbh:kicked', clear); // logged in on another phone, or disabled by the admin
    api<{ user: User; csrfToken: string }>('/auth/me')
      .then(accept)
      .catch((e) => {
        const cached = readCache();
        if (e instanceof ApiError && e.status === 0 && cached) { // offline start: same user, same language as last time
          setCsrf(cached.csrf); setUser(cached.user);
          if (cached.user.language) void setLang(cached.user.language);
        }
        else clear();
      })
      .finally(() => setLoading(false));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const login = async (username: string, password: string) => {
    await accept(await api('/auth/login', { method: 'POST', body: { username, password } }));
  };
  const logout = async () => { await api('/auth/logout', { method: 'POST' }).catch(() => undefined); forgetOwnPhone(); clear(); };
  const setLanguage = async (l: Lang) => {
    await setLang(l);
    if (!user) { try { localStorage.setItem(PICKED, l); } catch { /* ignore */ } } // login screen: saved for whoever logs in next
    if (user) {
      const u = { ...user, language: l };
      setUser(u);
      writeCache({ user: u, csrf: readCache()?.csrf ?? '' });
      await api('/auth/preferences', { method: 'PUT', body: { language: l } }).catch(() => undefined);
    }
  };
  const updateCsrf = (t: string) => { setCsrf(t); if (user) writeCache({ user, csrf: t }); };

  return <Ctx.Provider value={{ user, loading, login, logout, setLanguage, updateCsrf }}>{children}</Ctx.Provider>;
}

export const useAuth = () => useContext(Ctx);
