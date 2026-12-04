const PAD = (n: number): string => String(n).padStart(2, '0');

export function getTodayKey(date: Date = new Date()): string {
  return `${date.getFullYear()}-${PAD(date.getMonth() + 1)}-${PAD(date.getDate())}`;
}

export function toLocalIso(date: Date): string {
  const offsetMin = -date.getTimezoneOffset();
  const sign = offsetMin >= 0 ? '+' : '-';
  const absOffset = Math.abs(offsetMin);
  const hh = PAD(Math.floor(absOffset / 60));
  const mm = PAD(absOffset % 60);
  return `${date.getFullYear()}-${PAD(date.getMonth() + 1)}-${PAD(date.getDate())}T${PAD(
    date.getHours()
  )}:${PAD(date.getMinutes())}:${PAD(date.getSeconds())}${sign}${hh}:${mm}`;
}

export function parseTimeOnDate(baseDate: Date, hhmm: string): Date {
  const [rawH, rawM] = hhmm.split(':').map((v) => Number(v));
  const h = Number.isFinite(rawH) ? rawH : 8;
  const m = Number.isFinite(rawM) ? rawM : 30;
  return new Date(
    baseDate.getFullYear(),
    baseDate.getMonth(),
    baseDate.getDate(),
    h,
    m,
    0,
    0
  );
}

export function addMinutes(dateOrIso: Date | string, minutes: number): Date {
  const d = typeof dateOrIso === 'string' ? new Date(dateOrIso) : new Date(dateOrIso.getTime());
  return new Date(d.getTime() + minutes * 60_000);
}

export function addSeconds(dateOrIso: Date | string, seconds: number): Date {
  const d = typeof dateOrIso === 'string' ? new Date(dateOrIso) : new Date(dateOrIso.getTime());
  return new Date(d.getTime() + seconds * 1_000);
}

export function diffMinutes(startIso: string | Date, endIso: string | Date): number {
  const s = typeof startIso === 'string' ? new Date(startIso).getTime() : startIso.getTime();
  const e = typeof endIso === 'string' ? new Date(endIso).getTime() : endIso.getTime();
  return Math.round((e - s) / 60_000);
}

export function diffSeconds(startIso: string | Date, endIso: string | Date): number {
  const s = typeof startIso === 'string' ? new Date(startIso).getTime() : startIso.getTime();
  const e = typeof endIso === 'string' ? new Date(endIso).getTime() : endIso.getTime();
  return Math.round((e - s) / 1_000);
}

export function formatTimeShort(dateOrIso: Date | string): string {
  const d = typeof dateOrIso === 'string' ? new Date(dateOrIso) : dateOrIso;
  if (Number.isNaN(d.getTime())) return '--:--';
  return `${PAD(d.getHours())}:${PAD(d.getMinutes())}`;
}

export function formatDurationCompact(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  if (mins >= 60) {
    const hrs = Math.floor(mins / 60);
    const remMins = mins % 60;
    return `${hrs}h ${PAD(remMins)}m`;
  }
  return `${PAD(mins)}:${PAD(secs)}`;
}

export function formatNaturalTime(date: Date = new Date()): string {
  const h = date.getHours();
  const m = date.getMinutes();
  const hourNames = [
    'doce',
    'una',
    'dos',
    'tres',
    'cuatro',
    'cinco',
    'seis',
    'siete',
    'ocho',
    'nueve',
    'diez',
    'once',
    'doce',
    'una',
    'dos',
    'tres',
    'cuatro',
    'cinco',
    'seis',
    'siete',
    'ocho',
    'nueve',
    'diez',
    'once',
  ];
  const period = h < 12 ? 'de la mañana' : h < 19 ? 'de la tarde' : 'de la noche';
  const hText = hourNames[h] ?? String(h);
  const prefix = h === 1 || h === 13 ? 'la' : 'las';

  if (m === 0) return `${prefix} ${hText} en punto ${period}`;
  if (m === 15) return `${prefix} ${hText} y cuarto ${period}`;
  if (m === 30) return `${prefix} ${hText} y media ${period}`;
  if (m === 45) {
    const nextH = (h + 1) % 24;
    const nextPrefix = nextH === 1 || nextH === 13 ? 'la' : 'las';
    const nextPeriod = nextH < 12 ? 'de la mañana' : nextH < 19 ? 'de la tarde' : 'de la noche';
    return `un cuarto para ${nextPrefix} ${hourNames[nextH]} ${nextPeriod}`;
  }
  return `${prefix} ${hText} con ${m} minutos ${period}`;
}

export function getLocalDayBounds(baseDate: Date = new Date()): {
  timeMin: string;
  timeMax: string;
} {
  const startToday = new Date(
    baseDate.getFullYear(),
    baseDate.getMonth(),
    baseDate.getDate(),
    0,
    0,
    0,
    0
  );
  const endTomorrow = new Date(
    baseDate.getFullYear(),
    baseDate.getMonth(),
    baseDate.getDate() + 1,
    23,
    59,
    59,
    999
  );
  return {
    timeMin: toLocalIso(startToday),
    timeMax: toLocalIso(endTomorrow),
  };
}

export function createUid(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
}
