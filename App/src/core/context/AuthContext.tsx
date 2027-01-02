import React, { createContext, useContext, useState, useEffect } from 'react';
import type { Employee } from '../types/auth';
import { authLogin, authMe, authQuickTap, fetchEmployees, type AuthAccountResponse } from '../api/client';
import { clearOaOfflineDb, flushOaOutbox, getOaOutboxCount } from '../lib/offlineQueue';

const SESSION_DURATION_MS = 30 * 24 * 60 * 60 * 1000; // 30 Days

interface AuthContextType {
  currentUser: Employee | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  loginWithPin: (pin: string) => Promise<{ success: boolean; error?: string }>;
  loginWithQuickTap: (
    color: string,
    shape: string,
    pin: string
  ) => Promise<{ success: boolean; error?: string }>;
  loginWithPassword: (
    email: string,
    password: string
  ) => Promise<{ success: boolean; error?: string }>;
  logout: () => void;
  refreshAuth: () => Promise<void>;
  employees: Employee[];
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [currentUser, setCurrentUser] = useState<Employee | null>(() => {
    try {
      const sessionStr = localStorage.getItem('ib_auth_user');
      const expiryStr = localStorage.getItem('ib_session_expiry');
      if (sessionStr && expiryStr) {
        if (Date.now() < Number(expiryStr)) {
          return JSON.parse(sessionStr) as Employee;
        }
        localStorage.removeItem('ib_auth_user');
        localStorage.removeItem('ib_session_expiry');
      }
    } catch (e) {
      console.warn('Failed to read auth from localStorage:', e);
    }
    return null;
  });
  const [employees, setEmployees] = useState<Employee[]>(() => {
    try {
      const cached = localStorage.getItem('ib_employees');
      return cached ? (JSON.parse(cached) as Employee[]) : [];
    } catch {
      return [];
    }
  });
  const isLoading = false;

  // Background fetch fresh account permissions & employees list on mount
  useEffect(() => {
    const token = localStorage.getItem('ib_auth_token');
    if (token) {
      authMe(token)
        .then((user) => {
          if (user) applyAccountSession({ token, user });
        })
        .catch(() => {});
    }

    fetchEmployees().then((data) => {
      if (data.length > 0) {
        setEmployees(data);
        localStorage.setItem('ib_employees', JSON.stringify(data));

        // Sync live role changes if logged in via legacy PIN (no token)
        if (!localStorage.getItem('ib_auth_token')) {
          setCurrentUser((prevUser) => {
            if (!prevUser) return null;
            const fresh = data.find((e) => e.id === prevUser.id || String(e.pin) === String(prevUser.pin));
            if (fresh) {
              const merged = { ...fresh, hiddenApps: prevUser.hiddenApps };
              localStorage.setItem('ib_auth_user', JSON.stringify(merged));
              return merged;
            }
            return prevUser;
          });
        }
      }
    });
  }, []);

  const loginWithPin = async (pin: string): Promise<{ success: boolean; error?: string }> => {
    // If employees cache is empty, fetch fresh
    let empList = employees;
    if (empList.length === 0) {
      empList = await fetchEmployees();
      if (empList.length > 0) {
        setEmployees(empList);
        localStorage.setItem('ib_employees', JSON.stringify(empList));
      }
    }

    const matched = empList.find(e => String(e.pin).trim() === pin.trim());

    if (!matched) {
      return { success: false, error: "Invalid PIN. Please try again." };
    }

    // Set 30-day session
    const expiry = Date.now() + SESSION_DURATION_MS;
    localStorage.setItem('ib_auth_user', JSON.stringify(matched));
    localStorage.setItem('ib_session_expiry', String(expiry));
    
    // Sub-apps driver/picker name cache compatibility
    localStorage.setItem('auth_picker_name', matched.name || 'picker');
    localStorage.setItem('auth_driver_name', matched.name || 'driver');
    localStorage.setItem('auth_timestamp', String(Date.now()));

    setCurrentUser(matched);
    return { success: true };
  };

