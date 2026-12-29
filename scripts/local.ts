import { app } from '../server/app.js'
import { pool } from '../server/db.js'

const origin = new URL(process.env.APP_ORIGIN!)
if (!['127.0.0.1','localhost'].includes(origin.hostname)) throw Error('Use the local origin for npm start')
app().listen(Number(origin.port),origin.hostname,()=>console.log('Rally', origin.origin))

// Production runs db/cron.sql in Supabase. No persistent Node process there.
async function tick() {
  try { await pool.query('SELECT tick()') }
  catch (e) { console.error('Tick failed', (e as {code?:string}).code) }
  finally { setTimeout(tick,2000) }
}
void tick()
