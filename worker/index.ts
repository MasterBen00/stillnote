import { authenticate, matchingAccount, signedIn, signOut } from './auth.ts'
import { HttpError, protectOrigin, requireMethod, response } from './http.ts'
import { libraryResponse, syncResponse } from './library.ts'
import type { Env } from './types.ts'
export { PasswordHasher } from './password.ts'

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url)
    if (url.pathname !== '/api' && !url.pathname.startsWith('/api/')) {
      return env.ASSETS.fetch(request)
    }

    try {
      protectOrigin(request, url)
      switch (url.pathname) {
        case '/api/register':
        case '/api/login':
          requireMethod(request, 'POST')
          return await authenticate(request, url, env, url.pathname === '/api/register')

        case '/api/logout':
          requireMethod(request, 'POST')
          return await signOut(request, url, env)

        case '/api/account': {
          requireMethod(request, 'GET')
          const account = await signedIn(request, url, env)
          if (!account) throw new HttpError(401, 'Sign in to your Stillnote account.')
          return response({ user: { id: account.id, username: account.username } })
        }

        case '/api/library': {
          requireMethod(request, 'GET', 'PUT')
          const account = matchingAccount(request, await signedIn(request, url, env))
          return await libraryResponse(request, env, account.id)
        }

        case '/api/sync': {
          requireMethod(request, 'GET', 'PUT')
          const account = matchingAccount(request, await signedIn(request, url, env))
          return await syncResponse(request, url, env, account.id)
        }

        default:
          throw new HttpError(404, 'This endpoint is unavailable.')
      }
    } catch (error) {
      if (error instanceof HttpError) return response({ error: error.message }, error.status, error.headers)
      console.error('Stillnote API request failed', url.pathname)
      return response({ error: 'Stillnote could not complete your request. Try again.' }, 500)
    }
  },
}
