import { describe, expect, it } from 'vitest';
import {
  POCKET_CHECKLIST,
  PREP_BLOCK_MINUTES,
  translateCalendarEvents,
} from '../src/engine/googleCalendar.ts';
import { parseIcsToCalendarEvents } from '../src/engine/icsParser.ts';

const SAMPLE_ICS = `BEGIN:VCALENDAR
VERSION:2.0
PRODID:-//Google Inc//Google Calendar 70.9054//EN
BEGIN:VTIMEZONE
TZID:America/Santiago
BEGIN:DAYLIGHT
TZOFFSETFROM:-0400
TZOFFSETTO:-0300
TZNAME:-03
DTSTART:19700906T000000
RRULE:FREQ=YEARLY;BYMONTH=9;BYDAY=1SU
END:DAYLIGHT
BEGIN:STANDARD
TZOFFSETFROM:-0300
TZOFFSETTO:-0400
TZNAME:-04
DTSTART:19700405T000000
RRULE:FREQ=YEARLY;BYMONTH=4;BYDAY=1SU
END:STANDARD
END:VTIMEZONE
BEGIN:VEVENT
UID:all-day-1
DTSTART;VALUE=DATE:20261204
DTEND;VALUE=DATE:20261205
SUMMARY:Feriado o recordatorio todo el día
STATUS:CONFIRMED
END:VEVENT
BEGIN:VEVENT
UID:transparent-1
DTSTART;TZID=America/Santiago:20261204T150000
DTEND;TZID=America/Santiago:20261204T153000
SUMMARY:Bloque libre informativo
TRANSP:TRANSPARENT
STATUS:CONFIRMED
END:VEVENT
BEGIN:VEVENT
UID:cancelled-1
DTSTART;TZID=America/Santiago:20261204T110000
DTEND;TZID=America/Santiago:20261204T120000
SUMMARY:Reunión cancelada
STATUS:CANCELLED
END:VEVENT
BEGIN:VEVENT
UID:physical-tz-1
DTSTART;TZID=America/Santiago:20261204T130000
DTEND;TZID=America/Santiago:20261204T140000
LOCATION:Av. Apoquindo 4500\\, Oficina 802\\, Las Condes
SUMMARY:Consulta presencial
TRANSP:OPAQUE
STATUS:CONFIRMED
END:VEVENT
BEGIN:VEVENT
UID:recurring-1
DTSTART;TZID=America/Santiago:20261203T090000
DTEND;TZID=America/Santiago:20261203T093000
RRULE:FREQ=DAILY;COUNT=4
EXDATE;TZID=America/Santiago:20261205T090000
SUMMARY:Pausa activa diaria
TRANSP:OPAQUE
STATUS:CONFIRMED
END:VEVENT
END:VCALENDAR`;

describe('Parser iCal (.ics) para Google Calendar', () => {
  it('convierte eventos iCal con TZID, LOCATION, transparentes, todo el día, cancelados y recurrencias con EXDATE', () => {
    const timeMin = '2026-12-04T00:00:00-03:00';
    const timeMax = '2026-12-05T23:59:59-03:00';

    const events = parseIcsToCalendarEvents(SAMPLE_ICS, timeMin, timeMax);

    // 1. Cancelados fuera
    expect(events.some((e) => e.id === 'cancelled-1')).toBe(false);

    // 2. Recurrente diario 03..06 con EXDATE el 05 -> solo debe incluir el 04 dentro de la ventana 04..05
    const recurringMatches = events.filter((e) => e.summary === 'Pausa activa diaria');
    expect(recurringMatches).toHaveLength(1);
    expect(new Date(recurringMatches[0].start.dateTime!).toISOString()).toBe(
      new Date('2026-12-04T09:00:00-03:00').toISOString()
    );

    // 3. Al traducir con translateCalendarEvents para el 2026-12-04:
    const translated = translateCalendarEvents(events, '2026-12-04');

    // Todo el día + Transparente -> infoNotes discretas
    expect(translated.infoNotes).toHaveLength(2);
    expect(translated.infoNotes.map((n) => n.reason)).toEqual(['ALL_DAY', 'TRANSPARENT']);

    // Opaque con hora -> FixedBlock (Pausa activa + Consulta presencial)
    expect(translated.fixedBlocks).toHaveLength(2);
    const physicalBlock = translated.fixedBlocks.find(
      (b) => b.title === 'Consulta presencial'
    );
    expect(physicalBlock).toBeDefined();
    expect(physicalBlock?.location).toBe('Av. Apoquindo 4500, Oficina 802, Las Condes');

    // Ubicación física -> PrepBlock de 35 min + checklist de bolsillo
    expect(translated.prepBlocks).toHaveLength(1);
    expect(translated.prepBlocks[0].durationMin).toBe(PREP_BLOCK_MINUTES);
    expect(translated.prepBlocks[0].pocketChecklist).toEqual(POCKET_CHECKLIST);
  });

  it('maneja sin fallar RRULE finitas pasadas (iterador undefined) y eventos incompletos sin DTSTART', () => {
    const icsWithFinishedRrule = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:past-finite-rrule
DTSTART:20250101T100000Z
DTEND:20250101T110000Z
RRULE:FREQ=DAILY;COUNT=2
SUMMARY:Serie antigua ya terminada
END:VEVENT
BEGIN:VEVENT
UID:broken-no-dtstart
SUMMARY:Evento antiguo sin fecha
END:VEVENT
BEGIN:VEVENT
UID:current-valid
DTSTART:20261204T150000Z
DTEND:20261204T160000Z
SUMMARY:Evento vigente hoy
END:VEVENT
END:VCALENDAR`;

    const events = parseIcsToCalendarEvents(
      icsWithFinishedRrule,
      '2026-12-04T00:00:00Z',
      '2026-12-05T23:59:59Z'
    );

    expect(events).toHaveLength(1);
    expect(events[0].summary).toBe('Evento vigente hoy');
  });
});
