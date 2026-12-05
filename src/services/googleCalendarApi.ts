import { CalendarEventRaw } from '../types/domain.ts';
import { addMinutes, getLocalDayBounds, toLocalIso } from '../utils/time.ts';

export const CALENDAR_MIN_SCOPE = 'https://www.googleapis.com/auth/calendar.readonly';
export const CALENDAR_WRITE_SCOPE_FUTURE = 'https://www.googleapis.com/auth/calendar.events';

interface GoogleTokenResponse {
  access_token?: string;
  error?: string;
  expires_in?: number;
}

interface GoogleOAuth2Client {
  requestAccessToken: (overrideConfig?: { prompt?: string }) => void;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        oauth2?: {
          initTokenClient: (config: {
            client_id: string;
            scope: string;
            callback: (resp: GoogleTokenResponse) => void;
            error_callback?: (err: { type?: string; message?: string }) => void;
          }) => GoogleOAuth2Client;
        };
      };
    };
  }
}

export function createDemoCalendarEvents(baseDate: Date = new Date()): CalendarEventRaw[] {
  const year = baseDate.getFullYear();
  const month = baseDate.getMonth();
  const day = baseDate.getDate();

  const fixed1Start = new Date(year, month, day, 12, 30, 0, 0);
  const fixed1End = addMinutes(fixed1Start, 60);

  const fixed2Start = new Date(year, month, day, 17, 0, 0, 0);
  const fixed2End = addMinutes(fixed2Start, 45);

  const transparentStart = new Date(year, month, day, 15, 0, 0, 0);
  const transparentEnd = addMinutes(transparentStart, 30);

  const dayStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

  return [
    {
      id: 'demo_allday_1',
      summary: 'Pago automático de servicios',
      status: 'confirmed',
      start: { date: dayStr },
      end: { date: dayStr },
    },
    {
      id: 'demo_fixed_clinic',
      summary: 'Control médico preventivo',
      location: 'Av. Providencia 1420, Piso 4, Centro Médico',
      status: 'confirmed',
      transparency: 'opaque',
      start: { dateTime: toLocalIso(fixed1Start) },
      end: { dateTime: toLocalIso(fixed1End) },
    },
    {
      id: 'demo_transparent_1',
      summary: 'Ventana opcional de lectura',
      status: 'confirmed',
      transparency: 'transparent',
      start: { dateTime: toLocalIso(transparentStart) },
      end: { dateTime: toLocalIso(transparentEnd) },
    },
    {
      id: 'demo_fixed_call',
      summary: 'Llamada semanal de coordinación',
      location: 'https://meet.google.com/abc-defg-hij',
      status: 'confirmed',
      transparency: 'opaque',
      start: { dateTime: toLocalIso(fixed2Start) },
      end: { dateTime: toLocalIso(fixed2End) },
    },
  ];
}

export function isGisLoaded(): boolean {
  return Boolean(typeof window !== 'undefined' && window.google?.accounts?.oauth2);
}

export function requestGoogleCalendarToken(
  clientId: string,
  interactive: boolean = true
): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!clientId.trim()) {
      reject(new Error('Falta configurar el Client ID de Google OAuth 2.0 en Ajustes.'));
      return;
    }
    if (!isGisLoaded()) {
      reject(
        new Error(
          'El script de Google Identity Services aún no carga o no hay conexión a internet.'
        )
      );
      return;
    }

    const tokenClient = window.google!.accounts!.oauth2!.initTokenClient({
      client_id: clientId.trim(),
      scope: CALENDAR_MIN_SCOPE,
      callback: (resp) => {
        if (resp.error || !resp.access_token) {
          reject(new Error(resp.error || 'No se obtuvo permiso de Google Calendar.'));
          return;
        }
        resolve(resp.access_token);
      },
      error_callback: (err) => {
        reject(new Error(err?.message || err?.type || 'Autorización cancelada.'));
      },
    });

    tokenClient.requestAccessToken({ prompt: interactive ? 'consent' : '' });
  });
}

export async function fetchCalendarWindow(
  accessToken: string,
  baseDate: Date = new Date()
): Promise<CalendarEventRaw[]> {
  const { timeMin, timeMax } = getLocalDayBounds(baseDate);
  const params = new URLSearchParams({
    singleEvents: 'true',
    orderBy: 'startTime',
    timeMin,
    timeMax,
  });

  const url = `https://www.googleapis.com/calendar/v3/calendars/primary/events?${params.toString()}`;
  const response = await fetch(url, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw new Error(`Error al consultar Google Calendar (${response.status}): ${body}`);
  }

  const json = (await response.json()) as { items?: CalendarEventRaw[] };
  return Array.isArray(json.items) ? json.items : [];
}

export interface IcsSyncResponse {
  configured: boolean;
  items: CalendarEventRaw[];
  syncedAt?: string;
  error?: string;
}

export async function fetchIcsCalendarWindow(
  baseDate: Date = new Date()
): Promise<IcsSyncResponse> {
  const { timeMin, timeMax } = getLocalDayBounds(baseDate);
  const params = new URLSearchParams({ timeMin, timeMax });

  const response = await fetch(`/api/calendar/ics?${params.toString()}`, {
    headers: { Accept: 'application/json' },
  });

  const data = (await response.json().catch(() => ({}))) as Partial<IcsSyncResponse>;
  if (!response.ok) {
    throw new Error(
      data.error || `No pude sincronizar tu calendario iCal (${response.status}).`
    );
  }

  return {
    configured: Boolean(data.configured),
    items: Array.isArray(data.items) ? data.items : [],
    syncedAt: data.syncedAt,
    error: data.error,
  };
}
