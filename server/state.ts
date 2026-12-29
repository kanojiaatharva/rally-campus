import type { PoolClient } from 'pg'
import { z } from 'zod'
import { Failure } from './http.js'

const slot = z.uuid()
const target = z.uuid()
const reason = z.string().trim().min(3).max(300)
export const intent = z.discriminatedUnion('action',[
  z.strictObject({action:z.enum(['book','wait','confirm','cancel']),slot}),
  z.strictObject({action:z.enum(['report','hide','unhide']),slot,reason}),
  z.strictObject({action:z.enum(['checkin','release']),slot,target,reason}),
  z.strictObject({action:z.enum(['ban','unban']),target,reason})
])
export type Intent = z.infer<typeof intent>

// There is one transition list, in db/001_schema.sql. Read it here instead
// of maintaining a second state graph which can drift from the trigger.
export async function guard(db:PoolClient, actor:string, input:Intent) {
  const {rows:[user]} = await db.query('SELECT role,banned,verified FROM users WHERE id=$1',[actor])
  if (!user || user.banned || !user.verified) throw new Failure(403,'Account unavailable.')
  const desk = ['checkin','release','ban','unban','hide','unhide'].includes(input.action)
  if ((user.role==='admin') !== desk) throw new Failure(403,'Wrong role for this action.')
  if (!('slot' in input)) return

  // Serialize changes on the persistent calendar row, even if there is no holder.
  const locked = await db.query('SELECT id FROM slots WHERE id=$1 FOR UPDATE',[input.slot])
  if (!locked.rowCount) throw new Failure(404,'That session does not exist.')
  if (input.action==='hide' || input.action==='unhide' || input.action==='report') return

  let from = 'NONE'
  if (input.action!=='book' && input.action!=='wait') {
    const subject = 'target' in input ? input.target : actor
    const current = await db.query(`SELECT status FROM bookings WHERE slot_id=$1 AND user_id=$2
      AND status IN ('WAITLISTED','HELD','CONFIRMED','CHECKED_IN')`, [input.slot,subject])
    from = current.rows[0]?.status || 'NONE'
  }
  const edge = await db.query('SELECT 1 FROM transitions WHERE action=$1 AND from_status=$2 AND role=$3',
    [input.action,from,user.role])
  if (!edge.rowCount) throw new Failure(409,'Booking changed. Refresh and try again.')
}
