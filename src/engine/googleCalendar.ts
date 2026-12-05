import { CalendarEventRaw, InfoNote, ScheduleBlock } from '../types/domain.ts';
import { addMinutes, diffMinutes, formatTimeShort, getTodayKey, toLocalIso } from '../utils/time.ts';

const VIRTUAL_MEETING_HOST_REGEX =
  /^(https?:\/\/)?(meet\.google\.com|[\w.-]*zoom\.us|teams\.microsoft\.com|whereby\.com|webex\.com)/i;

const PHYSICAL_ADDRESS_HINT_REGEX =
  /(calle|av\.|avenida|piso|oficina|clínica|clinica|centro|hospital|consulta|local|sala|pasaje|edif|edificio|plaza|campus|\d{2,4})/i;

export const PREP_BLOCK_MINUTES = 35;
export const POCKET_CHECKLIST: string[] = ['Llaves', 'Documentos', 'Billetera'];

export function isPhysicalLocation(location?: string): boolean {
  if (!location) return false;
  const trimmed = location.trim();
  if (!trimmed) return false;
  if (VIRTUAL_MEETING_HOST_REGEX.test(trimmed)) return false;
  if (/^https?:\/\//i.test(trimmed) && !PHYSICAL_ADDRESS_HINT_REGEX.test(trimmed)) {
    return false;
  }
  const lower = trimmed.toLowerCase();
  if (
    lower === 'online' ||
    lower === 'remoto' ||
    lower === 'virtual' ||
    lower === 'videollamada' ||
    lower === 'llamada'
  ) {
    return false;
  }
  return true;
}

export interface CalendarTranslationResult {
  fixedBlocks: ScheduleBlock[];
  prepBlocks: ScheduleBlock[];
  infoNotes: InfoNote[];
}

export function translateCalendarEvents(
  events: CalendarEventRaw[],
  targetDayKey?: string
): CalendarTranslationResult {
  const fixedBlocks: ScheduleBlock[] = [];
  const prepBlocks: ScheduleBlock[] = [];
  const infoNotes: InfoNote[] = [];

  for (const ev of events) {
    if (ev.status === 'cancelled') continue;

    const title = (ev.summary || 'Evento sin título').trim();
    const isAllDay = !ev.start?.dateTime;
    const isTransparent = ev.transparency === 'transparent';

    if (isAllDay || isTransparent) {
      if (targetDayKey) {
        if (isAllDay && ev.start?.date) {
          const startDay = ev.start.date;
          const endDay = ev.end?.date;
          const coversTarget =
            endDay && endDay > startDay
              ? targetDayKey >= startDay && targetDayKey < endDay
              : targetDayKey === startDay;
          if (!coversTarget) continue;
        } else if (ev.start?.dateTime) {
          const eventDay = getTodayKey(new Date(ev.start.dateTime));
          if (eventDay !== targetDayKey) continue;
        }
      }

      const timeLabel = isAllDay
        ? 'Todo el día'
        : `${formatTimeShort(ev.start.dateTime!)} – ${formatTimeShort(
            ev.end?.dateTime || ev.start.dateTime!
          )}`;

      infoNotes.push({
        id: `note_${ev.id}`,
        eventId: ev.id,
        title,
        reason: isAllDay ? 'ALL_DAY' : 'TRANSPARENT',
        timeLabel,
        location: ev.location?.trim() || undefined,
      });
      continue;
    }

    const startDate = new Date(ev.start.dateTime!);
    const endDate = ev.end?.dateTime
      ? new Date(ev.end.dateTime)
      : addMinutes(startDate, 60);

    if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime())) {
      continue;
    }

    const eventDayKey = getTodayKey(startDate);
    if (targetDayKey && eventDayKey !== targetDayKey) {
      continue;
    }

    const durationMin = Math.max(15, diffMinutes(startDate, endDate));
    const fixedBlock: ScheduleBlock = {
      id: `fixed_${ev.id}`,
      kind: 'FIXED_BLOCK',
      title,
      startIso: toLocalIso(startDate),
      endIso: toLocalIso(endDate),
      durationMin,
      eventId: ev.id,
      location: ev.location?.trim() || undefined,
      category: 'CITA_FIJA',
    };
    fixedBlocks.push(fixedBlock);

    if (isPhysicalLocation(ev.location)) {
      const prepStart = addMinutes(startDate, -PREP_BLOCK_MINUTES);
      prepBlocks.push({
        id: `prep_${ev.id}`,
        kind: 'PREP_BLOCK',
        title: `Traslado y preparación: ${title}`,
        forEventTitle: title,
        startIso: toLocalIso(prepStart),
        endIso: toLocalIso(startDate),
        durationMin: PREP_BLOCK_MINUTES,
        eventId: ev.id,
        location: ev.location?.trim(),
        pocketChecklist: [...POCKET_CHECKLIST],
        microStep: `Revisa bolsillo (${POCKET_CHECKLIST.join(', ')}) y sal rumbo a ${ev.location?.trim()}`,
      });
    }
  }

  fixedBlocks.sort((a, b) => new Date(a.startIso).getTime() - new Date(b.startIso).getTime());
  prepBlocks.sort((a, b) => new Date(a.startIso).getTime() - new Date(b.startIso).getTime());

  return { fixedBlocks, prepBlocks, infoNotes };
}
