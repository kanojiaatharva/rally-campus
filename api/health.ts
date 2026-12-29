import { pool } from '../server/db.js'
import { demo, endpoint, Failure, magic } from '../server/http.js'
export default endpoint('GET',async () => {
  const {rows:[state]} = await pool.query(`SELECT
    EXISTS(SELECT FROM slots WHERE ends_at>now()) AS calendar,
    EXISTS(SELECT FROM demo_calendar) AS seeded,
    to_regprocedure('tick()') IS NOT NULL AS worker,
    EXISTS(SELECT FROM users WHERE role='admin' AND verified AND NOT banned) AS desk`)
  if (!state.calendar || !state.worker || !state.desk || state.seeded!==demo || !(demo || magic))
    throw new Failure(503,'Check the migration, auth mode and upcoming sessions.')
  return {ok:true,mode:demo?'demo':'college'}
})
