import { createServer } from 'node:http'
import sirv from 'sirv'
import action from '../api/action.js'
import board from '../api/board.js'
import login from '../api/login.js'
import health from '../api/health.js'

const routes = new Map(Object.entries({action,board,login,health}))
export function app(withStatic=true) {
  const serve = withStatic ? sirv('dist',{dev:true}) : undefined
  return createServer((req,res)=>{
    const path = req.url?.split('?')[0] || '/'
    if (path.startsWith('/api/')) {
      const route = routes.get(path.slice(5))
      if (route) return void route(req,res)
      res.writeHead(404).end()
    } else if (serve) serve(req,res)
    else res.writeHead(404).end()
  })
}
