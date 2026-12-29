import pg from 'pg'

export function connection(raw = process.env.DATABASE_URL) {
  if (!raw) throw new Error('DATABASE_URL missing')
  const url = new URL(raw)
  const local = ['127.0.0.1','localhost','[::1]'].includes(url.hostname)
  // pg lets connection-string TLS options replace the ssl object. Use one policy.
  for (const key of ['ssl','sslmode','sslrootcert','sslcert','sslkey']) url.searchParams.delete(key)
  const ca = process.env.DATABASE_CA?.replaceAll('\\n','\n')
  return {
    connectionString: url.toString(),
    ssl: local ? false : { rejectUnauthorized: true, ...(ca ? { ca } : {}) },
    connectionTimeoutMillis: 5000
  }
}

// Reuse a small pool per warm instance. Use Supavisor transaction mode on Vercel.
export const pool = new pg.Pool({ ...connection(), max: 3, idleTimeoutMillis: 10000 })
pool.on('error', e => console.error('Idle DB connection closed', e.name))

export async function transaction<T>(work: (db: pg.PoolClient) => Promise<T>, readOnly = false) {
  const db = await pool.connect()
  let broken = false
  try {
    // Keep a board's slots and its activity feed on one consistent snapshot.
    await db.query(readOnly ? 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY' : 'BEGIN')
    await db.query("SET LOCAL lock_timeout = '2s'")
    await db.query("SET LOCAL statement_timeout = '4s'")
    const result = await work(db)
    await db.query('COMMIT')
    return result
  } catch (err) {
    try { await db.query('ROLLBACK') } catch { broken = true }
    throw err
  } finally {
    db.release(broken)
  }
}
