export type Seat = { id: number; label: string; row: string; number: number; status: 'AVAILABLE' | 'HELD' | 'BOOKED'; price: number }
export type Snapshot = { seats: Seat[]; refreshAfterMs: number | null }
export type FeedStatus = 'Connecting' | 'Live' | 'Periodic refresh'

interface FeedOptions {
  connect: () => WebSocket
  load: (signal: AbortSignal) => Promise<Snapshot>
  display: (seats: Seat[]) => void
  status: (status: FeedStatus) => void
  error: () => void
  visibility: Pick<Document, 'hidden' | 'addEventListener' | 'removeEventListener'>
}

// Each show selection owns its socket, its fetch queue, and all of its timers.
export function openSeatFeed(show: number, options: FeedOptions) {
  const abort = new AbortController()
  let socket: WebSocket | undefined
  let reading = false, dirty = false, live = false, retryMs = 500
  let expiry: ReturnType<typeof setTimeout>, retry: ReturnType<typeof setTimeout>, heartbeat: ReturnType<typeof setTimeout>
  let reconcile: ReturnType<typeof setTimeout>

  function scheduleCheck() {
    clearTimeout(reconcile)
    const delay = live ? 45000 : 12000
    reconcile = setTimeout(() => { refresh(); scheduleCheck() }, delay + Math.random() * 2000)
  }

  async function refresh() {
    if (abort.signal.aborted || options.visibility.hidden) return
    if (reading) { dirty = true; return }
    reading = true
    try {
      do {
        dirty = false
        const snapshot = await options.load(abort.signal)
        if (abort.signal.aborted) return
        if (dirty) continue
        options.display(snapshot.seats)
        clearTimeout(expiry)
        if (snapshot.refreshAfterMs !== null) {
          expiry = setTimeout(refresh, Math.max(25, snapshot.refreshAfterMs))
        }
      } while (dirty)
    } catch {
      if (!abort.signal.aborted) options.error()
    } finally { reading = false }
  }

  function offline() {
    live = false
    options.status('Periodic refresh')
    scheduleCheck()
  }
  function reconnect() {
    if (abort.signal.aborted) return
    offline()
    retry = setTimeout(connect, retryMs + Math.random() * 250)
    retryMs = Math.min(15000, retryMs * 2)
  }
  function connect() {
    let ws: WebSocket
    try { ws = options.connect() } catch { reconnect(); return }
    socket = ws
    ws.onmessage = ({ data }) => {
      if (abort.signal.aborted || socket !== ws) return
      let event
      try { event = JSON.parse(data) } catch { return }
      if (!event || typeof event !== 'object') return
      if (event.type === 'READY') {
        refresh()
        clearTimeout(heartbeat)
        heartbeat = setTimeout(offline, 15000)
      } else if (event.type === 'HEARTBEAT') {
        if (!live) { live = true; retryMs = 500; options.status('Live'); scheduleCheck(); refresh() }
        clearTimeout(heartbeat)
        heartbeat = setTimeout(offline, 15000)
      } else if (event.showtimeId === show && ['HELD','RELEASED','BOOKED'].includes(event.type)) {
        refresh()
      }
    }
    ws.onclose = () => {
      if (socket !== ws || abort.signal.aborted) return
      socket = undefined
      clearTimeout(heartbeat)
      reconnect()
    }
    ws.onerror = () => ws.close()
  }

  function visible() { if (!options.visibility.hidden) refresh() }
  options.visibility.addEventListener('visibilitychange', visible)
  options.status('Connecting')
  connect()
  refresh()
  scheduleCheck()
  return {
    refresh,
    close() {
      abort.abort()
      clearTimeout(expiry); clearTimeout(retry); clearTimeout(heartbeat); clearTimeout(reconcile)
      options.visibility.removeEventListener('visibilitychange', visible)
      socket?.close()
    },
  }
}
