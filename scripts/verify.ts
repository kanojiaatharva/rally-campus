import assert from 'node:assert/strict'
import type { Board } from '../src/types.js'

// Read-only smoke test apart from session creation and normal rate counters.
// Requires an explicit URL. Fail on redirects to a deployment sign-in page.
const base = new URL(process.argv[2])
assert(base.protocol==='https:' || ['127.0.0.1','localhost'].includes(base.hostname))
const origin = base.origin
async function request(path:string, options:RequestInit={}) {
  const result=await fetch(origin+path,{...options,redirect:'error',signal:AbortSignal.timeout(20000)})
  assert.equal(result.status,200,path+' HTTP '+result.status)
  return result
}
assert((await (await request('/')).text()).includes('Rally'))
assert.equal((await (await request('/api/health')).json()).mode,'demo')
const guest:Board=await (await request('/api/board')).json()
assert.equal(guest.user,null)
assert(!guest.users.length && !guest.events.length && guest.slots.every(s=>!s.occupant))
assert(guest.slots.some(s=>s.status==='OPEN' && Date.parse(s.closesAt)>Date.now()))
console.log('PASS · public app, demo health, usable calendar and private roster')
for (const demo of [1,2,3,9]) {
  const login = await request('/api/login',{method:'POST',headers:{origin,'Content-Type':'application/json'},
    body:JSON.stringify({demo})})
  const cookie=login.headers.get('set-cookie')
  assert(cookie && cookie.includes('HttpOnly'))
  if (base.protocol==='https:') assert(cookie.includes('Secure'))
  const board:Board=await (await request('/api/board',{headers:{cookie:cookie.split(';')[0]}})).json()
  assert.equal(board.user?.role,demo===9 ? 'admin' : 'student')
  assert(!board.user.banned && (!board.user.cooldown ||
    Date.parse(board.user.cooldown)<Date.now()),'Demo account needs desk review')
  if(demo!==9) assert(!board.events.length && !board.users.length)
  console.log('PASS · demo '+demo+' · '+board.user.role)
}
console.log('Still check deadline expiry, signed-out video playback and repository visibility manually.')
