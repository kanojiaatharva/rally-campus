import type { IncomingMessage, ServerResponse } from 'node:http'
import { createHmac } from 'node:crypto'
import { getIronSession } from 'iron-session'
import { z } from 'zod'
import { pool } from './db.js'

export type Request = IncomingMessage & { body?: unknown }
export class Failure extends Error {
  constructor(public status: number, message: string) { super(message) }
}

export const demo = process.env.DEMO_MODE === 'true'
export const magic = !demo && Boolean(process.env.SUPABASE_URL &&
  process.env.SUPABASE_PUBLISHABLE_KEY && process.env.COLLEGE_DOMAIN)
const origin = z.url().parse(process.env.APP_ORIGIN)
const password = z.string().min(32).parse(process.env.SESSION_PASSWORD)
if (new URL(origin).origin !== origin || (!origin.startsWith('https://') &&
   !['localhost','127.0.0.1'].includes(new URL(origin).hostname))) {
  throw Error('Use a bare HTTPS APP_ORIGIN or local development origin')
}

export function session(req: Request, res: ServerResponse) {
  // Only the ID goes into the sealed cookie. Every request reads the current role.
  return getIronSession<{id?:string}>(req, res, {
    password, ttl: 4 * 3600, cookieName: demo ? 'rally-demo' : 'rally',
    cookieOptions: { secure: origin.startsWith('https://'), httpOnly:true, sameSite:'lax', path:'/' }
  })
}

export function ip(req: Request) {
  // Only the managed edge may supply client addresses. Ignore local spoofed headers.
  const value = process.env.VERCEL === '1'
    ? String(req.headers['x-vercel-forwarded-for'] || req.headers['x-forwarded-for'] || '').split(',')[0].trim()
    : req.socket.remoteAddress
  return createHmac('sha256', password).update(value || 'unknown').digest('hex')
}

export async function limit(bucket:string, max:number) {
  // Separate autocommit keeps rejected attempts in the budget after business rollback.
  const { rows } = await pool.query(`
    INSERT INTO rate_limits AS r(bucket,window_start,hits)
    VALUES($1,date_trunc('minute',clock_timestamp()),1)
    ON CONFLICT(bucket,window_start) DO UPDATE SET hits=r.hits+1
    WHERE r.hits < $2 RETURNING hits`,[bucket,max])
  if (!rows.length) throw new Failure(429,'Too many requests. Try again next minute.')
}

async function body(req:Request) {
  if (req.headers.origin !== origin) throw new Failure(403,'Open the app at its official URL.')
  if (req.headers['content-type']?.split(';')[0].trim() !== 'application/json')
    throw new Failure(415,'Send JSON.')
  const tooBig = new Failure(413,'Request too large.')
  if (Number(req.headers['content-length']) > 4096) throw tooBig
  let raw = ''
  if (req.body !== undefined) {
    // Vercel may have already parsed the payload.
    raw = typeof req.body === 'string' ? req.body : JSON.stringify(req.body)
  } else {
    req.setEncoding('utf8')
    for await (const chunk of req) {
      raw += chunk
      if (raw.length > 4096) throw tooBig
    }
  }
  if (Buffer.byteLength(raw)>4096) throw tooBig
  try { return JSON.parse(raw) as unknown }
  catch { throw new Failure(400,'Invalid JSON.') }
}

function publicError(e:unknown):Failure {
  if (e instanceof Failure) return e
  if (e instanceof z.ZodError) return new Failure(400,'Check the action, reference and required reason.')
  const {code,message} = e as {code?:string,message?:string}
  if (code==='P0001') return new Failure(409,message || 'Refresh and try again.')
  if (code==='P0002') return new Failure(404,'Slot or player not found.')
  if (code==='42501') return new Failure(403,'This account cannot do that.')
  if (code==='22023') return new Failure(400,'Invalid action or reason.')
  if (code==='23505') return new Failure(409,'Already recorded. Refresh for the latest status.')
  if (code==='23P01') return new Failure(409,'You already have a booking or queue place at this time.')
  // No database details, credentials or magic tokens in responses or logs.
  console.error('Request failed', code || 'internal error')
  return new Failure(503,'Update uncertain. Refresh the board or retry the same request.')
}

export function endpoint(method:'GET'|'POST', handle:(req:Request,res:ServerResponse,input:unknown)=>Promise<unknown>) {
  return async (req:Request,res:ServerResponse) => {
    res.setHeader('Content-Type','application/json; charset=utf-8')
    res.setHeader('Cache-Control','private, no-store')
    try {
      if (req.method !== method) throw new Failure(405,'Unsupported method.')
      const params = new URL(req.url || '/',origin).searchParams
      z.strictObject({}).parse(Object.fromEntries(params))
      const result = await handle(req,res,method==='POST' ? await body(req) : undefined)
      res.end(JSON.stringify(result))
    } catch (error) {
      const safe = publicError(error)
      res.statusCode = safe.status
      if (safe.status===429) res.setHeader('Retry-After','60')
      res.end(JSON.stringify({error:safe.message}))
    }
  }
}
