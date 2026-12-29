import { demo, magic, endpoint, ip, limit, session } from '../server/http.js'
import { transaction } from '../server/db.js'
import type { Board, User } from '../src/types.js'

const fields = `id,name,role,banned,verified,strikes,cooldown_until AS cooldown,
  greatest(0,100-20*strikes) AS score`

export default endpoint('GET',async (req,res) => {
  const {id} = await session(req,res)
  // Several dozen players may share the hall's Wi-Fi address.
  await limit((id ? 'signed-board:' : 'guest-board:')+ip(req),id ? 1800 : 480)
  if (id) await limit('board-user:'+id,120)
  return transaction(async db => {
    const user:User|null = id ? (await db.query('SELECT '+fields+' FROM users WHERE id=$1',[id])).rows[0] || null : null
    const admin = user?.role==='admin' && !user.banned && user.verified
    const users:User[] = admin ? (await db.query('SELECT '+fields+' FROM users ORDER BY name LIMIT 100')).rows : []
    const byId = new Map(users.map(u=>[u.id,u]))
    // Only the desk may see an occupant's profile. A captain can still cancel
    // their own flagged reservation while the slot is hidden from public view.
    const { rows } = await db.query(`
      SELECT s.id,s.court,s.starts_at AS "startsAt",s.ends_at AS "endsAt",s.closes_at AS "closesAt",
        s.hidden,coalesce(h.status,'OPEN') AS status,m.status AS mine,m.deadline,
        CASE WHEN $2 THEN h.user_id END AS holder,
        CASE WHEN $2 THEN (SELECT count(*)::int FROM reports
          WHERE slot_id=s.id AND archived_at IS NULL) ELSE 0 END AS reports,
        q.waiting,CASE WHEN m.status='WAITLISTED' THEN q.rank END AS position
      FROM slots s
      LEFT JOIN bookings h ON h.slot_id=s.id AND h.status IN ('HELD','CONFIRMED','CHECKED_IN')
      LEFT JOIN bookings m ON m.slot_id=s.id AND m.user_id=$1
        AND m.status IN ('WAITLISTED','HELD','CONFIRMED','CHECKED_IN')
      CROSS JOIN LATERAL (
        SELECT count(*)::int AS waiting, (count(*) FILTER (WHERE seq<=m.seq))::int AS rank
        FROM bookings WHERE slot_id=s.id AND status='WAITLISTED'
      ) q
      WHERE s.ends_at>now() AND (NOT s.hidden OR $2 OR m.id IS NOT NULL)
      ORDER BY s.starts_at,s.court LIMIT 120`,[user?.id || null,admin])
    const slots = rows.map(({holder,...row})=>({...row,occupant:byId.get(holder) || null}))
    const notifications = user ? (await db.query(`SELECT id,message,created_at AS "createdAt"
      FROM notifications WHERE user_id=$1 ORDER BY id DESC LIMIT 15`,[user.id])).rows : []
    const events = admin ? (await db.query(`SELECT a.id,coalesce(u.name,'System') AS actor,
      p.name AS player,a.action,a.before_state AS before,a.after_state AS after,a.reason,
      a.slot_id AS slot,a.created_at AS "createdAt" FROM audit_log a
      LEFT JOIN users u ON u.id=a.actor_id LEFT JOIN users p ON p.id=a.user_id
      ORDER BY a.id DESC LIMIT 40`)).rows : []
    const {rows:[clock]} = await db.query('SELECT clock_timestamp() AS now')
    return {now:clock.now,demo,magic,user,slots,notifications,users,events} satisfies Board
  },true)
})
