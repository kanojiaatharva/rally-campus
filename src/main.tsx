/// <reference types="vite/client" />
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { BadgeCheck, Bell, Check, ChevronDown, CircleAlert, Copy, Flag, LogOut, MapPin, RefreshCw, Share2, UsersRound, X } from 'lucide-react'
import { AdminOverride, AdminPanel } from './Admin'
import type { Board, Slot, User, Action } from './types'
import { actions, day, label, range, statusText, time, type Intent, type Ask, type RequestAction } from './display'
import { finishLogin } from './session'
import { calendarFile } from './reminder'
import './style.css'

const sharedSlot = new URLSearchParams(location.search).get('slot')
const accounts = ['Kavya Rao','Ishaan Sen','Noor Das','Meera Jain']
type Login = {demo:number} | {logout:true} | {email:string}
type Popup = 'login'|'share'|'ask'|'notices'|null
const done:Record<Action,string> = {
  book:'Held for you. Confirm before the timer runs out.',
  wait:'On the waitlist. Watch for a short offer when the court opens.',
  confirm:'Booked! Show your reservation at the sports desk.',
  cancel:'Reservation released.', report:'Report sent to the sports desk.',
  checkin:'Player checked in.', release:'Court released.', ban:'Player banned.',
  unban:'Player access restored.', hide:'Slot blocked for desk maintenance/event.', unhide:'Slot visible again.'
}

function Dialog({title,close,children}:{title:string,close:()=>void,children:ReactNode}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(()=>{dialog.current?.showModal()},[])
  return <dialog ref={dialog} aria-labelledby="dialog-title" onCancel={close}>
    <div className="line"><h2 id="dialog-title">{title}</h2>
      <button aria-label="Close" className="icon" onClick={close}><X/></button>
    </div>{children}
  </dialog>
}

function Access({data,login,pending}:{data:Board,login:(input:Login)=>void,pending?:Intent|null}) {
  return <>
    {data.user && <p>{data.user.name} · {data.demo?'Demo profile':'College account'}{data.user.role==='student'?' · Trust '+data.user.score+' · '+data.user.strikes+' strikes':''}</p>}
    {data.demo && <>
      <p>{pending?'Choose a sample student to '+(pending.action==='book'?'hold this slot.':'join the waitlist.'):'Choose a sample account. Everyone shares this demo schedule.'}</p>
      <div className="accounts">
        {accounts.slice(0,pending?3:4).map((name,i)=><button key={name} disabled={data.user?.name===name}
          onClick={()=>login({demo:i===3?9:i+1})}>
          <span className={'avatar avatar'+i}>{name[0]}</span>
          <span>{name}<small>{i===3?'Desk admin':'Student '+(i+1)}</small></span>
          {data.user?.name===name && <Check size={18}/>}
        </button>)}
      </div>
    </>}
    {data.magic && <form onSubmit={e=>{
      e.preventDefault()
      login({email:String(new FormData(e.currentTarget).get('email')).trim()})
    }}>
      <label>College email<input type="email" name="email" required autoComplete="email"/></label>
      <button className="primary">Email a sign-in link</button>
    </form>}
    {!data.demo && !data.magic && <p>Sign-in is unavailable. Contact the sports desk.</p>}
    {data.user && <button onClick={()=>login({logout:true})}><LogOut size={16}/> Sign out</button>}
  </>
}

function Notices({board}:{board:Board}) {
  return board.notifications.length ? <ol className="feed">
    {board.notifications.map(n=><li key={n.id}>
      <small>{day(n.createdAt)} at {time(n.createdAt)} IST</small>{n.message}
    </li>)}
  </ol> : <p>Booking updates and waitlist offers will appear here.</p>
}

