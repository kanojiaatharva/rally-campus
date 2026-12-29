import { ShieldCheck } from 'lucide-react'
import type { Board, Slot } from './types'
import { day, time, label, type RequestAction } from './display'

export function AdminOverride({slot:s, request, allowCheckin}:{slot:Slot, request:RequestAction, allowCheckin:boolean}) {
  const player = s.occupant
  return <div className="deskActions">
    {player && <span>{player.name}</span>}
    {s.reports > 0 && <span>{s.reports} flagged</span>}
    {s.hidden ? <button onClick={()=>request(s,'unhide')}>Unhide</button>
      : <button onClick={()=>request(s,'hide')}>Block</button>}
    {player && s.status==='CONFIRMED' && (allowCheckin?
      <button onClick={()=>request(s,'checkin',player)}>Check in</button>:
      <small>Check-in opens 5 min before play</small>)}
    {player && <button className="danger" onClick={()=>request(s,'release',player)}>Release</button>}
  </div>
}

export function AdminPanel({board,request}:{board:Board, request:RequestAction}) {
  return <>
    <section className="panel">
      <h2><ShieldCheck/> Player access</h2>
      {board.users.filter(u=>u.role==='student').map(u=>
        <div className="person" key={u.id}>
          <div><b>{u.name}</b><small>Trust {u.score} · {u.strikes} strikes</small></div>
          <button className={u.banned?'':'danger'} onClick={()=>request(
            board.slots.find(s=>s.occupant?.id===u.id) ?? board.slots[0],
            u.banned?'unban':'ban',u
          )} disabled={!board.slots.length}>{u.banned?'Unban':'Ban'}</button>
        </div>
      )}
    </section>
    <section className="panel" id="history">
      <h2>Audit log</h2>
      {!board.events.length && <p>Desk and booking changes will appear here.</p>}
      <ol className="feed">
        {board.events.map(e=>{
          const slot = board.slots.find(s=>s.id===e.slot)
          return <li key={e.id}>
            <small>{day(e.createdAt)} at {time(e.createdAt)} IST</small>
            <b>{e.actor} · {e.action.replaceAll('_',' ')}</b>
            {e.player && <span>Player {e.player}</span>}
            {slot && <span>{label(slot)}</span>}
            {(e.before||e.after) && <span>{e.before??'New'} → {e.after??'Closed'}</span>}
            {e.reason && <span>{e.reason}</span>}
          </li>
        })}
      </ol>
    </section>
  </>
}
