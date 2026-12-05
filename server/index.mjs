import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI } from '@google/genai';
import { parseIcsToCalendarEvents } from '../src/engine/icsParser.ts';
import { resolveWeatherForecast } from '../src/engine/weatherFormat.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = join(__dirname, '..');

function loadLocalEnv() {
  const envPath = join(ROOT_DIR, '.env');
  if (!existsSync(envPath)) return;
  const lines = readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    const val = trimmed.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, '');
    if (key && !(key in process.env)) {
      process.env[key] = val;
    }
  }
}

loadLocalEnv();

const PORT = Number(process.env.PORT || 8787);
const GEMINI_API_KEY = (process.env.GEMINI_API_KEY || '').trim();
const GOOGLE_GEMINI_BASE_URL = (process.env.GOOGLE_GEMINI_BASE_URL || '').trim();
const GOOGLE_CALENDAR_ICS_URL = (process.env.GOOGLE_CALENDAR_ICS_URL || '').trim();

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 1_000_000) {
        reject(new Error('Body demasiado grande'));
      }
    });
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, payload) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(payload));
}

function extractText(content) {
  if (!content?.parts?.length) return '';
  return content.parts
    .map((p) => (typeof p.text === 'string' ? p.text : ''))
    .join('')
    .trim();
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://127.0.0.1:${PORT}`);

  if (req.method === 'GET' && url.pathname === '/api/health') {
    const isAiGateway = Boolean(GOOGLE_GEMINI_BASE_URL);
    return sendJson(res, 200, {
      ok: true,
      hasGeminiKey: Boolean(GEMINI_API_KEY),
      hasDirectLiveSupport: Boolean(GEMINI_API_KEY) && !isAiGateway,
      usingAiGateway: isAiGateway,
      hasCalendarIcs: Boolean(GOOGLE_CALENDAR_ICS_URL),
      liveModel: 'gemini-3.8-live',
      flashModel: 'gemini-3.8-flash',
    });
  }

  if (req.method === 'GET' && url.pathname === '/api/calendar/ics') {
    if (!GOOGLE_CALENDAR_ICS_URL) {
      return sendJson(res, 200, { configured: false, items: [] });
    }
    const safeUrl = GOOGLE_CALENDAR_ICS_URL.replace(/^webcal:\/\//i, 'https://');
    if (!/^https:\/\//i.test(safeUrl)) {
      return sendJson(res, 400, {
        configured: false,
        items: [],
        error: 'GOOGLE_CALENDAR_ICS_URL debe ser una URL HTTPS válida.',
      });
    }
    try {
      const now = new Date();
      const timeMin =
        url.searchParams.get('timeMin') ||
        new Date(now.getTime() - 12 * 3600 * 1000).toISOString();
      const timeMax =
        url.searchParams.get('timeMax') ||
        new Date(now.getTime() + 48 * 3600 * 1000).toISOString();

      const upstream = await fetch(safeUrl, {
        headers: {
          'User-Agent': 'CompaneroDiario/1.0',
          Accept: 'text/calendar, text/plain;q=0.9, */*;q=0.8',
        },
      });
      if (!upstream.ok) {
        return sendJson(res, 502, {
          configured: true,
          items: [],
          error: `Google Calendar devolvió HTTP ${upstream.status}.`,
        });
      }
      const icsText = await upstream.text();
      const items = parseIcsToCalendarEvents(icsText, timeMin, timeMax);
      return sendJson(res, 200, {
        configured: true,
        items,
        syncedAt: new Date().toISOString(),
      });
    } catch (err) {
      return sendJson(res, 500, {
        configured: true,
        items: [],
        error: err instanceof Error ? err.message : 'Error leyendo el enlace iCal.',
      });
    }
  }

  if (req.method === 'GET' && url.pathname === '/api/weather') {
    try {
      const city = url.searchParams.get('city') || undefined;
      const latParam = url.searchParams.get('lat');
      const lonParam = url.searchParams.get('lon');
      const lat = latParam !== null && Number.isFinite(Number(latParam)) ? Number(latParam) : undefined;
      const lon = lonParam !== null && Number.isFinite(Number(lonParam)) ? Number(lonParam) : undefined;
      const payload = await resolveWeatherForecast({ city, lat, lon });
      return sendJson(res, 200, payload);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'No pude consultar el pronóstico del tiempo.';
      const status = message.includes('No pude encontrar el clima') ? 404 : 502;
      return sendJson(res, status, { error: message });
    }
  }

  if (!GEMINI_API_KEY) {
    return sendJson(res, 503, {
      error: 'GEMINI_API_KEY no configurada en .env del servidor.',
    });
  }

  const ai = new GoogleGenAI({});

  if (req.method === 'POST' && url.pathname === '/api/ai/chat') {
    try {
      const body = await readJsonBody(req);
      const contents =
        Array.isArray(body.contents) && body.contents.length > 0
          ? body.contents
          : body.input
            ? [{ role: 'user', parts: [{ text: String(body.input) }] }]
            : [];

      if (contents.length === 0) {
        return sendJson(res, 400, { error: 'Falta mensaje de entrada.' });
      }

      const resp = await ai.models.generateContent({
        model: 'gemini-3.8-flash',
        contents,
        config: {
          systemInstruction: body.systemInstruction || undefined,
          tools:
            Array.isArray(body.functionDeclarations) && body.functionDeclarations.length > 0
              ? [{ functionDeclarations: body.functionDeclarations }]
              : undefined,
        },
      });

      const modelContent = resp.candidates?.[0]?.content || null;
      const text = extractText(modelContent) || (resp.text || '').trim();
      const functionCalls = (resp.functionCalls || []).map((fc, idx) => ({
        id: fc.id || `fc_${idx}`,
        name: fc.name || '',
        args: fc.args || {},
      }));

      return sendJson(res, 200, {
        text,
        functionCalls,
        modelContent,
      });
    } catch (err) {
      return sendJson(res, 500, {
        error: err instanceof Error ? err.message : 'Error en Gemini Flash',
      });
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/ai/brain-dump') {
    try {
      const body = await readJsonBody(req);
      const rawText = String(body.text || '').trim();
      const frictionTasks = Array.isArray(body.frictionTasks)
        ? body.frictionTasks.join(', ')
        : 'Ninguna';

      if (!rawText) {
        return sendJson(res, 400, { error: 'Falta texto para procesar.' });
      }

      const instruction = `Eres un asistente experto en TDAH. Separa ideas mezcladas en tareas atómicas en español neutro latino.
Reglas:
- Si menciona "mañana", estado = "MANANA"; de lo contrario estado = "BANDEJA".
- categoria: "ANCLA" solo si dice explícitamente tarea ancla/principal; si no, "SECUNDARIA".
- carga_mental: "ALTA", "MEDIA" o "BAJA".
- duracion_estimada_min: entero entre 5 y 120.
- primer_micro_paso: UNA acción física concreta de menos de 3 minutos. Si coincide con estas tareas de alta fricción (${frictionTasks}), haz el micro-paso de menos de 90 segundos.
Devuelve SOLO un JSON con formato: {"items": [{"titulo": string, "categoria": "ANCLA"|"SECUNDARIA", "carga_mental": "ALTA"|"MEDIA"|"BAJA", "duracion_estimada_min": number, "primer_micro_paso": string, "estado": "BANDEJA"|"MANANA", "urgente": boolean, "prioridad": number}]}.`;

      const resp = await ai.models.generateContent({
        model: 'gemini-3.8-flash',
        contents: rawText,
        config: {
          systemInstruction: instruction,
          responseMimeType: 'application/json',
        },
      });

      const textOut = (resp.text || '{}').trim();
      const jsonMatch = textOut.match(/\{[\s\S]*\}/);
      const parsed = jsonMatch ? JSON.parse(jsonMatch[0]) : { items: [] };
      return sendJson(res, 200, {
        items: Array.isArray(parsed.items) ? parsed.items : [],
      });
    } catch (err) {
      return sendJson(res, 500, {
        error: err instanceof Error ? err.message : 'Error procesando Brain Dump',
      });
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/voice/ephemeral-token') {
    if (GOOGLE_GEMINI_BASE_URL) {
      return sendJson(res, 400, {
        error: 'Netlify AI Gateway usa modo Gemini 3.8 Flash con voz.',
        fallbackToFlash: true,
      });
    }
    try {
      const alphaAi = new GoogleGenAI({
        apiKey: GEMINI_API_KEY,
        httpOptions: { apiVersion: 'v1alpha' },
      });

      const expireTime = new Date(Date.now() + 25 * 60_000).toISOString();
      const token = await alphaAi.authTokens.create({
        config: {
          uses: 2,
          expireTime,
        },
      });

      return sendJson(res, 200, {
        token: token.name,
        expireTime,
      });
    } catch (err) {
      return sendJson(res, 500, {
        error: err instanceof Error ? err.message : 'Error generando token efímero',
      });
    }
  }

  return sendJson(res, 404, { error: 'Ruta no encontrada' });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(
    `[Compañero Diario API] Escuchando en http://127.0.0.1:${PORT} (Gemini API: ${
      GEMINI_API_KEY ? 'ACTIVA' : 'SIN CLAVE - modo offline disponible'
    })`
  );
});
