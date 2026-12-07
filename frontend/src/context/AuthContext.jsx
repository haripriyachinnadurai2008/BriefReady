import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, getAuthToken, setAuthToken, setUnauthorizedHandler } from '../services/api';

const AuthContext = createContext({
  user: null,
  token: '',
  loading: false,
  isAuthenticated: false,
  hasProvider: false,
  login: async () => {},
  signup: async () => {},
  demoLogin: async () => {},
  logout: async () => {},
  refreshMe: async () => null,
  setUser: () => {},
});

export function AuthProvider({ children, initialAuth = null }) {
  const [token, setToken] = useState(() => initialAuth?.token ?? getAuthToken());
  const [user, setUser] = useState(() => initialAuth?.user ?? null);
  const [loading, setLoading] = useState(() => Boolean((initialAuth?.token ?? getAuthToken()) && !initialAuth?.user));

  const clearSession = useCallback(() => {
    setAuthToken('');
    setToken('');
    setUser(null);
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      clearSession();
    });
    return () => setUnauthorizedHandler(null);
  }, [clearSession]);

  const refreshMe = useCallback(async () => {
    const activeToken = getAuthToken();
    if (!activeToken) {
      setUser(null);
      setLoading(false);
      return null;
    }
    setLoading(true);
    try {
      const me = await api.getMe();
      setUser(me);
      setToken(activeToken);
      return me;
    } catch {
      clearSession();
      return null;
    } finally {
      setLoading(false);
    }
  }, [clearSession]);

  useEffect(() => {
    if (initialAuth?.user) {
      setLoading(false);
      return;
    }
    if (token && !user) {
      refreshMe();
    } else {
      setLoading(false);
    }
  }, []); // Restore session on initial mount only

  const login = useCallback(async ({ email, password, remember_me = false }) => {
    const res = await api.login({ email, password, remember_me });
    setAuthToken(res.access_token, remember_me);
    setToken(res.access_token);
    setUser(res.user);
    return res;
  }, []);

  const signup = useCallback(async ({ name, email, password, role }) => {
    const res = await api.signup({ name, email, password, role });
    setAuthToken(res.access_token, false);
    setToken(res.access_token);
    setUser(res.user);
    return res;
  }, []);

  const demoLogin = useCallback(async () => {
    const res = await api.demoLogin();
    setAuthToken(res.access_token, false);
    setToken(res.access_token);
    setUser(res.user);
    return res;
  }, []);

  const logout = useCallback(async () => {
    try {
      if (getAuthToken()) {
        await api.logout();
      }
    } catch {
      // Ignore network errors on stateless JWT logout
    } finally {
      clearSession();
    }
  }, [clearSession]);

  const value = useMemo(
    () => ({
      user,
      token,
      loading,
      isAuthenticated: Boolean(token && user),
      hasProvider: true,
      login,
      signup,
      demoLogin,
      logout,
      refreshMe,
      setUser,
    }),
    [user, token, loading, login, signup, demoLogin, logout, refreshMe]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  return useContext(AuthContext);
}
