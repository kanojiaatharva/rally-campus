import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import type { AddressInfo } from 'node:net'
import pg from 'pg'
import { sealData } from 'iron-session'

// A scratch database and the real Node handlers keep this repeatable. Never
// run races against a shared deployment. This test has no public HTTP route.
const n = Number(process.argv[2] || 24)
assert(Number.isInteger(n) && n>=3 && n<=90,'Choose 3–90 racers to stay inside the IP limit.')
const url = new URL(process.env.TEST_DATABASE_URL || '')
assert(['127.0.0.1','localhost','[::1]'].includes(url.hostname),'Local DB only')
const control = new pg.Client({connectionString:url.href})
const dbName = 'rally_test_'+randomBytes(8).toString('hex')
await control.connect()
await control.query('CREATE DATABASE '+dbName)
url.pathname = '/'+dbName
process.env.DATABASE_URL = url.href
process.env.DEMO_MODE='true'
const password = randomBytes(40).toString('hex')
process.env.SESSION_PASSWORD=password
const origin = 'http://127.0.0.1:4317'
process.env.APP_ORIGIN=origin

try {
  const {pool} = await import('../server/db.js')
  const {app} = await import('../server/app.js')
  const service = app(false)
  service.listen(0,'127.0.0.1')
  await once(service,'listening')
  const base = 'http://127.0.0.1:'+(service.address() as AddressInfo).port
  try {
    for (const file of ['001_schema','seed','seed','checks']) {
      const sql = await readFile(new URL('../db/'+file+'.sql',import.meta.url),'utf8')
      await pool.query(file==='checks' ? sql : 'BEGIN;\n'+sql+'\nCOMMIT;')
    }
    console.log('PASS · migration, repeat seed, DB transition and abuse checks')
    const users = Array.from({length:n},()=>randomUUID())
    await pool.query("INSERT INTO users(id,name,verified) SELECT u,'Test player',true FROM unnest($1::uuid[]) u",[users])
    // Mint isolated test sessions with a per-run key. No fake-ID bypass exists in login.
    const cookies = await Promise.all(users.map(async id=>'rally-demo='+await sealData({id},{password,ttl:14400})))
    const slot = (await pool.query(`INSERT INTO slots(court,starts_at,ends_at)
        VALUES ('Test court',now()+interval '8 minutes',now()+interval '38 minutes') RETURNING id`)).rows[0].id
    async function send(cookie:string, action:string, key:string=randomUUID(), extra:object={}) {
      const response = await fetch(base+'/api/action',{method:'POST',
        headers:{origin,cookie,'Content-Type':'application/json','Idempotency-Key':key},
        body:JSON.stringify({action,slot,...extra})})
      return {code:response.status,data:await response.json()}
    }
    const keys = users.map(()=>randomUUID())
    const results = await Promise.all(cookies.map((c,i)=>send(c,'book',keys[i])))
    const winner = results.findIndex(r=>r.code===200)
    assert.equal(results.filter(r=>r.code===200).length,1,JSON.stringify(results))
    assert.equal(results.filter(r=>r.code===409).length,n-1,JSON.stringify(results))
    const holders = await pool.query("SELECT user_id FROM bookings WHERE slot_id=$1 AND status='HELD'",[slot])
    assert.deepEqual(holders.rows,[{user_id:users[winner]}])
    console.log('PASS · '+n+' simultaneous HTTP bookings → 1 hold, '+(n-1)+' conflicts, 1 SQL holder')
    assert.deepEqual(await send(cookies[winner],'book',keys[winner]),results[winner])
    assert.equal((await send(cookies[winner],'cancel',keys[winner])).code,409)
    const [second,third] = cookies.filter((_,i)=>i!==winner)
    assert.equal((await send(second,'confirm')).code,409)
    assert.equal((await send(second,'wait')).code,200)
    assert.equal((await send(third,'wait')).code,200)
    const cancelKey=randomUUID()
    const replies=await Promise.all(Array.from({length:5},()=>send(cookies[winner],'cancel',cancelKey)))
    assert(replies.every(r=>r.code===200))
    for(const r of replies) assert.deepEqual(r,replies[0])
    assert.equal((await pool.query("SELECT * FROM audit_log WHERE action='promote' AND slot_id=$1",[slot])).rowCount,1)
    assert.equal((await send(third,'confirm')).code,409)
    assert.equal((await send(second,'confirm')).code,200)
    await Promise.all(Array.from({length:4},()=>pool.query('SELECT tick()')))
    assert.equal((await pool.query(`SELECT FROM notifications n JOIN bookings b ON n.booking_id=b.id
      WHERE b.slot_id=$1 AND kind='REMINDER'`,[slot])).rowCount,1)
    console.log('PASS · response replay, payload conflict, five simultaneous retries, FIFO and concurrent ticks')
    const player = users.filter((_,i)=>i!==winner)[0]
    const reason = 'Captain requested release'
    assert.equal((await send(second,'release',randomUUID(),{reason,target:player})).code,403)
    const login = await fetch(base+'/api/login',{method:'POST',headers:{origin,'Content-Type':'application/json'},
      body:JSON.stringify({demo:9})})
    assert.equal(login.status,200)
    const desk = login.headers.get('set-cookie')!.split(';')[0]
    assert.equal((await send(desk,'release',randomUUID(),{target:player})).code,400)
    assert.equal((await send(desk,'checkin',randomUUID(),{reason:'ID seen at desk',target:player})).code,200)
    assert.equal((await send(desk,'release',randomUUID(),{reason,target:player})).code,200)
    const board = async (cookie='') => (await fetch(base+'/api/board',{headers:{cookie}})).json()
    const guest = await board()
    assert.equal(guest.user,null)
    assert.deepEqual(guest.events,[])
    assert.deepEqual(guest.users,[])
    assert(!JSON.stringify(guest).includes(player))
    assert((await board(desk)).events.some((e:{reason:string})=>e.reason===reason))
    assert.equal((await fetch(base+'/api/health')).status,200)
    console.log('PASS · role checks, reason required, desk check-in, release, audit, privacy and health')
  } finally {
    service.close()
    await pool.end()
  }
} finally {
  // Only the random database created by this run is removed.
  await control.query('DROP DATABASE '+dbName)
  await control.end()
}
