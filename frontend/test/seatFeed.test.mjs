import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as flush } from 'node:timers/promises'
import { openSeatFeed } from '../src/seatFeed.ts'

function fixture(t, show, load) {
  const sockets = [], displays = [], statuses = []
  const visibility = new EventTarget()
  const feed = openSeatFeed(show, {
    connect() {
      const socket = { close() {}, emit(event) { socket.onmessage({ data: JSON.stringify(event) }) } }
      sockets.push(socket)
      return socket
    },
    load, visibility, display: seats => displays.push(seats), status: s => statuses.push(s),
    error: () => assert.fail('Unexpected snapshot error'),
  })
  t.after(() => feed.close())
  return { sockets, displays, statuses, visibility, feed }
}
function snapshot(label, refreshAfterMs = null) { return { seats: [label], refreshAfterMs } }

test('a switched show ignores late snapshots and messages from its old socket', async t => {
  const old = Promise.withResolvers()
  const first = fixture(t, 1, () => old.promise)
  first.feed.close()
  const second = fixture(t, 2, async () => snapshot('new'))
  old.resolve(snapshot('old'))
  first.sockets[0].emit({ type: 'BOOKED', showtimeId: 1 })
  second.sockets[0].emit({ type: 'HELD', showtimeId: 1 })
  await flush()
  assert.deepEqual(first.displays, [])
  assert.deepEqual(second.displays, [['new']])
})

test('reordered invalidations during a fetch require a new authoritative read', async t => {
  const pending = Promise.withResolvers()
  let reads = 0
  const f = fixture(t, 1, () => ++reads === 1 ? pending.promise : Promise.resolve(snapshot('booked')))
  f.sockets[0].emit({ type: 'BOOKED', showtimeId: 1 })
  f.sockets[0].emit({ type: 'HELD', showtimeId: 1 })
  pending.resolve(snapshot('available'))
  await flush()
  assert.deepEqual(f.displays, [['booked']])
  assert.equal(reads, 2)
})

test('expiry refresh, visibility and reconnect recover the snapshot', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let reads = 0
  const f = fixture(t, 1, async () => ++reads === 1 ? snapshot('held', 40) : snapshot('available'))
  await flush()
  t.mock.timers.tick(40)
  await flush()
  assert.deepEqual(f.displays, [['held'], ['available']])
  f.visibility.dispatchEvent(new Event('visibilitychange'))
  await flush()
  f.sockets[0].onclose()
  assert.equal(f.statuses.at(-1), 'Periodic refresh')
  t.mock.timers.tick(800)
  f.sockets[1].emit({ type: 'READY' })
  await flush()
  f.sockets[1].emit({ type: 'HEARTBEAT' })
  await flush()
  assert.equal(reads, 5)
  assert.equal(f.statuses.at(-1), 'Live')
  t.mock.timers.tick(15000)
  assert.equal(f.statuses.at(-1), 'Periodic refresh')
})
