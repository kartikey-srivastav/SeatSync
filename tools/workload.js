import http from 'k6/http'
import ws from 'k6/ws'
import { sleep, fail } from 'k6'
import { Counter, Trend } from 'k6/metrics'

const mode = __ENV.MODE
const vus = Number(__ENV.VUS)
const base = 'http://backend:8081/api'
const success = new Counter('successful_operations')
const conflict = new Counter('expected_conflicts')
const errors = new Counter('unexpected_errors')
const timeout = new Counter('request_timeouts')
const latency = new Trend('workload_request_ms', true)
const delivery = new Trend('notification_ms', true)
const calls = new Counter('workload_requests')
const handshake = new Counter('websocket_connections')
const limits = {unexpected_errors:['count==0'], request_timeouts:['count==0'], successful_operations:['count>0'],
  workload_request_ms:['p(95)<2000']}
if (mode !== 'read') limits.successful_operations = ['count==' + (mode === 'reserve' ? 10 * vus : vus)]
if (mode === 'contend') {
  limits.successful_operations = ['count==1']
  limits.expected_conflicts = ['count==' + (vus - 1)]
}
if (mode === 'live') limits.websocket_connections = ['count==' + vus]
export const options = {scenarios:{measure:mode === 'read' ?
  {executor:'constant-vus', vus, duration:'30s'} :
  {executor:'per-vu-iterations',vus,iterations: mode === 'reserve' ? 10 : 1,maxDuration:'90s'}},
  thresholds:limits,systemTags:['method','name','status','scenario'],
  summaryTrendStats:['med','p(95)','p(99)','max']}

function request(method,path,body,token,name,expected,measured=true) {
  const r = http.request(method,base+path,body ? JSON.stringify(body) : null,{
    headers:{'Content-Type':'application/json',...(token ? {Authorization:'Bearer '+token} : {})},
    tags:{name},timeout:'10s',responseCallback:http.expectedStatuses(...expected)})
  if (measured) {
    calls.add(1); latency.add(r.timings.duration)
    timeout.add(r.error_code === 1050 ? 1 : 0)
    errors.add(expected.includes(r.status) ? 0 : 1)
  }
  if (!expected.includes(r.status)) fail(name+' returned '+r.status)
  return r
}
export function setup() {
  const shows = request('GET','/shows',null,null,'fixture shows',[200],false).json()
  const show = shows[shows.length - 1 - Number(__ENV.SLOT)].id
  const tokens = []
  for (let i=0;i<(mode === 'read' || mode === 'retry' ? 1 : vus);i++) {
    const user = request('POST','/auth/register',{name:'Load fixture',email:__ENV.RUN+'-'+i+'@example.test',
      password:__ENV.RUN+'-fixture'},null,'fixture register',[201],false).json()
    tokens.push(user.token)
  }
  // Warm all four read paths before the measurement window.
  for (const path of ['/movies','/shows','/shows/'+show+'/seats','/bookings/me'])
    request('GET',path,null,tokens[0],'warmup',[200],false)
  let hold
  if (mode === 'retry') hold = request('POST','/shows/'+show+'/holds',{seats:['A1']},tokens[0],'fixture hold',[201],false).json().holdToken
  return {tokens,show,hold}
}
export default function(data) {
  const token = data.tokens[(__VU-1)%data.tokens.length]
  const show = '/shows/'+data.show
  const label = String.fromCharCode(65+Math.floor((__VU-1)/10)) + (((__VU-1)%10)+1)
  const hold = seats => request('POST',show+'/holds',{seats},token,'hold',[201]).json().holdToken
  const confirm = holdToken => request('POST','/holds/confirm',{holdToken},token,'confirm',[201]).json()
  const release = h => request('DELETE','/holds/'+h,null,token,'release',[204])
  errors.add(0); timeout.add(0); conflict.add(0)
  if (mode === 'read') {
    for (const path of ['/movies','/shows',show+'/seats','/bookings/me']) request('GET',path,null,token,'read '+path.replace(/\d+/g,':id'),[200])
    success.add(1); sleep(0.2)
  } else if (mode === 'reserve') {
    release(hold([label])); success.add(1)
  } else if (mode === 'contend') {
    const r = request('POST',show+'/holds',{seats:['H10',label]},token,'contested hold',[201,409])
    if (r.status === 409) conflict.add(1)
    else {
      const receipt=confirm(r.json().holdToken)
      if (receipt.seats.length!==2 || !receipt.seats.includes(label) || !receipt.seats.includes('H10')) {
        errors.add(1); fail('Incomplete contested receipt')
      }
      success.add(1)
    }
  } else if (mode === 'live') {
    let started, observed=false, created
    const r = ws.connect('ws://'+__ENV.PEER+':8081/ws/shows/'+data.show,{},socket=>{
      socket.on('message', raw=>{
        const event = JSON.parse(raw)
        if (!started && event.type === 'HEARTBEAT') {
          started=Date.now(); created=hold([label])
        } else if (started && event.type === 'HELD' && event.seats.includes(label)) {
          delivery.add(Date.now()-started);observed=true;socket.close()
        }
      })
      socket.setTimeout(()=>socket.close(),20000)
    })
    handshake.add(r && r.status===101 ? 1:0)
    if (created) release(created)
    if (!observed) {errors.add(1);fail('Missing cross-instance notification')}
    success.add(1)
  } else {
    const id = data.hold || hold([label])
    const first=confirm(id), replay=confirm(id)
    // k6 response.json() maps have no stable object-key iteration order.
    const fields=[...new Set([...Object.keys(first),...Object.keys(replay)])]
    const mismatch=fields.filter(key=>JSON.stringify(first[key])!==JSON.stringify(replay[key]))
    if (mismatch.length) {errors.add(1);fail('Receipt mismatch in fields: '+mismatch.join(','))}
    success.add(1)
  }
}
export function teardown(data) {
  if (mode !== 'retry') return
  const rows = request('GET','/bookings/me',null,data.tokens[0],'verify receipt',[200],false).json()
  if (rows.length !== 1) { errors.add(1);fail('Expected one durable booking') }
}
export function handleSummary(data) {
  return {['/evidence/'+__ENV.RUN+'.json']:JSON.stringify({metrics:data.metrics,state:data.state},null,2)}
}
