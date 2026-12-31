import { useCallback, useEffect, useLayoutEffect, useRef, useMemo, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'

import { openSeatFeed, type Seat, type FeedStatus } from './seatFeed'

import { api, API_BASE, ApiError, money, dateLabel, cinemaStart, liveGroups, selectedGroup, readAttempt, saveAttempt, type ActiveHold } from './checkout'

// Preserve the venue stored in historical receipts and the original demo migrations.
function venueLabel(venue: string) {
  return venue === 'Luma Cinemas · Hyderabad' ? 'SeatSync Cinemas · Hyderabad' : venue
}

type Movie = { id: number; title: string; genre: string; runtimeMinutes: number; rating: string; language: string; synopsis: string; posterTheme: string }
type Showtime = { id: number; movieId: number; movieTitle: string; startsAt: string; venue: string; screenName: string }
type User = { id: number; name: string; email: string }
type AuthResponse = { token: string; tokenType: string; expiresInSeconds: number; user: User }
type Booking = { id: number; bookingCode: string; movieTitle: string; startsAt: string; venue: string; screenName: string; seats: string[]; totalAmount: number; bookedAt: string }
const rowLetters = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']

function AuthDialog({ close, children }: { close: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    return () => element?.close()
  }, [])
  return <dialog ref={dialog} className="auth-modal" aria-labelledby="auth-title" onCancel={close}>{children}</dialog>
}

