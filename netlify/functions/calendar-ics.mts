import type { Config, Context } from '@netlify/functions';
import { parseIcsToCalendarEvents } from '../../src/engine/icsParser.ts';

function normalizeIcsUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  const normalized = trimmed.replace(/^webcal:\/\//i, 'https://');
  try {
    const parsed = new URL(normalized);
    if (parsed.protocol !== 'https:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export default async (req: Request, _context: Context): Promise<Response> => {
  const rawEnvUrl = (Netlify.env.get('GOOGLE_CALENDAR_ICS_URL') || '').trim();
  if (!rawEnvUrl) {
    return Response.json(
      { configured: false, items: [] },
      { status: 200, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const safeUrl = normalizeIcsUrl(rawEnvUrl);
  if (!safeUrl) {
    return Response.json(
      {
        configured: false,
        items: [],
        error: 'GOOGLE_CALENDAR_ICS_URL debe ser un enlace HTTPS válido (.ics).',
      },
      { status: 400, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  try {
    const url = new URL(req.url);
    const now = new Date();
    const defaultMin = new Date(now.getTime() - 12 * 3600 * 1000).toISOString();
    const defaultMax = new Date(now.getTime() + 48 * 3600 * 1000).toISOString();

    const timeMin = url.searchParams.get('timeMin') || defaultMin;
    const timeMax = url.searchParams.get('timeMax') || defaultMax;

    const upstream = await fetch(safeUrl, {
      headers: {
        'User-Agent': 'CompaneroDiario/1.0',
        Accept: 'text/calendar, text/plain;q=0.9, */*;q=0.8',
      },
    });

    if (!upstream.ok) {
      return Response.json(
        {
          configured: true,
          items: [],
          error: `Google Calendar devolvió HTTP ${upstream.status} al leer el enlace iCal.`,
        },
        { status: 502, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const icsText = await upstream.text();
    const items = parseIcsToCalendarEvents(icsText, timeMin, timeMax);

    return Response.json(
      {
        configured: true,
        items,
        syncedAt: new Date().toISOString(),
      },
      { status: 200, headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    return Response.json(
      {
        configured: true,
        items: [],
        error: err instanceof Error ? err.message : 'Error leyendo el calendario iCal.',
      },
      { status: 500, headers: { 'Cache-Control': 'no-store' } }
    );
  }
};

export const config: Config = {
  path: '/api/calendar/ics',
  method: ['GET'],
};
