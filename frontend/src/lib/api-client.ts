/**
 * Typed port of the legacy js/api-client.js. The backend always answers with the envelope
 * { status: 0, data } | { status: 1, errorMessage, errorCode? }; errors are thrown as ApiError
 * and the UI translates them from `errorCode`, never from `errorMessage`.
 */

/** Key the legacy HTML app used to keep a JWT in localStorage. Never read; only purged. */
const LEGACY_AUTH_TOKEN_KEY = 'foodstack-auth-token'
const LEGACY_ADMIN_SESSION_KEY = 'foodstack-admin-session'
export const API_BASE_STORAGE_KEY = 'foodstack-api-base-url'

export class ApiError extends Error {
  readonly httpStatus: number | null
  readonly errorCode: string

  constructor(message: string, errorCode: string, httpStatus: number | null = null) {
    super(message)
    this.name = 'ApiError'
    this.errorCode = errorCode
    this.httpStatus = httpStatus
  }
}

type Envelope<T> = { status: number; data?: T; errorMessage?: string; errorCode?: string }

type RequestOptions = {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  body?: unknown
  /** Multipart upload; the browser sets the boundary, so no Content-Type here. */
  form?: FormData
  signal?: AbortSignal
  /** Extra request headers (for example `X-Order-Token` for a guest order). */
  headers?: Record<string, string>
  /** Send the request without the session cookies (it carries its own key, such as a guest token). */
  anonymous?: boolean
}

function safeStorage(): Storage | null {
  try {
    return window.localStorage
  } catch {
    return null
  }
}

const CSRF_COOKIE = 'csrf_token'
const CSRF_HEADER = 'X-CSRF-Token'

/**
 * Double-submit CSRF token. The API sets the readable `csrf_token` cookie with the session; every
 * write copies it into a header so the server can tell the request came from this page.
 */
export function readCsrfToken(): string | null {
  if (typeof document === 'undefined') return null
  for (const part of document.cookie.split(';')) {
    const [name, ...rest] = part.trim().split('=')
    if (name === CSRF_COOKIE) return decodeURIComponent(rest.join('='))
  }
  return null
}

export function resolveApiBaseUrl(): string {
  const configured = String(import.meta.env.VITE_API_BASE_URL ?? '').trim()
  const stored = safeStorage()?.getItem(API_BASE_STORAGE_KEY)?.trim()
  const base = configured || stored || '/api'
  return base.replace(/\/+$/, '')
}

/**
 * The session is the HttpOnly `auth_token` cookie, set by the API. The SPA never stores or sends a
 * token: a stale Authorization header (left in localStorage by the old HTML app) would take
 * priority over the cookie on the server and break sign-in with a 401.
 */
export function purgeLegacyAuthStorage(): void {
  const storage = safeStorage()
  storage?.removeItem(LEGACY_AUTH_TOKEN_KEY)
  storage?.removeItem(LEGACY_ADMIN_SESSION_KEY)
}

async function parseJson(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

function isEnvelope(payload: unknown): payload is Envelope<unknown> {
  return typeof payload === 'object' && payload !== null && 'status' in payload
}

export async function request<T = unknown>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = 'GET', body, form, signal, anonymous = false } = options
  const headers: Record<string, string> = { Accept: 'application/json', ...options.headers }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  if (method !== 'GET' && !anonymous) {
    const csrf = readCsrfToken()
    if (csrf) headers[CSRF_HEADER] = csrf
  }

  // An API on another origin (Pages + API subdomain) needs the cookies sent explicitly.
  const base = resolveApiBaseUrl()
  const withSession = /^https?:\/\//i.test(base) ? 'include' : 'same-origin'
  const credentials = anonymous ? 'omit' : withSession

  let response: Response
  try {
    response = await fetch(`${base}${path.startsWith('/') ? path : `/${path}`}`, {
      method,
      headers,
      credentials,
      body: form ?? (body === undefined ? undefined : JSON.stringify(body)),
      signal,
    })
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error
    throw new ApiError('API is unreachable.', 'NETWORK_ERROR')
  }

  const payload = await parseJson(response)

  if (!response.ok) {
    const envelope = isEnvelope(payload) ? payload : null
    throw new ApiError(
      envelope?.errorMessage ?? `API request failed (${response.status}).`,
      envelope?.errorCode ?? `HTTP_${response.status}`,
      response.status,
    )
  }

  if (isEnvelope(payload)) {
    if (Number(payload.status) !== 0) {
      throw new ApiError(
        payload.errorMessage ?? 'API returned an error response.',
        payload.errorCode ?? 'API_STATUS_ERROR',
        response.status,
      )
    }
    return (payload.data ?? payload) as T
  }

  return payload as T
}
