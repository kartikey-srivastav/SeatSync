import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'

// Called only after the harness has created and inspected its fresh frontend port.
export async function checkAuthLimit(origin) {
  const statuses=await Promise.all(Array.from({length:32},async ()=>{
    const response=await fetch(origin+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})
    return response.status
  }))
  assert.ok(statuses.includes(429),'Expected the gateway to bound a login burst')
  assert.ok(statuses.every(s=>s===400 || s===429),'Expected validation or gateway rate limit')
}

export async function checkGateway(origin) {
  const get = path => fetch(origin+path)
  const denied = await get('/api/bookings/me')
  assert.equal(denied.status,401)
  const id = denied.headers.get('x-request-id')
  assert.match(id,/^[a-f0-9-]{36}$/)
  assert.equal(denied.headers.get('x-content-type-options'),'nosniff')
  const second = await fetch(origin+'/api/movies',{headers:{'X-Request-ID':id}})
  assert.notEqual(second.headers.get('x-request-id'),id)
  const operational = await get('/actuator/metrics')
  assert.doesNotMatch(await operational.text(),/hikaricp|http.server.requests/)
  const account = await fetch(origin+'/api/auth/register',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({name:'Security fixture',email:randomUUID()+'@example.test',password:randomUUID()})})
  assert.equal(account.status,201)
  const claims=JSON.parse(Buffer.from((await account.json()).token.split('.')[1],'base64url'))
  assert.deepEqual(Object.keys(claims).sort(),['exp','iat','sub'])
}
