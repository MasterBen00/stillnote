// The binding surface used by the API, shared by workerd and SQLite tests.
export interface Statement {
  bind(...values: (string | number | null)[]): Statement
  first<T>(): Promise<T | null>
  run(): Promise<unknown>
}

export interface Env {
  DB: { prepare(sql: string): Statement }
  ASSETS: { fetch(request: Request): Response | Promise<Response> }
  PASSWORD_HASHER?: { getByName(name: string): { fetch(url: string, options: RequestInit): Promise<Response> } }
}

export interface User {
  id: string
  username: string
}
