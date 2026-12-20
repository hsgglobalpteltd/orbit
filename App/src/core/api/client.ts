import type { Employee } from '../types/auth';
import { getIdbTableRows, writeIdbTableRows } from '../../../../shared/lib/offlineSync';

export const WORKER_URL = 'https://orbit.hsgglobalpteltd.workers.dev';

export interface AuthAccountResponse {
  token: string;
  user: {
    id: string;
    name: string;
    email: string;
    role: string;
    quick_color: string;
    quick_shape: string;
    pin: string;
    permissions?: Record<string, 'none' | 'view' | 'edit'>;
  };
}

export async function authQuickTap(
  color: string,
  shape: string,
  pin: string
): Promise<AuthAccountResponse> {
  const res = await fetch(`${WORKER_URL}/api/auth/quick-tap`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ color, shape, pin }),
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string } & Partial<AuthAccountResponse>;
  if (!res.ok || !data.user || !data.token) {
    throw new Error(data.error || 'Invalid Color, Shape, or PIN.');
  }
  return data as AuthAccountResponse;
}

export async function authLogin(email: string, password: string): Promise<AuthAccountResponse> {
  const res = await fetch(`${WORKER_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string } & Partial<AuthAccountResponse>;
  if (!res.ok || !data.user || !data.token) {
    throw new Error(data.error || 'Invalid email or password.');
  }
  return data as AuthAccountResponse;
}

export async function authMe(token: string): Promise<AuthAccountResponse['user'] | null> {
  const res = await fetch(`${WORKER_URL}/api/auth/me`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) return null;
  const data = (await res.json().catch(() => ({}))) as { user?: AuthAccountResponse['user'] };
  return data.user || null;
}

export async function fetchEmployees(
  onBackgroundUpdate?: (fresh: Employee[]) => void
): Promise<Employee[]> {
  try {
    const cached = await getIdbTableRows<Employee>('orbit_app_db', 'app_employees');
    if (cached.length > 0) {
      if (typeof navigator === 'undefined' || navigator.onLine) {
        fetch(`${WORKER_URL}/api/app-auth/accounts?t=${Date.now()}`)
          .then((r) => (r.ok ? r.json() : null))
          .then((fresh) => {
            if (Array.isArray(fresh)) {
              void writeIdbTableRows('orbit_app_db', 'app_employees', fresh);
              if (onBackgroundUpdate && JSON.stringify(fresh) !== JSON.stringify(cached)) {
                onBackgroundUpdate(fresh as Employee[]);
              }
            }
          })
          .catch(() => {});
      }
      return cached;
    }

    const res = await fetch(`${WORKER_URL}/api/app-auth/accounts?t=${Date.now()}`);
    if (!res.ok) {
      throw new Error(`Failed to fetch employees: HTTP ${res.status}`);
    }
    const data = await res.json();
    const list = Array.isArray(data) ? (data as Employee[]) : [];
    await writeIdbTableRows('orbit_app_db', 'app_employees', list);
    return list;
  } catch (err) {
    console.warn("Could not fetch centralized employees:", err);
    return [];
  }
}
