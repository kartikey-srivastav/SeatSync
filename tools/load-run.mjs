import {withLoadPeer} from './load-peer.mjs'
import {fixtureUrl} from './fixture-url.mjs'
import {execFileSync, spawn} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {writeFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'

const [project,evidence] = process.argv.slice(2)
const gateway = fixtureUrl(project)
const root=fileURLToPath(new URL('../',import.meta.url))
const docker=(args,opts={})=>execFileSync('docker',args,{cwd:root,encoding:'utf8',...opts}).trim()
const compose=(...args)=>docker(['compose','-p',project,'-f','compose.yaml','-f','compose.test.yaml',...args])
const sql=query=>compose('exec','-T','postgres','psql','-v','ON_ERROR_STOP=1','-U','movie_app','-d','seatsync','-Atc',query)
const peer=project+'-peer'
let slot=0
const results=[]
const health=()=>compose('exec','-T','backend','wget','-qO-','http://127.0.0.1:8081/actuator/health/readiness')
async function measure(mode,vus) {
  const run=String(++slot).padStart(2,'0')+'-'+mode+'-'+vus
  const before=Number(sql('select count(*) from bookings'))
  const args=['run','--rm','--network',project+'_default','--mount','type=bind,source='+root+'tools,target=/scripts,readonly',
    '--mount','type=bind,source='+evidence+',target=/evidence','--user',typeof process.getuid==='function' ? process.getuid()+':'+process.getgid() : '0:0','-e','MODE='+mode,'-e','VUS='+vus,
    '-e','RUN='+run,'-e','SLOT='+slot,'-e','PEER='+peer,'grafana/k6:1.4.2','run','--quiet','/scripts/workload.js']
  console.log('Starting',run)
  const child=spawn('docker',args,{stdio:'inherit'})
  const samples=[]
  const backend=compose('ps','-q','backend')
  let sampling=false
  const timer=setInterval(()=>{
    if (sampling) return
    try {
      const metrics=name=>JSON.parse(compose('exec','-T','backend','wget','-qO-','http://127.0.0.1:8081/actuator/metrics/'+name)).measurements
      const sample={time:new Date().toISOString(),active:metrics('hikaricp.connections.active'),pending:metrics('hikaricp.connections.pending')}
      samples.push(sample)
      sampling=true
      const stats=spawn('docker',['stats','--no-stream','--format','{{.CPUPerc}} {{.MemUsage}}',backend])
      let output=''
      stats.stdout.on('data',chunk=>{output+=chunk})
      stats.on('close',()=>{sample.cpuMemory=output.trim();sampling=false})
    } catch { /* A missing sample is not a zero. */ }
  },3000)
  let status
  try {status=await new Promise((resolve,reject)=>{child.once('error',reject);child.once('exit',resolve)})}
  finally {clearInterval(timer)}
  const added=Number(sql('select count(*) from bookings'))-before
  const inconsistent=Number(sql(`select count(*) from bookings b where
    (select count(*) from booking_seats s where s.booking_id=b.id) <>
    (select count(*) from show_seats s where s.booking_id=b.id and s.status='BOOKED')`)) + Number(sql(`select count(*) from bookings b where
  b.total_amount <> (select coalesce(sum(bs.price_amount),0) from booking_seats bs where bs.booking_id=b.id)
  or exists (select seat_label,price_amount from booking_seats where booking_id=b.id
             except select seat_label,price_amount from show_seats where booking_id=b.id and showtime_id=b.showtime_id and status='BOOKED')
  or exists (select seat_label,price_amount from show_seats where booking_id=b.id
             except select seat_label,price_amount from booking_seats where booking_id=b.id)`))
  const leftovers=Number(sql("select count(*) from show_seats where status='HELD'"))
  const expected=['contend','retry'].includes(mode)?1:mode==='confirm'?vus:0
  results.push({run,status,added,expected,inconsistent,leftovers,samples})
  writeFileSync(evidence+'/invariants.json',JSON.stringify(results,null,2))
  if (status !== 0 || added!==expected || inconsistent || leftovers) throw Error('Failed thresholds or database invariant in '+run)
}
await withLoadPeer(compose, docker, peer, async peerId => {
  for(let n=0;n<60;n++){
    try {docker(['exec',peerId,'wget','-qO-','http://127.0.0.1:8081/actuator/health'],{stdio:['ignore','pipe','pipe']});break}
    catch {if(n===59) throw Error('Peer readiness deadline exceeded');await new Promise(resolve=>setTimeout(resolve,1000))}
  }
  // Hold a single isolated inventory row to exercise PostgreSQL's three-second lock timeout.
  const showId=sql('select max(id) from showtimes')
  const registration=await fetch(gateway+'/api/auth/register',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({name:'Lock fixture',email:randomUUID()+'@example.test',password:randomUUID()})})
  if (registration.status!==201) throw Error('Could not register lock fixture')
  const {token}=await registration.json()
  const lockArgs=['compose','-p',project,'-f','compose.yaml','-f','compose.test.yaml','exec','-T',
    '-e','PGAPPNAME=seatsync-lock-fixture','postgres','psql','-v','ON_ERROR_STOP=1','-U','movie_app','-d','seatsync','-c',
    "begin; select id from show_seats where showtime_id="+showId+" and seat_label='A1' for update; select pg_sleep(8); rollback"]
  const locker=spawn('docker',lockArgs,{cwd:root,stdio:'ignore'})
  const finished=new Promise((resolve,reject)=>{locker.once('error',reject);locker.once('exit',resolve)})
  const deadline=Date.now()+5000
  while(sql("select count(*) from pg_stat_activity where application_name='seatsync-lock-fixture' and wait_event='PgSleep'")!=='1') {
    if(Date.now()>deadline) throw Error('Timed out waiting for the fixture lock')
    await new Promise(resolve=>setTimeout(resolve,100))
  }
  const locked=await fetch(gateway+'/api/shows/'+showId+'/holds',{method:'POST',
    headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({seats:['A1']})})
  const lockResult={status:locked.status,retryAfter:locked.headers.get('retry-after')}
  writeFileSync(evidence+'/lock-timeout.json',JSON.stringify(lockResult))
  if(await finished!==0 || lockResult.status!==503 || !lockResult.retryAfter) throw Error('Lock timeout contract failed')
  if (process.env.SEATSYNC_LOAD_PROFILE !== 'transactions')
    for(const n of [1,10,25,50,100,10]) await measure('read',n)
  for(const [m,n] of [['reserve',1],['reserve',25],['contend',25],['confirm',25],['retry',25],['live',10]]) await measure(m,n)
  compose('stop','redis')
  try {health();await measure('confirm',10)} finally {compose('start','redis')}
  await measure('live',10)
  writeFileSync(evidence+'/query-plan.txt',sql("explain (analyze,buffers) select * from show_seats where showtime_id=(select max(id) from showtimes) and seat_label in ('A1','A2') order by id for update"))
})
