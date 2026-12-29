export type Status = 'WAITLISTED' | 'HELD' | 'CONFIRMED' | 'CHECKED_IN' | 'CANCELLED' | 'EXPIRED' | 'NO_SHOW' | 'COMPLETED'
export type Action = 'book' | 'wait' | 'confirm' | 'cancel' | 'checkin' | 'release' | 'ban' | 'unban' | 'report' | 'hide' | 'unhide'
export type User = {id:string, name:string, role:'student'|'admin', banned:boolean, verified:boolean, strikes:number, cooldown:string|null, score:number}
export type Slot = {
  id:string, court:string, startsAt:string, endsAt:string, closesAt:string, hidden:boolean,
  status:'OPEN' | 'HELD' | 'CONFIRMED' | 'CHECKED_IN',
  mine:Status|null, deadline:string|null, waiting:number, position:number|null,
  occupant:User|null, reports:number
}
export type Board = {
  now:string, demo:boolean, magic:boolean, user:User|null, slots:Slot[],
  notifications:{id:string, message:string, createdAt:string}[],
  users:User[], events:{id:string, actor:string, player:string|null, action:string, before:string|null, after:string|null, reason:string|null, slot:string|null, createdAt:string}[]
}
