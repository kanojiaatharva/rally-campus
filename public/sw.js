// Never cache API responses or pages containing a player's session.
// A stale schedule is worse than a clear connection error.
self.addEventListener('fetch', event => {
  if (event.request.mode !== 'navigate') return
  event.respondWith(fetch(event.request).catch(() => new Response(
    '<!doctype html><html lang="en"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Rally offline</title>' +
    '<body style="font:18px system-ui;padding:10%;color:#162050"><h1>Rally is offline</h1>' +
    '<p>Reconnect to see current court availability. Check your bookings before trying again.</p>' +
    '<a href="/">Reload schedule</a></body></html>',
    {headers: {'Content-Type': 'text/html; charset=utf-8'}}
  )))
})
