import { z } from 'zod'
import { transaction } from '../server/db.js'
import { endpoint, session, limit, ip, Failure } from '../server/http.js'
import { guard, intent } from '../server/state.js'

export default endpoint('POST', async (req,res,body) => {
  const actor = (await session(req,res)).id
  if (!actor) throw new Failure(401,'Sign in to book a court.')
  await limit('write-ip:'+ip(req),120)
  await limit('write-user:'+actor,20)
  const data = intent.parse(body)
  if (data.action==='report') await limit('report:'+actor,3)
  const key = z.uuid().parse(req.headers['idempotency-key'])
  // Zod emits fields in schema order and rejects unknown keys. This also
  // binds a retry to the original slot, reason and target, regardless of JSON order.
  const fingerprint = JSON.stringify(data)
  return transaction(async db => {
    // The unique key makes an in-flight duplicate wait for the original COMMIT.
    // Rollback removes the reservation too, so a failed attempt can be retried.
    const claimed = await db.query(`
      INSERT INTO idempotency_keys(user_id,key,fingerprint) VALUES ($1,$2,$3)
      ON CONFLICT DO NOTHING RETURNING key`,[actor,key,fingerprint])
    if (!claimed.rowCount) {
      const {rows:[existing]} = await db.query(
        'SELECT fingerprint,response FROM idempotency_keys WHERE user_id=$1 AND key=$2',[actor,key])
      if (existing.fingerprint !== fingerprint) throw new Failure(409,'Retry key reused for another action.')
      return existing.response
    }
    await guard(db,actor,data)
    // Re-check eligibility and time after locking. The SQL routine handles
    // FIFO promotion, state, audit and inbox together. Nobody can observe
    // a cancelled holder before their replacement is chosen.
    const result = await db.query('SELECT command($1,$2,$3,$4,$5) AS booking',[
      actor,data.action,'slot' in data ? data.slot : null,
      'reason' in data ? data.reason : null, 'target' in data ? data.target : null
    ])
    const response = {ok:true,booking:result.rows[0].booking}
    // Save the receipt before COMMIT. A lost HTTP response can be replayed.
    await db.query('UPDATE idempotency_keys SET response=$3 WHERE user_id=$1 AND key=$2',
      [actor,key,response])
    return response
  })
})