  const applyAccountSession = (res: AuthAccountResponse) => {
    const u = res.user;
    const perms = u.permissions || {};
    const derivedRoles: string[] = [];
    if (
      u.role === 'Director' ||
      u.role === 'Administrator' ||
      u.role === 'Manager'
    ) {
      derivedRoles.push('picker', 'driver', 'merchandiser', 'promoter', 'warehouse', 'admin');
    } else {
      if (perms['/operations/picker'] && perms['/operations/picker'] !== 'none') derivedRoles.push('picker');
      if (perms['/operations/driver'] && perms['/operations/driver'] !== 'none') derivedRoles.push('driver');
      if (perms['/operations/merchandiser'] && perms['/operations/merchandiser'] !== 'none') derivedRoles.push('merchandiser');
      if (perms['/operations/promoter'] && perms['/operations/promoter'] !== 'none') derivedRoles.push('promoter');
      if (
        (perms['oa:warehouse'] && perms['oa:warehouse'] !== 'none') ||
        (perms['/warehouse/manage-stock'] && perms['/warehouse/manage-stock'] !== 'none') ||
        (perms['/warehouse/inventory'] && perms['/warehouse/inventory'] !== 'none')
      ) {
        derivedRoles.push('warehouse');
      }
      if (derivedRoles.length === 0) {
        derivedRoles.push('picker', 'driver', 'merchandiser', 'promoter', 'warehouse');
      }
    }

    const hiddenApps = Object.entries(perms)
      .filter(([key, val]) => key.startsWith('oa:') && val === 'none')
      .map(([key]) => key.slice(3));

    const mappedEmp: Employee = {
      id: u.id,
      name: u.name,
      pin: u.pin,
      roles: derivedRoles,
      hiddenApps,
    };

    const expiry = Date.now() + SESSION_DURATION_MS;
    localStorage.setItem('ib_auth_user', JSON.stringify(mappedEmp));
    localStorage.setItem('ib_auth_token', res.token);
    localStorage.setItem('ib_session_expiry', String(expiry));
    localStorage.setItem('auth_picker_name', u.name || 'picker');
    localStorage.setItem('auth_driver_name', u.name || 'driver');
    localStorage.setItem('auth_timestamp', String(Date.now()));
    setCurrentUser(mappedEmp);
  };

  const loginWithQuickTap = async (
    color: string,
    shape: string,
    pin: string
  ): Promise<{ success: boolean; error?: string }> => {
    try {
      const res = await authQuickTap(color, shape, pin);
      applyAccountSession(res);
      return { success: true };
    } catch (err) {
      return {
        success: false,
        error: err instanceof Error ? err.message : 'Invalid Color, Shape, or PIN.',
      };
    }
  };

  const loginWithPassword = async (
    email: string,
    password: string
  ): Promise<{ success: boolean; error?: string }> => {
    try {
      const res = await authLogin(email, password);
      applyAccountSession(res);
      return { success: true };
    } catch (err) {
      return {
        success: false,
        error: err instanceof Error ? err.message : 'Invalid email or password.',
      };
    }
  };

  const logout = () => {
    void (async () => {
      if (typeof navigator !== 'undefined' && navigator.onLine) {
        await flushOaOutbox().catch(() => {});
      }
      const pending = await getOaOutboxCount();
      if (pending > 0 && typeof window !== 'undefined') {
        const proceed = window.confirm(
          `You have ${pending} offline action(s) waiting to sync. Signing out will discard them. Continue?`
        );
        if (!proceed) return;
      }
      localStorage.removeItem('ib_auth_user');
      localStorage.removeItem('ib_auth_token');
      localStorage.removeItem('ib_session_expiry');
      localStorage.removeItem('auth_picker_name');
      localStorage.removeItem('auth_driver_name');
      localStorage.removeItem('auth_timestamp');
      localStorage.removeItem('active_job_id');
      localStorage.removeItem('active_job_driver_logs');
      localStorage.removeItem('ib_employees');
      await clearOaOfflineDb();
      setCurrentUser(null);
    })();
  };

  const refreshAuth = async () => {
    try {
      const token = localStorage.getItem('ib_auth_token');
      if (token) {
        const user = await authMe(token);
        if (user) applyAccountSession({ token, user });
      }

      const data = await fetchEmployees();
      if (data.length > 0) {
        setEmployees(data);
        localStorage.setItem('ib_employees', JSON.stringify(data));

        if (!token) {
          setCurrentUser((prevUser) => {
            if (!prevUser) return null;
            const fresh = data.find(
              (e) => e.id === prevUser.id || String(e.pin) === String(prevUser.pin)
            );
            if (fresh) {
              const merged = { ...fresh, hiddenApps: prevUser.hiddenApps };
              localStorage.setItem('ib_auth_user', JSON.stringify(merged));
              return merged;
            }
            return prevUser;
          });
        }
      }
    } catch (err) {
      console.error('Failed to refresh auth / employees:', err);
    }
  };

  return (
    <AuthContext.Provider
      value={{
        currentUser,
        isAuthenticated: !!currentUser,
        isLoading,
        loginWithPin,
        loginWithQuickTap,
        loginWithPassword,
        logout,
        refreshAuth,
        employees,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
};