// Return expected validation failures as text. Transport and server errors
// need separate handling because the caller cannot infer commit status.
async function post(input:Intent|Login, key:string):Promise<string|null> {
  const action='action' in input
  const res=await fetch(action?'/api/action':'/api/login',{
    method:'POST',
    headers:{'Content-Type':'application/json',...(action?{'Idempotency-Key':key}:{})},
    body:JSON.stringify(input),signal:AbortSignal.timeout(15000)
  })
  const reply=await res.json()
  if(res.status>=500) throw new Error()
  if(!res.ok || reply.error) return reply.error||'That action is no longer available.'
  return null
}

function Row({slot:s,now,user,request,share,demo}:{slot:Slot, now:number, user:User|null, request:RequestAction,share:()=>void,demo:boolean}) {
  const closed = Date.parse(s.closesAt)<=now
  const seconds = s.deadline ? Math.max(0,Math.ceil((Date.parse(s.deadline)-now)/1000)) : 0
  const blocked = user?.banned || (user?.cooldown && Date.parse(user.cooldown)>now)
  const free = s.status==='OPEN'
  const canBook = !closed && !s.hidden && !blocked && s.status!=='CHECKED_IN'
  const text = s.mine ? ({HELD:'Your hold', CONFIRMED:'Confirmed', WAITLISTED:'Queue #'+s.position, CHECKED_IN:'Checked in'} as Record<string,string>)[s.mine]
    : s.hidden?'Hidden':closed && free?'Closed':statusText[s.status]

  return <article aria-label={label(s)} id={'slot-'+s.id} className={'slot'+(s.mine?' mine':'')+(s.id===sharedSlot?' shared':'')}>
    <div className="slotTime"><strong>{range(s)}</strong><small>{s.court}{s.id===sharedSlot?' · Shared':''}</small></div>
    <div className="state">
      <span className={'badge '+(s.mine?'yours':!s.hidden && !closed && free?'free':s.status==='HELD'?'held':'')}>{text}</span>
      {s.waiting>0 && <small><UsersRound size={14}/> {s.waiting} waiting</small>}
    </div>
    <div className="controls">
      {user?.role==='admin'? <AdminOverride slot={s} request={request} allowCheckin={demo||Date.parse(s.startsAt)-now<=300000}/> : <>
        {s.mine==='HELD' && !user?.banned && <button className="primary" disabled={!seconds} onClick={()=>request(s,'confirm')}>Confirm · {seconds}s</button>}
        {s.mine && s.mine!=='CHECKED_IN' && !user?.banned &&
          <button className="danger" onClick={()=>request(s,'cancel')}>{s.mine==='WAITLISTED'?'Leave':'Cancel'}</button>}
        {!s.mine && canBook && <button className={free?'primary':'outline'} onClick={()=>request(s,free?'book':'wait')}>{free?'Book':'Join waitlist'}</button>}
        {user && !s.mine && !s.hidden && !user.banned &&
          <button className="icon" aria-label="Report slot" title="Report slot" onClick={()=>request(s,'report')}><Flag/></button>}
      </>}
      <button aria-label="Share slot" title="Share slot" className="icon" onClick={share}><Share2/></button>
    </div>
    {s.mine && s.hidden && <div className="hint">Under desk review. New bookings are paused.</div>}
    {s.mine==='HELD' && !user?.banned && <div className="hint">{seconds?'Confirm now to keep this court.':'Hold ended. Refreshing availability…'}</div>}
    {s.mine==='CONFIRMED' && s.deadline &&
      <div className="hint">Check in with the desk by {time(s.deadline)} IST or lose this slot.
        {Date.parse(s.startsAt)-now>600000 &&
          <div><button className="text" onClick={()=>calendarFile(s)}>Save calendar reminder</button>
            <small>Remove it manually if you cancel.</small></div>}
      </div>}
    {s.mine==='WAITLISTED' && <div className="hint">Stay nearby. If promoted, confirm before your hold expires.</div>}
  </article>
}

