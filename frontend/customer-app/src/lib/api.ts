import { io, type Socket } from 'socket.io-client';

const API_BASE = '/api';
const TOKEN_KEY = 'rf_cust_token';
const REFRESH_KEY = 'rf_cust_refresh';

export interface AuthUser {
  id: string;
  email: string;
  fullName: string;
  phone: string;
  role: 'customer' | 'driver' | 'admin';
}

async function tryRefreshAccessToken(): Promise<string | null> {
  const refreshToken = localStorage.getItem(REFRESH_KEY);
  if (!refreshToken) return null;
  try {
    const res = await fetch(`${API_BASE}/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { accessToken?: string; refreshToken?: string };
    if (data.accessToken) {
      localStorage.setItem(TOKEN_KEY, data.accessToken);
      if (data.refreshToken) localStorage.setItem(REFRESH_KEY, data.refreshToken);
      return data.accessToken;
    }
    return null;
  } catch {
    return null;
  }
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {},
  token?: string | null,
  _retried = false
): Promise<T> {
  const activeToken = token ?? localStorage.getItem(TOKEN_KEY);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options.headers as Record<string, string>) || {}),
  };
  if (activeToken) {
    headers.Authorization = `Bearer ${activeToken}`;
  }

  const res = await fetch(`${API_BASE}${path}`, { ...options, headers });

  // Seamless JWT rotation on 401 expiry (single retry)
  if (res.status === 401 && !_retried && !path.startsWith('/auth/')) {
    const refreshed = await tryRefreshAccessToken();
    if (refreshed) {
      return apiRequest<T>(path, options, refreshed, true);
    }
  }

  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { error: text };
  }
  if (!res.ok) {
    const errObj = data as { error?: string; detail?: string } | null;
    throw new Error(errObj?.error || errObj?.detail || `Request failed (${res.status})`);
  }
  return data as T;
}

export function connectLocationSocket(token: string): Socket {
  return io({
    path: '/socket.io/location/',
    auth: { token },
    transports: ['websocket', 'polling'],
  });
}

export function connectNotificationSocket(token: string): Socket {
  return io({
    path: '/socket.io/notifications/',
    auth: { token },
    transports: ['websocket', 'polling'],
  });
}
