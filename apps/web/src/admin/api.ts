/** Admin API client: same-origin cookie session + CSRF header on every state-changing call. */
export const BASE = (import.meta.env.PUBLIC_API_BASE || '/api') + '/admin';
let csrf = '';

export function setCsrf(token: string) { csrf = token; }

export class ApiError extends Error {
  constructor(message: string, public status: number, public issues: string[] = [], public code?: string) { super(message); }
}

export async function req<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (method !== 'GET') headers['x-csrf-token'] = csrf;
  const r = await fetch(BASE + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), credentials: 'include' });
  const j = await r.json().catch(() => ({}));
  if (j.code === 'two_step_setup') window.dispatchEvent(new Event('gl:two-step'));
  if (r.status === 401 && path !== '/login' && path !== '/login/code' && path !== '/me') window.dispatchEvent(new Event('gl:logout'));
  if (!r.ok) throw new ApiError(j.error || `HTTP ${r.status}`, r.status, (j.issues || []).map((i: any) => (typeof i === 'string' ? i : `${i.path}: ${i.message}`)), j.code);
  return j as T;
}

export const get = <T = any>(p: string) => req<T>('GET', p);
export const post = <T = any>(p: string, b?: unknown) => req<T>('POST', p, b ?? {});
export const put = <T = any>(p: string, b?: unknown) => req<T>('PUT', p, b ?? {});
export const del = <T = any>(p: string) => req<T>('DELETE', p);

export type Role = 'super_admin' | 'manager' | 'viewer';
export interface User { id: string; email: string; name: string | null; role: Role }
/** Two-step login of the person signed in. */
export interface TwoStep { on: boolean; on_at: number | null; recovery_left: number; required: boolean }
export const can = (u: User | null, min: Role) => !!u && ({ viewer: 1, manager: 2, super_admin: 3 }[u.role] >= { viewer: 1, manager: 2, super_admin: 3 }[min]);
