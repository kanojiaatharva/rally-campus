import type { Action, Slot, Status } from './types'

// Campus time is fixed even for a judge with a laptop set to another zone.
const format = (options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('en-US', { timeZone:'Asia/Kolkata', ...options }).format
const clock = format({hour: 'numeric', minute:'2-digit', hour12:true})
const date = format({weekday:'short', day:'numeric', month:'short'})
export const day = (iso:string|number) => date(new Date(iso))
export const time = (iso:string) => clock(new Date(iso))
export const range = (s:Slot) => time(s.startsAt) + ' – ' + time(s.endsAt)
export const label = (s:Slot) => [s.court, day(s.startsAt), range(s) + ' IST'].join(', ')

export const statusText:Record<Status|'OPEN', string> = {
  OPEN:'Available', HELD:'On hold', WAITLISTED:'Waiting', CONFIRMED:'Booked',
  CHECKED_IN:'In play', CANCELLED:'Cancelled', EXPIRED:'Expired', NO_SHOW:'No-show', COMPLETED:'Completed'
}
export const actions:Record<Action,string> = {
  book:'Book', wait:'Join waitlist', confirm:'Confirm', cancel:'Cancel booking',
  report:'Report', release:'Release', checkin:'Check in', ban:'Ban', unban:'Unban', hide:'Block slot', unhide:'Unhide'
}

export type Intent = {action:Action, slot?:string, target?:string, reason?:string}
export type Ask = {intent:Intent, title:string, description:string, button?:string}
export type RequestAction = (slot:Slot, action:Action, target?:{id:string,name:string}) => void
