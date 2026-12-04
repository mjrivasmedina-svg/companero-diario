import { GoogleGenAI } from '@google/genai';
import type { Config, Context } from '@netlify/functions';

interface InteractionResultLike {
  output_text?: string;
}

export default async (req: Request, _context: Context): Promise<Response> => {
  const apiKey = (Netlify.env.get('GEMINI_API_KEY') || '').trim();
  if (!apiKey) {
    return Response.json(
      { error: 'GEMINI_API_KEY no configurada en las variables de Netlify (scope Functions).' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  try {
    const body = (await req.json()) as {
      text?: string;
      frictionTasks?: string[];
    };

    const rawText = String(body.text || '').trim();
    if (!rawText) {
      return Response.json(
        { error: 'Falta texto para procesar.' },
        { status: 400, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const frictionTasks = Array.isArray(body.frictionTasks)
      ? body.frictionTasks.join(', ')
      : 'Ninguna';

    const instruction = `Eres un asistente experto en TDAH. Separa ideas mezcladas en tareas atómicas en español neutro latino.
Reglas:
- Si menciona "mañana", estado = "MANANA"; de lo contrario estado = "BANDEJA".
- categoria: "ANCLA" solo si dice explícitamente tarea ancla/principal; si no, "SECUNDARIA".
- carga_mental: "ALTA", "MEDIA" o "BAJA".
- duracion_estimada_min: entero entre 5 y 120.
- primer_micro_paso: UNA acción física concreta de menos de 3 minutos. Si coincide con estas tareas de alta fricción (${frictionTasks}), haz el micro-paso de menos de 90 segundos.
Devuelve SOLO un JSON con formato: {"items": [{"titulo": string, "categoria": "ANCLA"|"SECUNDARIA", "carga_mental": "ALTA"|"MEDIA"|"BAJA", "duracion_estimada_min": number, "primer_micro_paso": string, "estado": "BANDEJA"|"MANANA", "urgente": boolean, "prioridad": number}]}.`;

    const ai = new GoogleGenAI({ apiKey });
    const interaction = (await ai.interactions.create({
      model: 'gemini-3.8-flash',
      system_instruction: instruction,
      input: rawText,
      response_mime_type: 'application/json',
    })) as unknown as InteractionResultLike;

    const textOut = (interaction.output_text || '{}').trim();
    const jsonMatch = textOut.match(/\{[\s\S]*\}/);
    const parsed = jsonMatch ? (JSON.parse(jsonMatch[0]) as { items?: unknown[] }) : { items: [] };

    return Response.json(
      { items: Array.isArray(parsed.items) ? parsed.items : [] },
      { status: 200, headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : 'Error procesando Brain Dump' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } }
    );
  }
};

export const config: Config = {
  path: '/api/ai/brain-dump',
  method: ['POST'],
};
