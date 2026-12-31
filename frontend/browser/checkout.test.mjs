import { before, after, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { chromium } from 'playwright-core'

import { fixtureUrl } from '../../tools/fixture-url.mjs'

const base = fixtureUrl(process.env.SEATSYNC_TEST_PROJECT)
const shots = process.env.SEATSYNC_EVIDENCE
let browser
before(async () => {
  await mkdir(shots, { recursive: true })
  browser = await chromium.launch({channel: process.env.SEATSYNC_BROWSER || 'msedge', headless:true})
})
after(async () => { await browser?.close() })
async function viewer(t) {
  const context = await browser.newContext({timezoneId:'America/Los_Angeles', reducedMotion:'reduce'})
  t.after(() => context.close())
  const page = await context.newPage()
  page.setDefaultTimeout(15000)
  await page.goto(base)
  return page
}
const button = (page,name) => page.getByRole('button',{name,exact:true})
async function auth(p, account, register) {
  await p.locator('.header-signin').click()
  if (register) {
    await button(p,'Create an account').click()
    await p.getByLabel('Your name').fill('SeatSync Demo')
  }
  await p.getByLabel('Email address').fill(account.email)
  await p.getByLabel('Password').fill(account.password)
  await p.locator('form button[type=submit]').click()
  await p.locator('dialog').waitFor({state:'hidden'})
  await p.getByTitle('Sign out').waitFor()
}
async function signup(p) {
  const account={email:'phase6-'+randomUUID()+'@example.test',password:randomUUID()}
  await auth(p,account,true)
  return account
}
async function show(p, dayIndex) {
  await p.getByRole('button',{name:/Find a showtime/}).first().click()
  await p.locator('.date-select select').selectOption({index:dayIndex})
  await p.locator('.showtime-card').first().click()
  await p.locator('.seat').first().waitFor()
}
async function pick(p,label) {
  const seat=label ? p.getByRole('button',{name:new RegExp('^Seat '+label+', available')}) : p.locator('.seat.available:enabled').first()
  const chosen=(await seat.getAttribute('aria-label')).split(',')[0].slice(5)
  await seat.click()
  return chosen
}
async function hold(p) {
  const response=p.waitForResponse(r=>r.url().endsWith('/holds') && r.request().method()==='POST')
  await p.getByRole('button',{name:/^Hold 1 seat/}).click()
  const r=await response
  assert.equal(r.status(),201)
  await p.getByRole('button',{name:/Confirm booking/}).waitFor()
  return { ...await r.json(), showtimeId:Number(r.url().split('/').at(-2)) }
}
async function reopen(p,dayIndex) { await p.reload(); await show(p,dayIndex) }
async function eventually(fn,ms=15000) {
  const end=Date.now()+ms
  do { if(await fn()) return; await new Promise(r=>setTimeout(r,100)) } while(Date.now()<end)
  assert.fail('Expected UI state did not appear before deadline')
}

describe('SeatSync rendered checkout', { concurrency:false }, () => {
  it('shows SeatSync branding in the browser, demo venue and API documentation', async t => {
    const p = await viewer(t)
    assert.equal(await p.title(), 'SeatSync | Movie tickets')
    await p.getByRole('link', {name:'SeatSync home'}).first().waitFor()
    const icon = await p.locator('link[rel="icon"]').getAttribute('href')
    assert.equal(icon, '/seatsync.svg')
    const response = await p.request.get(base + icon)
    assert.equal(response.status(), 200)
    assert.match(response.headers()['content-type'], /image\/svg\+xml/)
    const api = await p.request.get(base + '/v3/api-docs')
    assert.equal((await api.json()).info.title, 'SeatSync API')
    await p.getByRole('button', {name:/Find a showtime/}).first().click()
    await p.getByText('SeatSync Cinemas · Hyderabad', {exact:true}).first().waitFor()
  })

  it('registers, logs in, recovers after reload, retries a lost confirmation once and displays its original receipt', async t => {
    const p=await viewer(t); const account=await signup(p)
    await p.getByTitle('Sign out').click(); await auth(p,account,false)
    await show(p,1); const label=await pick(p); const original=await hold(p)
    await reopen(p,1)
    await p.getByRole('button',{name:new RegExp('^Seat '+label+', yours')}).waitFor()
    await p.getByRole('region',{name:'Active reservations'}).getByRole('button').click()
    assert.equal(await p.locator('.seat').count(),80)
    const deadline=Date.parse(original.expiresAt)
    assert.ok(deadline>Date.now())
    const deliver = Promise.withResolvers()
    let firstReceipt, calls=0
    await p.route('**/api/holds/confirm',async route=>{
      calls++
      assert.equal(route.request().postDataJSON().holdToken,original.holdToken)
      const response=await route.fetch(); assert.equal(response.status(),201)
      const receipt=await response.json()
      if(calls===1) {firstReceipt=receipt; await deliver.promise; await route.abort('failed')}
      else {assert.deepEqual(receipt,firstReceipt);await route.fulfill({response})}
    })
    // Wait for recovery to enable confirmation and keep the first response pending through both clicks.
    try {
      await p.getByRole('button',{name:/Confirm booking/}).dblclick({delay:10})
    } finally {
      deliver.resolve()
    }
    await button(p,'Retry original confirmation').waitFor()
    assert.equal(calls,1)
    await p.reload(); await button(p,'Retry original confirmation').click()
    await p.getByText(firstReceipt.bookingCode,{exact:true}).waitFor()
    assert.equal(calls,2); assert.equal(await p.locator('.ticket-card').count(),1)
    assert.match(await p.locator('.ticket-card').innerText(),/BOOKING TOTAL/)
  })

  it('requires a group choice, discards stale recovery, releases the chosen original hold and isolates accounts',async t=>{
    const p=await viewer(t); const owner=await signup(p)
    await show(p,2); const first=await pick(p); const original=await hold(p)
    // Second group is a fixture on the same show, as if created by a second device.
    const second=await p.evaluate(async ({id,first})=>{
      const rows=await (await fetch('/api/shows/'+id+'/seats')).json()
      const label=rows.find(s=>s.status==='AVAILABLE' && s.label!==first).label
      const r=await fetch('/api/shows/'+id+'/holds',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+sessionStorage.getItem('luma-token')},body:JSON.stringify({seats:[label]})})
      if(r.status!==201) throw Error('Second group fixture failed')
      return r.json()
    },{id:original.showtimeId,first})
    await reopen(p,2); await p.getByText('Choose a reservation',{exact:true}).waitFor()
    assert.equal(await p.getByRole('button',{name:/Confirm booking/}).count(),0)
    await p.locator('fieldset').getByRole('button',{name:second.seats[0],exact:true}).click()
    const released=p.waitForResponse(r=>r.request().method()==='DELETE')
    await button(p,'Release seats').click(); assert.ok((await released).url().endsWith(second.holdToken))
    await eventually(async()=>await p.locator('.reservation-strip button').count()===1)
    const delayed=Promise.withResolvers(), resume=Promise.withResolvers()
    await p.route('**/api/holds/me',async route=>{
      const result=await route.fetch()
      if(!delayed.seen){delayed.seen=true;delayed.resolve();await resume.promise}
      await route.fulfill({response:result})
    })
    await p.locator('.date-select select').selectOption({index:3})
    await delayed.promise
    await p.locator('.showtime-card').first().click()
    await p.locator('.seat.available:enabled').first().waitFor()
    resume.resolve()
    assert.equal(await p.locator('.seat.yours').count(),0)
    await p.getByTitle('Sign out').click()
    await signup(p);await show(p,2)
    await p.getByRole('button',{name:new RegExp('^Seat '+first+', held')}).waitFor()
    assert.equal(await p.getByRole('region',{name:'Active reservations'}).count(),0)
    await p.getByTitle('Sign out').click();await auth(p,owner,false)
    await p.getByRole('region',{name:'Active reservations'}).getByRole('button').first().click()
    const deletion=p.waitForResponse(r=>r.request().method()==='DELETE')
    await button(p,'Release seats').click();assert.ok((await deletion).url().endsWith(original.holdToken))
  })

  it('removes checkout controls when another device releases the recovered hold', async t => {
    const p = await viewer(t)
    await signup(p)
    await show(p, 8)
    await pick(p)
    const original = await hold(p)
    await reopen(p, 8)
    await p.getByRole('button', { name: /Confirm booking/ }).waitFor()
    await p.getByText('Live', { exact: true }).waitFor()
    const status = await p.evaluate(async id => (await fetch('/api/holds/' + id, {
      method: 'DELETE', headers: { Authorization: 'Bearer ' + sessionStorage.getItem('luma-token') },
    })).status, original.holdToken)
    assert.equal(status, 204)
    await p.getByRole('button', { name: new RegExp('^Seat ' + original.seats[0] + ', available') }).waitFor()
    assert.equal(await p.getByRole('button', { name: /Confirm booking/ }).count(), 0)
    await p.getByRole('region', { name: 'Active reservations' }).waitFor({ state: 'hidden' })
  })

  it('keeps checkout errors visible and allows retry after temporary contention', async t => {
    const p = await viewer(t)
    await signup(p)
    await show(p, 7)
    await pick(p)
    let calls = 0
    await p.route('**/api/shows/*/holds', route => {
      calls++
      const busy = calls === 1
      return route.fulfill({
        status: busy ? 503 : 409,
        contentType: 'application/json',
        body: JSON.stringify({ message: busy ? 'Temporary contention' : 'Booking closed at show start.' }),
      })
    })
    const reserve = p.getByRole('button', { name: /^Hold 1 seat/ })
    await reserve.click()
    await p.locator('.order-summary').getByText(/These seats are busy/).waitFor()
    await reserve.click()
    await p.locator('.order-summary').getByText(/Booking closed at show start/).waitFor()
    assert.equal(calls, 2)
    assert.equal(await p.getByRole('button', { name: /Confirm booking/ }).count(), 0)
  })

  it('cancels a pending sign-in when the dialog is dismissed', async t => {
    const p = await viewer(t)
    const account = await signup(p)
    await p.getByTitle('Sign out').click()
    const started = Promise.withResolvers()
    const deliver = Promise.withResolvers()
    const finished = Promise.withResolvers()
    await p.route('**/api/auth/login', async route => {
      const response = await route.fetch()
      started.resolve()
      await deliver.promise
      try { await route.fulfill({ response }) } finally { finished.resolve() }
    })
    await p.locator('.header-signin').click()
    await p.getByLabel('Email address').fill(account.email)
    await p.getByLabel('Password').fill(account.password)
    await p.locator('form button[type=submit]').click()
    await started.promise
    await p.keyboard.press('Escape')
    deliver.resolve()
    await finished.promise
    await p.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    assert.equal(await p.evaluate(() => sessionStorage.getItem('luma-token')), null)
    await p.locator('.header-signin').waitFor()
  })

  it('requires a new choice when another device replaces a single recovered group', async t => {
    const p = await viewer(t)
    await signup(p)
    await show(p, 9)
    await pick(p)
    const original = await hold(p)
    await reopen(p, 9)
    await p.getByRole('button', { name: /Confirm booking/ }).waitFor()
    // Same labels make public seat status identical. Only the private identity changed.
    await p.evaluate(async group => {
      const headers = { Authorization: 'Bearer ' + sessionStorage.getItem('luma-token'), 'Content-Type': 'application/json' }
      if ((await fetch('/api/holds/' + group.holdToken, { method: 'DELETE', headers })).status !== 204)
        throw Error('Release fixture failed')
      const r = await fetch('/api/shows/' + group.showtimeId + '/holds', {
        method: 'POST', headers, body: JSON.stringify({ seats: group.seats }),
      })
      if (r.status !== 201) throw Error('Replacement fixture failed')
      document.dispatchEvent(new Event('visibilitychange'))
    }, original)
    const choice = p.locator('.group-picker button')
    await choice.waitFor()
    assert.equal(await p.getByRole('button', { name: /Confirm booking/ }).count(), 0)
    await choice.click()
    await button(p, 'Release seats').click()
    await p.getByRole('region', { name: 'Active reservations' }).waitFor({ state: 'hidden' })
  })

  it('keeps the newest ticket history when an earlier read finishes last', async t => {
    const p = await viewer(t)
    await signup(p)
    await show(p, 10)
    await pick(p)
    await hold(p)
    const stale = Promise.withResolvers()
    const deliver = Promise.withResolvers()
    await p.route('**/api/bookings/me', async route => {
      const response = await route.fetch()
      if (!stale.started) {
        stale.started = true
        stale.resolve()
        await deliver.promise
      }
      await route.fulfill({ response })
    })
    await button(p, 'My tickets').click()
    await stale.promise
    await button(p, 'Discover').click()
    await p.getByRole('button', { name: /Confirm booking/ }).click()
    const receipt = p.locator('.ticket-card-side strong').first()
    await receipt.waitFor()
    const code = await receipt.innerText()
    const complete = p.waitForEvent('requestfinished', r => r.url().endsWith('/api/bookings/me'))
    deliver.resolve()
    await complete
    await p.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    assert.equal(await receipt.innerText(), code)
  })

  it('expires a recovered five-minute hold at its original deadline', {timeout:355000}, async t=>{
    const p=await viewer(t);await signup(p);await show(p,4);const label=await pick(p);const original=await hold(p)
    await reopen(p,4);await p.locator('.hold-clock strong').waitFor()
    await p.getByText('Less than a minute left',{exact:true}).waitFor({timeout:255000})
    await p.getByRole('button',{name:new RegExp('^Seat '+label+', available')}).waitFor({timeout:70000})
    assert.ok(Date.now()>=Date.parse(original.expiresAt)-1000)
    assert.equal(await p.getByRole('button',{name:/Confirm booking/}).count(),0)
  })

  it('coordinates two rendered sessions, reconciles a conflicting selection and resumes live delivery after REST fallback',async t=>{
    const a=await viewer(t),b=await viewer(t);await signup(a);await signup(b)
    let disconnect,offline=false,parked
    await b.routeWebSocket('**/ws/shows/*',ws=>{
      if(offline){parked=ws;return}
      const server=ws.connectToServer()
      disconnect=()=>{server.close();ws.close()}
    })
    await Promise.all([show(a,5),show(b,5)])
    await b.locator('.seat-limit').getByText('Live',{exact:true}).waitFor()
    const label=await pick(a);await pick(b,label)
    const h=await hold(a)
    await b.getByRole('button',{name:new RegExp('^Seat '+label+', held')}).waitFor()
    await b.getByText(/Availability changed/).waitFor()
    offline=true;disconnect()
    await b.getByText('Periodic refresh',{exact:true}).waitFor()
    await button(a,'Release seats').click()
    await b.getByRole('button',{name:new RegExp('^Seat '+label+', available')}).waitFor({timeout:20000})
    await eventually(()=>!!parked);offline=false;parked.close()
    await b.getByText('Live',{exact:true}).waitFor()
    await pick(a,label);await pick(b,label)
    const gate=Promise.withResolvers();let requests=0
    for(const p of [a,b]) await p.route('**/api/shows/*/holds',async route=>{
      if(++requests===2)gate.resolve()
      await gate.promise;await route.continue()
    })
    const responses=[a,b].map(p=>p.waitForResponse(r=>r.url().endsWith('/holds') && r.request().method()==='POST'))
    await Promise.all([a,b].map(p=>p.getByRole('button',{name:/^Hold 1 seat/}).click()))
    const results=await Promise.all(responses)
    assert.deepEqual(results.map(r=>r.status()).sort(),[201,409])
    await button(results[0].status()===201?a:b,'Release seats').click()
    assert.ok(h.showtimeId>0)
  })

  it('renders three viewport sizes, supports keyboard navigation and clears an expired session',async t=>{
    const p=await viewer(t)
    await p.keyboard.press('Tab');assert.equal(await p.locator(':focus').getAttribute('aria-label'),'SeatSync home')
    for(const [name,width,height] of [['desktop',1440,900],['tablet',768,1024],['mobile',390,844]]){
      await p.setViewportSize({width,height});await p.evaluate(()=>window.scrollTo(0,0))
      await p.screenshot({path:shots+'/'+name+'.png'})
      await show(p,6)
      assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth))
      const seat=p.locator('.seat.available:enabled').first()
      await seat.focus();await p.keyboard.press('Space');assert.equal(await p.locator(':focus').getAttribute('aria-pressed'),'true')
      await p.locator('#seat-picker').screenshot({path:shots+'/'+name+'-seats.png'})
    }
    await p.locator('.header-signin').click();await p.keyboard.press('Escape');assert.equal(await p.locator('dialog[open]').count(),0)
    await signup(p)
    await p.route('**/api/bookings/me',route=>route.fulfill({status:401,body:''}))
    await button(p,'My tickets').click();await p.locator('dialog[open]').waitFor()
    assert.equal(await p.evaluate(()=>sessionStorage.getItem('luma-token')),null)
    assert.equal(await p.locator('.reservation-strip').count(),0)
  })
})
