import assert from 'node:assert/strict'
import { test } from 'node:test'
import { withLoadPeer } from './load-peer.mjs'

const name = 'test-peer'
const id = 'ab'.repeat(32)

test('a rejected create or an ambiguous name never authorizes cleanup', async () => {
  const calls = []
  const record = (...args) => calls.push(args)
  await assert.rejects(withLoadPeer(() => { throw Error('name already in use') }, record, name, record), /already in use/)
  await assert.rejects(withLoadPeer(() => name, record, name, record), /container ID/)
  assert.deepEqual(calls, [])
})

test('a failed workload releases exactly the container returned by Docker', async () => {
  const cleanup = []
  await assert.rejects(withLoadPeer(() => id, args => cleanup.push(args), name, async peer => {
    assert.equal(peer, id)
    throw Error('workload failed')
  }), /workload failed/)
  assert.deepEqual(cleanup, [['rm', '-f', id]])
})
