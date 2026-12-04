import { describe, expect, it } from 'vitest';
import {
  POCKET_CHECKLIST,
  PREP_BLOCK_MINUTES,
  translateCalendarEvents,
} from '../src/engine/googleCalendar.ts';
import { CalendarEventRaw } from '../src/types/domain.ts';

describe('Integración Google Calendar - Reglas de filtrado y traslado', () => {
  it('convierte todo el día y transparentes en notas discretas, ocupados en FixedBlock, y lugar físico en PrepBlock de 35 min', () => {
    const events: CalendarEventRaw[] = [
      {
        id: 'ev_all_day',
        summary: 'Cumpleaños de Ana',
        status: 'confirmed',
        start: { date: '2026-12-01' },
        end: { date: '2026-12-02' },
      },
      {
        id: 'ev_transparent',
        summary: 'Bloque opcional de lectura',
        status: 'confirmed',
        transparency: 'transparent',
        start: { dateTime: '2026-12-01T15:00:00-03:00' },
        end: { dateTime: '2026-12-01T15:30:00-03:00' },
      },
      {
        id: 'ev_physical',
        summary: 'Cita odontológica',
        location: 'Av. Providencia 1420, Oficina 402',
        status: 'confirmed',
        transparency: 'opaque',
        start: { dateTime: '2026-12-01T12:00:00-03:00' },
        end: { dateTime: '2026-12-01T13:00:00-03:00' },
      },
      {
        id: 'ev_virtual',
        summary: 'Llamada Meet',
        location: 'https://meet.google.com/xyz-abcd-efg',
        status: 'confirmed',
        transparency: 'opaque',
        start: { dateTime: '2026-12-01T17:00:00-03:00' },
        end: { dateTime: '2026-12-01T17:45:00-03:00' },
      },
    ];

    const res = translateCalendarEvents(events, '2026-12-01');

    // 1. Todo el día y transparentes -> infoNotes sin bloquear horas
    expect(res.infoNotes).toHaveLength(2);
    expect(res.infoNotes.map((n) => n.reason)).toEqual(['ALL_DAY', 'TRANSPARENT']);

    // 2. Solo eventos opaque con hora -> FixedBlock
    expect(res.fixedBlocks).toHaveLength(2);
    expect(res.fixedBlocks.map((b) => b.eventId)).toEqual(['ev_physical', 'ev_virtual']);

    // 3. Ubicación física -> PrepBlock de 35 min antes del evento con recordatorio de bolsillo
    expect(res.prepBlocks).toHaveLength(1);
    const prep = res.prepBlocks[0];
    expect(prep.durationMin).toBe(PREP_BLOCK_MINUTES);
    expect(prep.endIso).toBe(res.fixedBlocks[0].startIso);
    expect(prep.pocketChecklist).toEqual(POCKET_CHECKLIST);
  });
});
