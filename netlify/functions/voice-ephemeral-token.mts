import { GoogleGenAI } from '@google/genai';
import type { Config, Context } from '@netlify/functions';

export default async (_req: Request, _context: Context): Promise<Response> => {
  const apiKey = (Netlify.env.get('GEMINI_API_KEY') || '').trim();
  const gatewayBaseUrl = (Netlify.env.get('GOOGLE_GEMINI_BASE_URL') || '').trim();

  if (!apiKey) {
    return Response.json(
      { error: 'GEMINI_API_KEY no configurada en las variables de Netlify.' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  if (gatewayBaseUrl) {
    return Response.json(
      {
        error: 'Netlify AI Gateway usa modo Gemini 3.8 Flash con voz.',
        fallbackToFlash: true,
      },
      { status: 400, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  try {
    const alphaAi = new GoogleGenAI({
      apiKey,
      httpOptions: { apiVersion: 'v1alpha' },
    });

    const expireTime = new Date(Date.now() + 25 * 60_000).toISOString();
    const token = await alphaAi.authTokens.create({
      config: {
        uses: 2,
        expireTime,
      },
    });

    return Response.json(
      {
        token: token.name,
        expireTime,
      },
      { status: 200, headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : 'Error generando token efímero' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } }
    );
  }
};

export const config: Config = {
  path: '/api/voice/ephemeral-token',
  method: ['POST'],
};
