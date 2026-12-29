import { createClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { demo, magic, endpoint, session, ip, limit, Failure } from '../server/http.js'
import { pool } from '../server/db.js'

const login = z.union([
  z.strictObject({demo:z.literal([1,2,3,9])}),
  z.strictObject({logout:z.literal(true)}),
  z.strictObject({email:z.email().max(254)}),
  z.strictObject({token:z.string().min(16).max(512)})
])
function college(email:string) {
  if (email.split('@').at(-1)?.toLowerCase() !== process.env.COLLEGE_DOMAIN?.toLowerCase())
    throw new Failure(403,'Use your college email address.')
}

export default endpoint('POST',async (req,res,input) => {
  const data = login.parse(input)
  const auth = await session(req,res)
  if ('logout' in data) { auth.destroy(); return {ok:true} }
  await limit('login:'+ip(req),demo ? 30 : 6)
  if ('demo' in data) {
    // No arbitrary user IDs or client-supplied roles are accepted.
    if (!demo) throw new Failure(403,'Demo access is disabled.')
    const id = '00000000-0000-4000-8000-00000000000'+data.demo
    if (!(await pool.query('SELECT 1 FROM users WHERE id=$1 AND EXISTS (SELECT FROM demo_calendar)',[id])).rowCount)
      throw new Failure(503,'Sample schedule has not been seeded.')
    auth.id = id
  } else {
    if (!magic) throw new Failure(403,'College sign-in is disabled.')
    const supabase = createClient(process.env.SUPABASE_URL!,process.env.SUPABASE_PUBLISHABLE_KEY!,
      {auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}})
    if ('email' in data) {
      college(data.email)
      const {error} = await supabase.auth.signInWithOtp({email:data.email,
        options:{emailRedirectTo:process.env.APP_ORIGIN}})
      if (error) throw new Failure(503,'Email unavailable. Check the address or try later.')
      return {ok:true}
    }
    // The provider consumes the one-use token. Check the returned identity again.
    const verified = await supabase.auth.verifyOtp({token_hash:data.token,type:'email'})
    const user = verified.data.user
    if (verified.error || !user?.email || !user.email_confirmed_at)
      throw new Failure(401,'Link invalid or expired. Request another.')
    college(user.email)
    await pool.query(`INSERT INTO users(id,name,verified)
      VALUES($1,$2,true) ON CONFLICT(id) DO NOTHING`,[user.id,'Player '+user.id.slice(0,8)])
    auth.id = user.id
  }
  await auth.save()
  return {ok:true}
})
