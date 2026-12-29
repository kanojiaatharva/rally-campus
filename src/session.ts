export async function finishLogin() {
  // A fragment keeps the single-use token out of web server access logs.
  const token = new URLSearchParams(location.hash.slice(1)).get('token_hash')
  if (!token) return
  history.replaceState(null,'',location.pathname+location.search)
  const result = await fetch('/api/login',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({token})})
  if (!result.ok) throw Error('Link expired or invalid. Request a new sign-in link.')
}