export default function App() {
  const [movies, setMovies] = useState<Movie[]>([])
  const [shows, setShows] = useState<Showtime[]>([])
  const [selectedMovie, setSelectedMovie] = useState<Movie | null>(null)
  const [activeShow, setActiveShow] = useState<Showtime | null>(null)
  const [seats, setSeats] = useState<Seat[]>([])
  const [picked, setPicked] = useState<string[]>([])
  const [groups, setGroups] = useState<ActiveHold[]>([])
  const [choice, setChoice] = useState<string | null>(null)
  const [now, setNow] = useState(Date.now)
  const [recovering, setRecovering] = useState(false)
  const [recoveryFailed, setRecoveryFailed] = useState(false)
  const recoveryVersion = useRef(0)
  const recoveryShow = useRef<number | undefined>(undefined)
  const historyVersion = useRef(0)
  const authRequest = useRef<AbortController | null>(null)
  const submitting = useRef(false)
  const selectionRef = useRef<string[]>([])
  const [day, setDay] = useState('')
  const [historyFailed, setHistoryFailed] = useState(false)
  const [historyLoading, setHistoryLoading] = useState(false)
  const [bookings, setBookings] = useState<Booking[]>([])
  const [token, setToken] = useState<string | null>(() => sessionStorage.getItem('luma-token'))
  const [user, setUser] = useState<User | null>(() => {
    const raw = sessionStorage.getItem('luma-user')
    try { return raw ? JSON.parse(raw) as User : null } catch { return null }
  })
  const [activePage, setActivePage] = useState<'discover' | 'tickets'>('discover')
  const [authOpen, setAuthOpen] = useState(false)
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login')
  const [pendingHold, setPendingHold] = useState(false)
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [toast, setToast] = useState('')

  const [attempt, setAttempt] = useState(() => token ? readAttempt(user?.id) : null)
  const owned = liveGroups(groups, now)
  const forShow = owned.filter(h => h.showtimeId === activeShow?.id)
  const selectedHold = selectedGroup(forShow, choice)
  const heldLabels = new Set(seats.filter(s => s.status === 'HELD').map(s => s.label))
  const inconsistentGroup = seats.length > 0 && forShow.some(h => h.seats.some(label => !heldLabels.has(label)))
  const hold = selectedHold?.seats.every(label => heldLabels.has(label)) ? selectedHold : undefined
  const secondsLeft = hold ? Math.max(0, Math.ceil((Date.parse(hold.expiresAt) - now) / 1000)) : 0
  const closed = !!activeShow && cinemaStart(activeShow.startsAt) <= now
  const isCurrent = (session: string) => sessionStorage.getItem('luma-token') === session

  const recover = useCallback(async (session: string) => {
    const version = ++recoveryVersion.current
    setRecovering(true); setRecoveryFailed(false)
    try {
      const rows = await api<ActiveHold[]>('/holds/me', {}, session)
      if (version !== recoveryVersion.current || !isCurrent(session)) return
      const timestamp = Date.now()
      const live = liveGroups(rows, timestamp)
      const matches = live.filter(h => h.showtimeId === recoveryShow.current)
      // Pin even a single restored group so a later refresh cannot replace it.
      if (matches.length) setChoice(current => current ?? (matches.length === 1 ? matches[0].holdToken : ''))
      setGroups(live); setNow(timestamp)
    } catch {
      if (version === recoveryVersion.current && isCurrent(session)) setRecoveryFailed(true)
    } finally {
      if (version === recoveryVersion.current) setRecovering(false)
    }
  }, [])
  useLayoutEffect(() => {
    recoveryShow.current = activeShow?.id
    if (!token) return
    const visible = () => { if (!document.hidden) void recover(token) }
    void recover(token)
    document.addEventListener('visibilitychange', visible)
    return () => {
      recoveryVersion.current++
      document.removeEventListener('visibilitychange', visible)
    }
  }, [token, activeShow?.id, activePage, recover])
  // The public map can disprove an old hold (for example, a release on a
  // second device). Only the authenticated endpoint can establish ownership.
  useEffect(() => {
    if (token && inconsistentGroup && !busy) void recover(token)
  }, [token, activeShow?.id, inconsistentGroup, busy, recover])
  useLayoutEffect(() => { selectionRef.current = picked }, [picked])

  const refreshCatalog = useCallback(async () => {
    setLoading(true)
    try {
      const [movieData, showData] = await Promise.all([api<Movie[]>('/movies'), api<Showtime[]>('/shows')])
      setMovies(movieData); setShows(showData); setError('')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not connect to the cinema service.')
    } finally { setLoading(false) }
  }, [])

  const feed = useRef<(ReturnType<typeof openSeatFeed> & { show: number }) | null>(null)
  const [feedStatus, setFeedStatus] = useState<FeedStatus>('Connecting')
  const [snapshotError, setSnapshotError] = useState(false)
  const showId = activePage === 'discover' ? activeShow?.id : undefined
  useLayoutEffect(() => {
    if (!showId) return
    setSnapshotError(false)
    const base = new URL(API_BASE, window.location.href)
    const url = new URL('/ws/shows/' + showId, base)
    url.protocol = base.protocol === 'https:' ? 'wss:' : 'ws:'
    const subscription = openSeatFeed(showId, {
      connect: () => new WebSocket(url),
      visibility: document,
      status: setFeedStatus,
      error: () => setSnapshotError(true),
      load: async signal => {
        const response = await fetch(API_BASE + '/shows/' + showId + '/seats', { signal, cache: 'no-store' })
        if (!response.ok) throw new Error('Seat map unavailable')
        const delay = response.headers.get('X-Seat-Refresh-After-Ms')
        return { seats: await response.json() as Seat[], refreshAfterMs: delay === null ? null : Number(delay) }
      },
      display: rows => {
        setNow(Date.now())
        setSeats(rows)
        setSnapshotError(false)
        const kept = selectionRef.current.filter(label => rows.some(seat => seat.label === label && seat.status === 'AVAILABLE'))
        if (kept.length < selectionRef.current.length && !submitting.current) {
          setToast('Availability changed. Unavailable seats were removed from your selection.')
        }
        selectionRef.current = kept
        setPicked(kept)
      },
    })
    feed.current = { ...subscription, show: showId }
    return () => { feed.current = null; subscription.close() }
  }, [showId])
  const refreshSeats = useCallback(async (id: number) => {
    if (feed.current?.show === id) await feed.current.refresh()
  }, [])

  const refreshBookings = useCallback(async (session: string) => {
    const version = ++historyVersion.current
    const current = () => version === historyVersion.current && isCurrent(session)
    setHistoryFailed(false); setHistoryLoading(true)
    try {
      const result = await api<Booking[]>('/bookings/me', {}, session)
      if (current()) setBookings(result)
    } catch (e) {
      if (current()) { setHistoryFailed(true); setError(e instanceof Error ? e.message : 'Could not load tickets.') }
    } finally { if (current()) setHistoryLoading(false) }
  }, [])

  useEffect(() => { void refreshCatalog() }, [refreshCatalog])
  useEffect(() => {
    if (selectedMovie) document.getElementById('show-picker')?.scrollIntoView({ block: 'start' })
  }, [selectedMovie])
  useEffect(() => {
    if (activeShow) document.getElementById('seat-picker')?.scrollIntoView({ block: 'start' })
  }, [activeShow])
  useEffect(() => {
    if (!selectedMovie && !groups.length) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [selectedMovie, groups.length])
  // A countdown tick can land just after the server deadline. Schedule the
  // boundary separately so expiry and a fresh seat snapshot agree immediately.
  useEffect(() => {
    const timestamp = Date.now()
    const deadlines = groups.map(h => Date.parse(h.expiresAt))
    if (activeShow) deadlines.push(cinemaStart(activeShow.startsAt))
    const next = Math.min(...deadlines.filter(time => time > now))
    if (!Number.isFinite(next)) return
    const timer = window.setTimeout(() => setNow(Date.now()), Math.max(0, next - timestamp))
    return () => clearTimeout(timer)
  }, [groups, activeShow, now])
  useEffect(() => {
    if (!groups.some(h => Date.parse(h.expiresAt) <= now)) return
    setGroups(current => liveGroups(current, now))
    setToast('A reservation expired. Select available seats to reserve again.')
    if (activeShow) void refreshSeats(activeShow.id)
  }, [groups, now, activeShow, refreshSeats])
  useEffect(() => {
    if (!toast) return
    const id = window.setTimeout(() => setToast(''), 3600)
    return () => window.clearTimeout(id)
  }, [toast])

  const currentShows = useMemo(() => selectedMovie ? shows.filter(show => show.movieId === selectedMovie.id) : [], [selectedMovie, shows])
  const seatsByRow = useMemo(() => rowLetters.map(row => ({ row, seats: seats.filter(seat => seat.row === row).sort((a, b) => a.number - b.number) })).filter(group => group.seats.length), [seats])

  function chooseMovie(movie: Movie) {
    setDay(shows.find(s => s.movieId === movie.id)?.startsAt.slice(0, 10) ?? ''); setSelectedMovie(movie); setActiveShow(null); setSeats([]); setPicked([]); setChoice(null); setError('')
  }

  function chooseShow(show: Showtime) {
    if (show.id === activeShow?.id) return
    setSeats([])
    setActiveShow(show); setPicked([]); setChoice(null); setError('')
  }

  function toggleSeat(seat: Seat) {
    if (closed || forShow.length || recovering || seat.status !== 'AVAILABLE') return
    setPicked(current => current.includes(seat.label) ? current.filter(label => label !== seat.label) : current.length >= 8 ? current : [...current, seat.label])
  }

  async function createHold(authToken = token) {
    if (!activeShow || picked.length === 0) return
    if (!authToken) { setPendingHold(true); setAuthMode('login'); setAuthOpen(true); return }
    if (submitting.current) return
    if (Date.now() >= cinemaStart(activeShow.startsAt)) {
      setNow(Date.now()); setError('Booking closed at show start. Choose a later show.'); return
    }
    submitting.current = true
    const origin = feed.current
    setBusy(true); setError('')
    try {
      const newHold = await api<Omit<ActiveHold, "showtimeId">>(`/shows/${activeShow.id}/holds`, { method: 'POST', body: JSON.stringify({ seats: picked }) }, authToken)
      if (!isCurrent(authToken)) return
      setGroups(current => [...current.filter(h => h.holdToken !== newHold.holdToken), { ...newHold, showtimeId: activeShow.id }])
      void recover(authToken)
      if (feed.current !== origin) return
      setNow(Date.now()); setChoice(newHold.holdToken); setPicked([]); setToast(`Seats ${newHold.seats.join(', ')} are held for five minutes.`)
      await refreshSeats(activeShow.id)
    } catch (e) {
      if (!isCurrent(authToken) || feed.current !== origin) return
      setError(e instanceof Error ? e.message : 'Could not hold these seats.')
      void recover(authToken)
      await refreshSeats(activeShow.id)
    } finally { submitting.current = false; setBusy(false) }
  }

  async function submitAuth(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (authRequest.current) return
    const request = new AbortController()
    authRequest.current = request
    setBusy(true); setError('')
    try {
      const path = authMode === 'register' ? '/auth/register' : '/auth/login'
      const body = authMode === 'register' ? { name, email, password } : { email, password }
      const auth = await api<AuthResponse>(path, { method: 'POST', body: JSON.stringify(body), signal: request.signal }, '')
      if (request.signal.aborted) return
      sessionStorage.setItem('luma-token', auth.token); sessionStorage.setItem('luma-user', JSON.stringify(auth.user))
      setToken(auth.token); setUser(auth.user); setAuthOpen(false); setPassword(''); setToast(`Welcome${auth.user.name ? `, ${auth.user.name.split(' ')[0]}` : ''}. You're signed in.`)
      setAttempt(readAttempt(auth.user.id))
      if (pendingHold) { setPendingHold(false); await createHold(auth.token) }
      await refreshBookings(auth.token)
    } catch (e) {
      if (!request.signal.aborted) setError(e instanceof Error ? e.message : 'Authentication failed.')
    } finally {
      if (authRequest.current === request) { authRequest.current = null; setBusy(false) }
    }
  }

  function closeAuth() {
    if (authRequest.current) {
      authRequest.current.abort()
      authRequest.current = null
      setBusy(false)
    }
    setPendingHold(false); setPassword(''); setAuthOpen(false)
  }

  async function checkout(action: 'release' | 'confirm', group: ActiveHold) {
    if (!token || !user || submitting.current || !isCurrent(token)) return
    const retry = action === 'confirm' && attempt?.holdToken === group.holdToken
    if (!retry && ((action === 'confirm' && activeShow && Date.now() >= cinemaStart(activeShow.startsAt)) || Date.now() >= Date.parse(group.expiresAt))) {
      setError('This reservation is no longer open. Refresh your seats.'); void recover(token); return
    }
    submitting.current = true
    const origin = feed.current
    setBusy(true); setError('')
    try {
      if (action === 'confirm') {
        saveAttempt(user.id, group); setAttempt(group)
        const receipt = await api<Booking>('/holds/confirm', { method: 'POST', body: JSON.stringify({ holdToken: group.holdToken }) }, token)
        if (!isCurrent(token)) return
        saveAttempt(user.id, null); setAttempt(null)
        setBookings(current => [receipt, ...current.filter(b => b.id !== receipt.id)])
        setToast('Booking confirmed · ' + receipt.bookingCode)
        if (feed.current === origin) setActivePage('tickets')
        void refreshBookings(token)
      } else {
        await api<void>('/holds/' + group.holdToken, { method: 'DELETE' }, token)
        if (!isCurrent(token)) return
        setToast('Seats released.')
      }
      setGroups(current => current.filter(h => h.holdToken !== group.holdToken))
      if (feed.current === origin) { setChoice(''); setPicked([]) }
      void recover(token)
    } catch (e) {
      if (!isCurrent(token)) return
      if (action === 'confirm' && e instanceof ApiError && [400, 409].includes(e.status)) {
        saveAttempt(user.id, null); setAttempt(null); void recover(token)
      }
      setError(e instanceof ApiError ? e.message : action === 'confirm'
        ? 'Confirmation response unavailable. Retry the original confirmation to retrieve your receipt.'
        : 'Release response unavailable. Check your reservation and retry.')
    } finally {
      submitting.current = false; setBusy(false)
      if (origin && feed.current === origin) void origin.refresh()
    }
  }

  function signOut(expired = false) {
    closeAuth()
    historyVersion.current++
    recoveryVersion.current++
    sessionStorage.removeItem('luma-token'); sessionStorage.removeItem('luma-user')
    if (!expired && user) saveAttempt(user.id, null)
    setToken(null); setUser(null); setBookings([]); setGroups([]); setChoice(null); setAttempt(null)
    setRecovering(false); setRecoveryFailed(false); setHistoryLoading(false); setPicked([]); setPendingHold(false)
    setPassword(''); setEmail(''); setError(''); setAuthMode('login'); setAuthOpen(expired)
    setToast(expired ? 'Your session expired. Sign in to recover your reservations.' : 'You have signed out.')
  }
  useEffect(() => {
    const expired = () => signOut(true)
    window.addEventListener('seatsync-session-expired', expired)
    return () => window.removeEventListener('seatsync-session-expired', expired)
  }, [user])

  async function showTickets() {
    if (!token) { setAuthMode('login'); setAuthOpen(true); return }
    setActivePage('tickets'); await refreshBookings(token)
    document.getElementById('main-content')?.scrollIntoView({ behavior: 'smooth' })
  }

  function resume(h: ActiveHold) {
    const show = shows.find(s => s.id === h.showtimeId)
    const movie = movies.find(m => m.id === show?.movieId)
    if (!show || !movie) return
    if (show.id === showId) {
      setChoice(h.holdToken)
      document.getElementById('seat-picker')?.scrollIntoView({ block: 'start' })
      if (token) void recover(token)
      return
    }
    setActivePage('discover'); chooseMovie(movie); setDay(show.startsAt.slice(0,10))
    setActiveShow(show); setChoice(h.holdToken)
  }
  const dates = [...new Set(currentShows.map(s => s.startsAt.slice(0,10)))]
  const ownSeats = new Set(forShow.flatMap(h => h.seats))
  const orderLabels = hold?.seats ?? picked
  const orderSeats = seats.filter(s => orderLabels.includes(s.label))
  const feedback = error && !authOpen && <div className="feedback" role="alert">{error} <button onClick={() => setError('')}>Dismiss</button></div>
  const retryPanel = attempt && <section className="reservation-strip"><h2>Pending confirmation</h2><p>{shows.find(s => s.id === attempt.showtimeId)?.movieTitle} · Seats {attempt.seats.join(', ')}</p>
        <button className="button button-primary" disabled={busy} onClick={() => void checkout('confirm', attempt)}>Retry original confirmation</button></section>
  return <div className="app-shell">
    <header className="site-header">
      <a className="brand" href="#top" onClick={() => setActivePage('discover')} aria-label="SeatSync home"><span className="brand-mark" aria-hidden="true">S</span><span>SeatSync</span></a>
      <nav className="main-nav" aria-label="Main navigation">
        <button className={activePage === 'discover' ? 'nav-link active' : 'nav-link'} onClick={() => setActivePage('discover')}>Discover</button>
        <button className={activePage === 'tickets' ? 'nav-link active' : 'nav-link'} onClick={() => void showTickets()}>My tickets</button>
      </nav>
      <div className="header-account">
        {user ? <><span className="user-greeting">Hey, {user.name.split(' ')[0]}</span><button className="avatar-button" aria-label="Sign out" onClick={() => signOut()} title="Sign out">{user.name.charAt(0).toUpperCase()}</button></> : <button className="button button-outline header-signin" onClick={() => { setAuthMode('login'); setAuthOpen(true) }}>Sign in <span aria-hidden>↗</span></button>}
      </div>
    </header>

    <main id="main-content">
      {!showId && feedback}
      {(!showId || attempt?.showtimeId !== showId) && retryPanel}
      {token && recoveryFailed && <div className="feedback" role="alert">Could not check active reservations. <button onClick={() => void recover(token)}>Retry recovery</button></div>}
      {owned.length > 0 && <section className="reservation-strip" aria-label="Active reservations"><h2>Your active reservations</h2>
        {owned.map(h => { const slot = shows.find(s => s.id === h.showtimeId)
          return slot && <button className="button button-outline" disabled={busy} key={h.holdToken} onClick={() => resume(h)}>{slot.movieTitle} · {dateLabel(slot.startsAt)} · {h.seats.join(', ')}</button>
        })}</section>}
      {activePage === 'discover' ? <>
        <section className="hero" id="top">
          <div className="hero-copy"><h1>Your cinema<br/><span>box office.</span></h1>
            <p>Explore the programme, check live availability and reserve your seats.</p>
            <a className="button button-primary hero-cta" href="#now-showing">Browse films ↓</a></div>
          {movies[0] && <button className={'feature-poster poster-theme-' + movies[0].posterTheme} onClick={() => chooseMovie(movies[0])}>
            <span className={'movie-art art-' + movies[0].posterTheme} aria-hidden="true"><i className="art-orbit"/><i className="art-disc"/><i className="art-ridge"/></span>
            <span className="feature-caption"><small>Featured film</small><strong>{movies[0].title}</strong><span>View showtimes ↗</span></span></button>}
        </section>
        <section className="content-section movies-section" id="now-showing">
          <div className="section-heading"><div><h2>Now showing<span className="heading-dot">.</span></h2></div></div>
          {loading ? <div className="loading-grid">{[1, 2, 3].map(i => <div className="skeleton-card" key={i}/>)}</div> : movies.length === 0 ? <div className="empty-state"><span>✳</span><h3>No showtimes on the board yet.</h3><p>Check back soon or reload the programme.</p><button className="button button-outline" onClick={() => void refreshCatalog()}>Reload catalogue</button></div> : <div className="movie-grid">
            {movies.map((movie) => <article className={`movie-card theme-${movie.posterTheme}`} key={movie.id}>
              <div className={`movie-poster poster-theme-${movie.posterTheme}`}>
                <div className="poster-grain"/>
                <div className={`movie-art art-${movie.posterTheme}`}><span className="art-orbit"/><span className="art-disc"/><span className="art-ridge ridge-one"/><span className="art-ridge ridge-two"/><span className="art-star">✦</span></div>
                <div className="poster-bottom"><span>{movie.genre.split('/')[0].trim().toUpperCase()}</span><span>{movie.runtimeMinutes} MIN</span></div>
                <div className="rating-stamp">{movie.rating}</div>
              </div>
              <div className="movie-details"><div className="movie-title-line"><h3>{movie.title}</h3><span className="movie-language">{movie.language}</span></div><p>{movie.genre} <span>·</span> {movie.runtimeMinutes} min</p><p className="movie-synopsis">{movie.synopsis}</p><button className="text-action" onClick={() => chooseMovie(movie)}>Find a showtime <span>↗</span></button></div>
            </article>)}
          </div>}
        </section>

        {selectedMovie && <section className="content-section booking-section" id="show-picker">
          <div className="section-heading"><div><span className="section-kicker">SHOWTIMES</span><h2>Pick a show<span className="heading-dot">.</span></h2></div><button className="subtle-action" onClick={() => { setSelectedMovie(null); setActiveShow(null); setChoice(null) }}>Close ×</button></div>
          <div className="selected-film-banner"><div className={`mini-poster poster-theme-${selectedMovie.posterTheme}`}><span>{selectedMovie.title.split(' ').map(w => w[0]).slice(0, 3).join('')}</span></div><div><span className="section-kicker">SELECTED FILM</span><h3>{selectedMovie.title}</h3><p>{selectedMovie.genre} · {selectedMovie.runtimeMinutes} min · {selectedMovie.rating}</p></div></div>
          {dates.length > 0 && <label className="date-select">Cinema date · India Standard Time
            <select value={day} onChange={e => { setDay(e.target.value); setActiveShow(null); setSeats([]); setPicked([]); setChoice(null) }}>
              {dates.map(d => <option key={d} value={d}>{dateLabel(d + 'T12:00:00', { weekday: 'long', day: 'numeric', month: 'long' })}</option>)}
            </select></label>}
          {currentShows.length === 0 ? <div className="empty-state compact"><p>No upcoming showtimes are available for this movie.</p></div> : <div className="showtime-grid">{currentShows.filter(s => s.startsAt.startsWith(day)).map(show => <button disabled={cinemaStart(show.startsAt) <= now} key={show.id} className={`showtime-card ${activeShow?.id === show.id ? 'chosen' : ''}`} onClick={() => void chooseShow(show)}><span className="show-date">{dateLabel(show.startsAt, { weekday: 'short', day: 'numeric', month: 'short' })}</span><strong>{dateLabel(show.startsAt, { hour: 'numeric', minute: '2-digit' })}</strong><span>{cinemaStart(show.startsAt) <= now ? 'Show started' : show.screenName}</span><small>{venueLabel(show.venue)}</small><span className="show-arrow">↗</span></button>)}</div>}
        </section>}

        {activeShow && <section className="content-section seat-section" id="seat-picker">
          <div className="section-heading"><div><span className="section-kicker">SEAT MAP</span><h2>Choose your seats<span className="heading-dot">.</span></h2><p className="section-subtitle">{activeShow.movieTitle} · {dateLabel(activeShow.startsAt)} · {activeShow.screenName}</p></div><span className="seat-limit">UP TO 8 SEATS · <span role="status">{snapshotError ? 'Seat map unavailable · retrying' : <><span>{feedStatus}</span>{feedStatus === 'Periodic refresh' && ' · reconnecting live updates'}</>}</span></span></div>
          <div className="seat-layout">
            <div className="seat-main"><div className="screen-wrap"><div className="screen-glow"/><div className="screen-shape"/><span>SCREEN THIS WAY</span></div>
              {seats.length === 0 && <p role="status">{snapshotError ? 'Retrying seat map…' : 'Loading seats…'}</p>}
              <div className="seat-map">{seatsByRow.map(group => <div className="seat-row" key={group.row}>
                <span className="row-label">{group.row}</span><div className="seat-row-items">{group.seats.map(seat => {
                  const state = seat.status === 'BOOKED' ? 'booked' : ownSeats.has(seat.label) && seat.status === 'HELD' ? 'yours'
                    : seat.status === 'HELD' ? 'held' : picked.includes(seat.label) ? 'selected' : 'available'
                  return <button key={seat.label} className={'seat ' + state} aria-pressed={state === 'selected'}
                    aria-label={'Seat ' + seat.label + ', ' + state + ', ' + money(seat.price)} title={seat.label + ' · ' + money(seat.price)}
                    disabled={closed || recovering || !!forShow.length || busy || seat.status !== 'AVAILABLE' || (picked.length >= 8 && state !== 'selected')}
                    onClick={() => toggleSeat(seat)}>{seat.number}</button>
                })}</div><span className="row-label">{group.row}</span></div>)}</div>
              <div className="seat-legend">{[['available','Available'],['selected','Selected'],['yours','Your hold'],['held','Other hold'],['booked','Booked']].map(([style,label]) => <span key={style}><i className={'legend-seat ' + style}/>{label}</span>)}</div>
            </div>
            <aside className="order-summary"><span className="section-kicker">YOUR ORDER</span><h3>{hold ? 'Your reservation' : picked.length ? `${picked.length} seat${picked.length > 1 ? 's' : ''} selected` : 'Choose your seats'}</h3><p className="summary-show-name">{activeShow.movieTitle}</p><p className="summary-show-time">{dateLabel(activeShow.startsAt)}<br/>{venueLabel(activeShow.venue)}</p>
              {recovering && <p role="status">Checking your active reservations…</p>}
              {forShow.length > 0 && (!hold || forShow.length > 1) && <fieldset className="group-picker"><legend>Choose a reservation</legend>{forShow.map(h => <button disabled={busy} key={h.holdToken} aria-pressed={hold?.holdToken === h.holdToken} onClick={() => setChoice(h.holdToken)}>{h.seats.join(', ')}</button>)}</fieldset>}
              {feedback}
              {attempt?.showtimeId === showId && retryPanel}
              <div className="summary-seats"><span>Selected seats ({orderLabels.length}/8)</span>{orderSeats.map(s => <strong key={s.label}>{s.label} · {money(s.price)}</strong>)}</div>
              <div className="summary-total"><span>Total</span><strong>{orderLabels.length !== orderSeats.length ? 'Loading…' : money(orderSeats.reduce((sum, seat) => sum + seat.price, 0))}</strong></div>
              {hold ? <><div className={`hold-clock ${secondsLeft < 60 ? 'urgent' : ''}`}><span>◷</span><div><strong>{Math.floor(secondsLeft / 60)}:{String(secondsLeft % 60).padStart(2, '0')}</strong><small>{secondsLeft < 60 ? 'Less than a minute left' : 'Time left to confirm'}</small></div></div><button className="button button-primary full-width" disabled={busy || !!attempt || recovering || recoveryFailed || closed || secondsLeft === 0 || orderSeats.length !== orderLabels.length} onClick={() => void checkout('confirm', hold)}>{busy ? 'Confirming…' : 'Confirm booking'} <span>↗</span></button><button className="text-action cancel-hold" onClick={() => void checkout('release', hold)} disabled={busy || !!attempt || recovering}>Release seats</button></> : <button className="button button-primary full-width" disabled={busy || !!attempt || closed || recovering || recoveryFailed || !!forShow.length || picked.length === 0} onClick={() => void createHold()}>{busy ? 'Holding seats…' : `Hold ${picked.length || ''} seat${picked.length === 1 ? '' : 's'}`} <span>↗</span></button>}
              <p className="secure-note"><span>✳</span> {closed ? 'Booking closed at show start.' : 'Five-minute reservation · Simulated checkout. No payment is collected.'}</p>
            </aside>
          </div>
        </section>}
      </> : <section className="content-section tickets-page"><div className="section-heading"><div><span className="section-kicker">BOOKING HISTORY</span><h2>My tickets<span className="heading-dot">.</span></h2></div><button className="subtle-action" onClick={() => setActivePage('discover')}>← Discover</button></div>
        {!user ? <div className="empty-state"><span>✳</span><h3>Sign in to see your tickets.</h3><button className="button button-primary" onClick={() => setAuthOpen(true)}>Sign in</button></div> : historyLoading && !bookings.length ? <p role="status">Loading tickets…</p> : historyFailed && !bookings.length ? <button className="button button-outline" onClick={() => token && void refreshBookings(token)}>Retry ticket history</button> : bookings.length === 0 ? <div className="empty-state"><span>✳</span><h3>Your next cinema night starts here.</h3><p>No bookings yet. Find a film and reserve your seats.</p><button className="button button-primary" onClick={() => setActivePage('discover')}>Explore movies</button></div> : <div className="tickets-list">{bookings.map(booking => <article className="ticket-card" key={booking.id}><div className="ticket-card-main"><span className="section-kicker">BOOKING CONFIRMED</span><h3>{booking.movieTitle}</h3><p>{dateLabel(booking.startsAt)} · {booking.screenName}</p><p>{venueLabel(booking.venue)}</p><div className="ticket-seat-tags">{booking.seats.map(seat => <span key={seat}>{seat}</span>)}</div></div><div className="ticket-card-side"><span>BOOKING CODE</span><strong>{booking.bookingCode}</strong><span>BOOKING TOTAL · DEMO</span><strong>{money(Number(booking.totalAmount))}</strong></div></article>)}</div>}
      </section>}
    </main>

    <footer className="site-footer"><a className="brand footer-brand" href="#top"><span className="brand-mark" aria-hidden="true">S</span><span>SeatSync</span></a><span>Simulated ticket booking</span></footer>

    {authOpen && <AuthDialog close={closeAuth}><button className="modal-close" aria-label="Close" onClick={closeAuth}>×</button><h2 id="auth-title">{authMode === 'login' ? 'Welcome back.' : 'Create your account'}</h2><p>{authMode === 'login' ? 'Sign in to hold seats and keep your tickets together.' : 'Make an account to save your next movie night.'}</p><form onSubmit={submitAuth} className="auth-form">{authMode === 'register' && <label>Your name<input value={name} onChange={e => setName(e.target.value)} required maxLength={100} autoComplete="name" placeholder="Alex Morgan"/></label>}<label>Email address<input type="email" value={email} onChange={e => setEmail(e.target.value)} required maxLength={190} autoComplete="email" placeholder="you@example.com"/></label><label>Password<input type="password" value={password} onChange={e => setPassword(e.target.value)} required minLength={authMode === 'register' ? 8 : 1} maxLength={72} autoComplete={authMode === 'register' ? 'new-password' : 'current-password'} placeholder={authMode === 'register' ? 'At least 8 characters' : 'Your password'}/></label>{error && <p className="form-error" role="alert">{error}</p>}<button className="button button-primary full-width" type="submit" disabled={busy}>{busy ? 'One moment…' : authMode === 'login' ? 'Sign in' : 'Create account'} <span>↗</span></button></form><p className="auth-switch">{authMode === 'login' ? 'New to SeatSync?' : 'Already have an account?'} <button disabled={busy} onClick={() => { setAuthMode(authMode === 'login' ? 'register' : 'login'); setError('') }}>{authMode === 'login' ? 'Create an account' : 'Sign in'}</button></p></AuthDialog>}
    {toast && <div className="toast" role="status"><span>✓</span>{toast}<button aria-label="Dismiss notification" onClick={() => setToast('')}>×</button></div>}
  </div>
}
