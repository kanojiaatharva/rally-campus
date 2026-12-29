import type { Slot } from './types'

const utc = (date:Date) => date.toISOString().replace(/[-:]/g,'').split('.')[0]+'Z'

export function calendarFile(slot:Slot) {
  // Use only timestamps and the UUID. Personal details and free-text reasons
  // never enter the exported event. The live link remains authoritative.
  const event = [
    'BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Rally//Campus courts//EN',
    'BEGIN:VEVENT','UID:'+slot.id+'@rally.invalid','DTSTAMP:'+utc(new Date()),
    'DTSTART:'+utc(new Date(slot.startsAt)),'DTEND:'+utc(new Date(slot.endsAt)),
    'SUMMARY:Badminton at Kaveri Sports Hall',
    'DESCRIPTION:Recheck the live board before leaving. Show up at the desk.',
    'URL:'+location.origin+'/?slot='+slot.id,
    'BEGIN:VALARM','TRIGGER:-PT10M','ACTION:DISPLAY',
    'DESCRIPTION:Badminton in 10 minutes. Check the live board.',
    'END:VALARM','END:VEVENT','END:VCALENDAR',''
  ].join('\r\n')
  const url = URL.createObjectURL(new Blob([event], {type:'text/calendar;charset=utf-8'}))
  const link = document.createElement('a')
  link.href=url
  link.download='Rally.ics'
  link.click()
  setTimeout(()=>URL.revokeObjectURL(url),30000)
}
