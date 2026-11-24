import type { Library } from './model'

export interface User { id: string; username: string }
export interface RemoteLibrary { revision: number; library: Library }

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message) }
}

async function request(path: string, method = 'GET', body?: unknown, account?: string): Promise<Response> {
  const headers = new Headers()
  if (body !== undefined) headers.set('content-type', 'application/json')
  if (account) headers.set('X-Stillnote-Account', account)
  return fetch('/api/' + path, {
    method, headers, credentials: 'same-origin', cache: 'no-store',
    body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(10000),
  })
}

async function ensure(response: Response) {
  if (response.ok) return
  const payload = await response.json().catch(() => null) as { error?: string } | null
  throw new ApiError(response.status, payload?.error ?? 'Stillnote could not complete the request. Try again.')
}

export async function currentUser(): Promise<User | null> {
  const response = await request('account')
  if (response.status === 401) return null
  await ensure(response)
  return (await response.json() as { user: User }).user
}

export async function authenticate(mode: 'login' | 'register', username: string, password: string): Promise<User> {
  const response = await request(mode, 'POST', { username, password })
  await ensure(response)
  return (await response.json() as { user: User }).user
}

export async function endSession(account: string): Promise<void> {
  const response = await request('logout', 'POST', undefined, account)
  await ensure(response)
}

export async function pullLibrary(account: string): Promise<RemoteLibrary> {
  const response = await request('library', 'GET', undefined, account)
  await ensure(response)
  return response.json() as Promise<RemoteLibrary>
}

export async function pushLibrary(account: string, expected: RemoteLibrary): Promise<RemoteLibrary & { conflict: boolean }> {
  const response = await request('library', 'PUT', expected, account)
  if (response.status !== 409) await ensure(response)
  return { ...await response.json() as RemoteLibrary, conflict: response.status === 409 }
}
