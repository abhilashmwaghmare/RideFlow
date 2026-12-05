import { io, type Socket } from 'socket.io-client';

const API_BASE = '/api';

export interface AuthUser {
  id: string;
  email: string;
  fullName: string;
  phone: string;
  role: 'customer' | 'driver' | 'admin';
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {},
  token?: string | null
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options.headers as Record<string, string>) || {}),
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(`${API_BASE}${path}`, { ...options, headers });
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
