import pg from 'pg'
import { readFile } from 'node:fs/promises'
import { connection } from '../server/db.js'

const mode = process.argv[2] || 'schema'
if (!['schema','seed','cron'].includes(mode)) throw Error('Use schema, seed or cron')
if (mode === 'seed' && process.env.DEMO_MODE !== 'true') throw Error('Seed is for isolated demos only')
const db = new pg.Client(connection(process.env.MIGRATION_DATABASE_URL || process.env.DATABASE_URL))
await db.connect()
try {
  await db.query('BEGIN')
  // Two release jobs must not install the same migration concurrently.
  await db.query('SELECT pg_advisory_xact_lock(6428001)')
  await db.query('CREATE TABLE IF NOT EXISTS rally_migrations(version text PRIMARY KEY, installed_at timestamptz NOT NULL DEFAULT now())')
  await db.query('ALTER TABLE rally_migrations ENABLE ROW LEVEL SECURITY')
  const file = mode === 'schema' ? '001_schema' : mode
  const installed = await db.query('SELECT 1 FROM rally_migrations WHERE version=$1',[file])
  if (!installed.rowCount || mode === 'cron') {
    await db.query(await readFile(new URL('../db/' + file + '.sql', import.meta.url),'utf8'))
    await db.query('INSERT INTO rally_migrations(version) VALUES($1) ON CONFLICT DO NOTHING',[file])
  }
  await db.query('COMMIT')
  console.log(file, 'ready')
} catch (error) {
  await db.query('ROLLBACK')
  throw error
} finally { await db.end() }