function App() {
  const [board,setBoard] = useState<Board|null>(null)
  const [now,setNow] = useState(Date.now())
  const [busy,setBusy] = useState(false)
  const [offline,setOffline] = useState(false)
  const [notice,setNotice] = useState('')
  const [seen,setSeen] = useState('')
  const [problem,setProblem] = useState('')
  const [date,setDate] = useState('')
  const [mine,setMine] = useState(false)
  const [popup,setPopup] = useState<Popup>(null)
  const [pending,setPending] = useState<Intent|null>(null)
  const [link,setLink] = useState('')
  const [shareText,setShareText] = useState('')
  const [ask,setAsk] = useState<Ask|null>(null)
  const [retry,setRetry] = useState<{intent:Intent,key:string}|null>(null)
  const offset = useRef(0)
  const round = useRef(0)
  const posting = useRef(false)
  const loading = useRef(false)
  const visited = useRef(false)

  async function refresh(force=false) {
    if (!force && (loading.current || posting.current || document.hidden)) return
    loading.current=true
    // An earlier poll can finish after a successful action or identity change.
    // Only the newest request may replace the schedule.
    const id = ++round.current
    try {
      const result=await fetch('/api/board',{cache:'no-store',signal:AbortSignal.timeout(15000)})
      if(!result.ok) throw new Error()
      const next:Board=await result.json()
      if(id!==round.current) return
      offset.current=Date.parse(next.now)-Date.now()
      setNow(Date.parse(next.now))
      setBoard(next)
      setOffline(false)
      if(!visited.current && sharedSlot) {
        visited.current=true
        const match=next.slots.find(s=>s.id===sharedSlot)
        if(match) {
          setDate(day(match.startsAt))
          requestAnimationFrame(()=>document.getElementById('slot-'+match.id)?.scrollIntoView({block:'center'}))
        } else setNotice('That slot is unavailable. Choose a different time below.')
      }
    } catch {
      if(id===round.current) setOffline(true)
    } finally {
      if(id===round.current) loading.current=false
    }
  }

  useEffect(()=>{
    void finishLogin().catch(()=>setProblem('Sign-in link failed. Request a new link.')).finally(()=>refresh(true))
    const ticker=window.setInterval(()=>setNow(Date.now()+offset.current),500)
    const resume=()=>refresh()
    document.addEventListener('visibilitychange',resume)
    return ()=>{
      clearInterval(ticker)
      document.removeEventListener('visibilitychange',resume)
    }
  },[])
  useEffect(()=>{
    // Guests mostly browse. Keep short polling for logged-in players awaiting a hold.
    const poll=window.setInterval(()=>refresh(),board?.user ? 3000 : 15000)
    return ()=>clearInterval(poll)
  },[board?.user?.id])
  useEffect(()=>{
    if(!notice) return
    const id=setTimeout(()=>setNotice(''),5500)
    return ()=>clearTimeout(id)
  },[notice])

  async function send(input:Intent|Login, key:string=crypto.randomUUID()) {
    if(posting.current) return
    posting.current=true
    round.current++
    setBusy(true)
    setProblem('')
    setNotice('')
    setPopup(null)
    setPending(null)
    setRetry(null)
    let current=input
    try {
      const error=await post(input,key)
      if(error) setProblem(error)
      else if('action' in input) setNotice(done[input.action])
      else if('email' in input) setNotice('Check your inbox for a sign-in link.')
      else {
        // Do not show the previous user's personal panel if the next read fails.
        setBoard(previous=>previous && !previous.user ? previous : null)
        setMine(false)
        // Guest selected a student explicitly in the booking dialog. Handle
        // the hold as a separate request under the new session cookie.
        if ('demo' in input && pending) {
          current=pending
          const bookingError=await post(pending,key)
          if(bookingError) setProblem(bookingError)
          else setNotice(done[pending.action])
        }
      }
    } catch {
      // An interrupted response does not prove the transaction failed. Reuse
      // the exact intent and idempotency key when the player asks to retry.
      if('action' in current) setRetry({intent:current,key})
      setProblem('Connection interrupted. Check your bookings before retrying.')
    } finally {
      await refresh(true)
      posting.current=false
      setBusy(false)
    }
  }

  const request:RequestAction=(slot,action,target)=>{
    const intent={action,slot:action==='ban'||action==='unban'?undefined:slot.id,target:target?.id}
    if(!board?.user) {
      setPending(intent)
      return setPopup('login')
    }
    if(action==='book'||action==='wait'||action==='confirm') return void send(intent)
    const title=action==='cancel' && slot.mine==='WAITLISTED'?'Leave waitlist':actions[action]
    const context=action==='ban'||action==='unban'?'All courts':label(slot)
    setAsk({intent,title,description:[target?.name,context].filter(Boolean).join(' · ')})
    setPopup('ask')
  }
  const me=board?.user
  const admin=me?.role==='admin'
  const dates=[...new Set(board?.slots.map(s=>day(s.startsAt)))]
  const selected=dates.includes(date)?date:dates[0]
  const rows=board?.slots.filter(s=>mine ? s.mine : day(s.startsAt)===selected)??[]
  const upcoming=board?.slots.find(s=>s.mine==='HELD')
  const unread=board?.notifications[0]?.id && board.notifications[0].id!==seen
  function close() {
    setPending(null)
    setPopup(null)
  }
  const login=<>{board && <Access data={board} login={send}/>}</>

  return <>
    <header><div className="wrap line">
      <a href="/" className="brand"><img src="/rally.svg" alt="" width="36" height="36"/>Rally</a>
      <div className="identity">
        {me && <button onClick={()=>{
          setSeen(board?.notifications[0]?.id || '')
          setPopup('notices')
        }} className={unread?'icon unread':'icon'} aria-label="Notifications"><Bell/></button>}
        <button className="login" onClick={()=>setPopup('login')} disabled={!board}>
          {me ? <><span className="avatar">{me.name[0]}</span>{me.name.split(' ')[0]}</> : board?.demo?'Demo login':'Sign in'}<ChevronDown size={16}/>
        </button>
      </div>
    </div></header>
    <main className="wrap">
      <section className="hero">
        <h1>Badminton</h1>
        <div><MapPin size={18}/> Kaveri Sports Hall</div>
      </section>
      {offline && <div role="alert" className="warning">Cannot sync. Reconnect before booking.<button onClick={()=>refresh(true)}>Retry</button></div>}
      {problem && <div role="alert" className="warning error"><CircleAlert/>{problem}
        {retry && <button disabled={offline||busy} onClick={()=>send(retry.intent,retry.key)}>Retry</button>}
        <button className="icon" aria-label="Dismiss" onClick={()=>setProblem('')}><X/></button></div>}
      {me && (me.banned||me.cooldown && Date.parse(me.cooldown)>now) && <div className="warning">{me.banned?'Access suspended. Contact the sports desk.':
        'Booking paused until '+day(me.cooldown!)+' at '+time(me.cooldown!)+' IST.'}</div>}
      {upcoming && !mine && day(upcoming.startsAt)!==selected && <button className="offer" onClick={()=>setMine(true)}>You have a hold on {upcoming.court}. View and confirm</button>}
      {!board && !offline && <p role="status">Loading court times…</p>}
      {board && <div className="layout" aria-busy={busy}>
        <section className="schedule">
          <div className="line">
            <h2>{mine?'My bookings':admin?'Desk schedule':'Court schedule'}</h2>
            {me && !admin && <button className="text" onClick={()=>setMine(!mine)}>{mine?'All courts':'My bookings'}</button>}
            {admin && <a href="#history">Audit log</a>}
          </div>
          {!mine && <div className="dates" aria-label="Select a date">
            {dates.map(d=><button key={d} aria-pressed={selected===d} onClick={()=>setDate(d)}>
              {d===day(now)?'Today':d===day(now+86400000)?'Tomorrow':d}
            </button>)}
          </div>}
          <div className="line caption"><span>{!mine && selected?selected+' · ':''}All times IST</span>
            <button className="text" disabled={busy} onClick={()=>refresh(true)}><RefreshCw size={14}/> {offline?'Offline':'Refresh'}</button>
          </div>
          <fieldset disabled={busy||offline} aria-label="Court times">
            {!rows.length && <p className="empty">{mine?'No active bookings. Choose All courts to find a time.':'No sessions posted. Check back with the sports desk.'}</p>}
            {rows.map(s=><div key={s.id}>
              {mine && <b className="dateLabel">{day(s.startsAt)}</b>}
              <Row slot={s} now={now} user={me??null} request={request} demo={board.demo} share={()=>{
                const url=location.origin+'/?slot='+s.id
                setLink(url)
                setShareText('Badminton at Kaveri Sports Hall · '+label(s)+'. Check live availability on Rally '+url)
                setPopup('share')
              }}/>
            </div>)}
          </fieldset>
        </section>
        <aside>
          <section className="panel">
            {!me?<><h2>{board.demo?'Demo login':'Sign in'}</h2>{login}</>:<>
              <h2>{me.name}</h2>
              <p>{admin?'Sports desk':'Student'}{me.verified?<span className="verified"><BadgeCheck size={16}/> {board.demo?'Demo profile':'Email verified'}</span>:' · Unverified'}</p>
              {!admin && <small>Trust {me.score} · {me.strikes} strikes</small>}
              <button className="outline" onClick={()=>setPopup('login')}>Account options</button>
            </>}
          </section>
          {admin && <AdminPanel board={board} request={request}/>}
          {!admin && <section className="panel guide">
            <h2>How it works</h2>
            <p>Book a free court and confirm before the hold expires.</p>
            <p>Check in at the desk within 5 minutes of the start. Unclaimed time goes to the first waiting player.</p>
          </section>}
          {me && <section className="panel"><h2>Updates</h2><Notices board={board}/></section>}
        </aside>
      </div>}
      <div className="toast" role="status">{busy?'Saving…':notice}</div>
    </main>
    {popup==='login' && board && <Dialog title={me?'Account options':board.demo?'Demo login':'Sign in'} close={close}>
      {pending && board.slots.filter(s=>s.id===pending.slot).map(s=><p key={s.id}>{label(s)}</p>)}
      <Access data={board} login={send} pending={pending}/>
    </Dialog>}
    {popup==='notices' && board && <Dialog title="Updates" close={close}><Notices board={board}/></Dialog>}
    {popup==='share' && <Dialog title="Share this slot" close={close}>
      <p>Anyone with the link can view availability. Sign-in is required to book.</p>
      <label>Public link<input readOnly value={link} onFocus={e=>e.currentTarget.select()}/></label>
      <div className="choices">
        <button onClick={async()=>{
          try { await navigator.clipboard.writeText(link); close(); setNotice('Link copied.') }
          catch { document.querySelector<HTMLInputElement>('dialog input')?.select() }
        }}><Copy size={16}/> Copy link</button>
        <a href={'mailto:?subject=Badminton%20slot&body='+encodeURIComponent(shareText)}>Email</a>
        <a className="primary" href={'https://wa.me/?text='+encodeURIComponent(shareText)} target="_blank" rel="noreferrer">WhatsApp</a>
      </div>
    </Dialog>}
    {popup==='ask' && ask && <Dialog title={ask.title} close={close}>
      <p>{ask.description}</p>
      <form onSubmit={e=>{
        e.preventDefault()
        const reason=new FormData(e.currentTarget).get('reason')
        void send({...ask.intent,reason:typeof reason==='string'?reason.trim():undefined})
      }}>
        {ask.intent.action==='cancel' ? <p>This cannot be undone.</p> :
          <label>Reason (3–300 characters)
            <textarea name="reason" required minLength={3} maxLength={300} placeholder="Use sample details only."/>
          </label>}
        <div className="choices"><button type="button" onClick={close}>Go back</button>
          <button className="primary" disabled={offline||busy}>{ask.title}</button>
        </div>
      </form>
    </Dialog>}
  </>
}

createRoot(document.getElementById('root')!).render(<App/>)
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  void navigator.serviceWorker.register('/sw.js').catch(()=>{/* The live app still works without installation. */})
}
