export type ActiveHold = { showtimeId: number; holdToken: string; seats: string[]; expiresAt: string }
const rupees = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' })
export const money = (value: number) => rupees.format(value)

// The API serializes cinema wall time without an offset. Kolkata uses +05:30 year round.
export const cinemaStart = (value: string) => Date.parse(value + '+05:30')
export const dateLabel = (value: string, options: Intl.DateTimeFormatOptions = {
  weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit',
}) => new Intl.DateTimeFormat('en-IN', { ...options, timeZone: 'Asia/Kolkata' }).format(cinemaStart(value))

export function validGroup(value: unknown): value is ActiveHold {
  if (!value || typeof value !== 'object') return false
  const h = value as Partial<ActiveHold>
  return Number.isSafeInteger(h.showtimeId) && Number(h.showtimeId) > 0 &&
    typeof h.holdToken === 'string' && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(h.holdToken) &&
    Array.isArray(h.seats) && h.seats.length > 0 && h.seats.length <= 8 &&
    h.seats.every(s => typeof s === 'string' && s.length > 0) && new Set(h.seats).size === h.seats.length &&
    typeof h.expiresAt === 'string' && Number.isFinite(Date.parse(h.expiresAt))
}

export function liveGroups(groups: ActiveHold[], now: number) {
  return groups.filter(h => validGroup(h) && Date.parse(h.expiresAt) > now)
}

export function selectedGroup(groups: ActiveHold[], selection: string | null) {
  if (selection !== null) return groups.find(h => h.holdToken === selection)
  return groups.length === 1 ? groups[0] : undefined
}

export const API_BASE = import.meta.env?.VITE_API_BASE_URL ?? '/api'
export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) { super(message); this.status = status }
}
export async function api<T>(path: string, init: RequestInit = {}, session?: string | null): Promise<T> {
  const headers = new Headers(init.headers)
  if (init.body) headers.set('Content-Type', 'application/json')
  if (session) headers.set('Authorization', 'Bearer ' + session)
  const response = await fetch(API_BASE + path, { ...init, headers, cache: 'no-store' })
  if (!response.ok) {
    if (response.status === 401 && session && sessionStorage.getItem('luma-token') === session) {
      window.dispatchEvent(new Event('seatsync-session-expired'))
    }
    const error = await response.json().catch(() => ({}))
    throw new ApiError(response.status, response.status === 503 ? 'These seats are busy. Wait a moment and retry.'
      : error.message || (response.status === 401 ? 'Check your email and password.' : 'Request failed. Please try again.'))
  }
  if (response.status === 204) return undefined as T
  return response.json()
}

// Only a submitted confirmation needs a local recovery identity. Ordinary holds come from PostgreSQL.
const journalKey = 'seatsync-pending-confirmation'
export function readAttempt(owner?: number): ActiveHold | null {
  if (!owner) return null
  try {
    const entry = JSON.parse(sessionStorage.getItem(journalKey) || 'null')
    if (entry?.owner === owner && validGroup(entry.hold)) return entry.hold
    sessionStorage.removeItem(journalKey)
  } catch { sessionStorage.removeItem(journalKey) }
  return null
}
export function saveAttempt(owner: number, h: ActiveHold | null) {
  if (h) sessionStorage.setItem(journalKey, JSON.stringify({ owner, hold: h }))
  else sessionStorage.removeItem(journalKey)
}
