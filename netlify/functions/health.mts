import type { Config, Context } from '@netlify/functions';

export default async (_req: Request, _context: Context): Promise<Response> => {
  const apiKey = (Netlify.env.get('GEMINI_API_KEY') || '').trim();
  const icsUrl = (Netlify.env.get('GOOGLE_CALENDAR_ICS_URL') || '').trim();
  return Response.json(
    {
      ok: true,
      hasGeminiKey: Boolean(apiKey),
      hasCalendarIcs: Boolean(icsUrl),
      liveModel: 'gemini-3.8-live',
      flashModel: 'gemini-3.8-flash',
    },
    {
      status: 200,
      headers: {
        'Cache-Control': 'no-store',
      },
    }
  );
};

export const config: Config = {
  path: '/api/health',
  method: ['GET'],
};
