import ICAL from 'ical.js';
import type { CalendarEventRaw } from '../types/domain.ts';

const PAD = (n: number): string => String(n).padStart(2, '0');

function formatIcalDateOnly(t: ICAL.Time): string {
  return `${t.year}-${PAD(t.month)}-${PAD(t.day)}`;
}

function registerVTimezones(rootComp: ICAL.Component): void {
  const vtimezones = rootComp.getAllSubcomponents('vtimezone');
  for (const vtz of vtimezones) {
    try {
      const tzid = String(vtz.getFirstPropertyValue('tzid') || '').trim();
      if (tzid) {
        ICAL.TimezoneService.register(vtz, tzid);
      }
    } catch {
      // Ignorar definiciones TZ inválidas y continuar con el resto
    }
  }
}

function buildCalendarEventRaw(params: {
  id: string;
  comp: ICAL.Component;
  event: ICAL.Event;
  start: ICAL.Time;
  end: ICAL.Time;
}): CalendarEventRaw | null {
  const { id, comp, event, start, end } = params;

  const status = String(comp.getFirstPropertyValue('status') || '').toUpperCase();
  if (status === 'CANCELLED') return null;

  const transp = String(comp.getFirstPropertyValue('transp') || '').toUpperCase();
  const transparency = transp === 'TRANSPARENT' ? 'transparent' : 'opaque';

  const summary = (event.summary || '').trim() || 'Evento sin título';
  const description = (event.description || '').trim() || undefined;
  const location = (event.location || '').trim() || undefined;

  if (start.isDate) {
    return {
      id,
      summary,
      description,
      location,
      status: status ? status.toLowerCase() : 'confirmed',
      transparency,
      start: { date: formatIcalDateOnly(start) },
      end: { date: formatIcalDateOnly(end) },
    };
  }

  return {
    id,
    summary,
    description,
    location,
    status: status ? status.toLowerCase() : 'confirmed',
    transparency,
    start: {
      dateTime: start.toJSDate().toISOString(),
      timeZone: start.zone?.tzid || undefined,
    },
    end: {
      dateTime: end.toJSDate().toISOString(),
      timeZone: end.zone?.tzid || undefined,
    },
  };
}

export function parseIcsToCalendarEvents(
  icsText: string,
  timeMinIso: string,
  timeMaxIso: string
): CalendarEventRaw[] {
  const trimmed = icsText.trim();
  if (!trimmed) return [];

  const timeMinMs = new Date(timeMinIso).getTime();
  const timeMaxMs = new Date(timeMaxIso).getTime();
  if (Number.isNaN(timeMinMs) || Number.isNaN(timeMaxMs)) {
    return [];
  }

  const jcalData = ICAL.parse(trimmed);
  const rootComp = new ICAL.Component(jcalData);
  registerVTimezones(rootComp);

  const vevents = rootComp.getAllSubcomponents('vevent');
  const masterUids = new Set<string>();
  const results: CalendarEventRaw[] = [];

  for (const veventComp of vevents) {
    const ev = new ICAL.Event(veventComp);
    if (!ev.isRecurrenceException() && ev.uid) {
      masterUids.add(ev.uid);
    }
  }

  let fallbackIdx = 0;

  for (const veventComp of vevents) {
    const event = new ICAL.Event(veventComp);
    const baseUid = event.uid || `ics_${fallbackIdx++}`;

    // Las excepciones con RECURRENCE-ID ya se procesan vía masterEvent.getOccurrenceDetails()
    if (event.isRecurrenceException() && masterUids.has(baseUid)) {
      continue;
    }

    if (event.isRecurring()) {
      const iterator = event.iterator();
      let safetyCount = 0;
      let next: ICAL.Time | null;

      while ((next = iterator.next()) !== null && safetyCount < 1500) {
        safetyCount++;
        const nextStartMs = next.toJSDate().getTime();
        if (nextStartMs > timeMaxMs) {
          break;
        }

        const details = event.getOccurrenceDetails(next);
        const occStart = details.startDate;
        const occEnd = details.endDate;
        const occStartMs = occStart.toJSDate().getTime();
        const occEndMs = occEnd.toJSDate().getTime();

        if (occEndMs > timeMinMs && occStartMs <= timeMaxMs) {
          const itemEvent = details.item || event;
          const occId = `${baseUid}_${occStart.toICALString()}`;
          const mapped = buildCalendarEventRaw({
            id: occId,
            comp: itemEvent.component,
            event: itemEvent,
            start: occStart,
            end: occEnd,
          });
          if (mapped) results.push(mapped);
        }
      }
      continue;
    }

    const start = event.startDate;
    const end = event.endDate || start;
    const startMs = start.toJSDate().getTime();
    const endMs = Math.max(startMs + 60_000, end.toJSDate().getTime());

    if (endMs > timeMinMs && startMs <= timeMaxMs) {
      const mapped = buildCalendarEventRaw({
        id: baseUid,
        comp: veventComp,
        event,
        start,
        end,
      });
      if (mapped) results.push(mapped);
    }
  }

  results.sort((a, b) => {
    const aTime = new Date(a.start.dateTime || `${a.start.date}T00:00:00`).getTime();
    const bTime = new Date(b.start.dateTime || `${b.start.date}T00:00:00`).getTime();
    return aTime - bTime;
  });

  return results;
}
