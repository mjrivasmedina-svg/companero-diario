import { GoogleGenAI } from '@google/genai';
import type { Config, Context } from '@netlify/functions';

interface InteractionStepLike {
  type: string;
  id?: string;
  name?: string;
  arguments?: Record<string, unknown>;
}

interface InteractionResultLike {
  id?: string;
  output_text?: string;
  steps?: InteractionStepLike[];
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
      input?: unknown;
      systemInstruction?: string;
      previousInteractionId?: string;
      tools?: unknown[];
    };

    const ai = new GoogleGenAI({ apiKey });
    const interaction = (await ai.interactions.create({
      model: 'gemini-3.8-flash',
      system_instruction: body.systemInstruction || undefined,
      tools: Array.isArray(body.tools) ? (body.tools as never) : undefined,
      previous_interaction_id: body.previousInteractionId || undefined,
      input: body.input as never,
    })) as unknown as InteractionResultLike;

    const functionCalls = (interaction.steps || [])
      .filter((s) => s.type === 'function_call')
      .map((s) => ({
        id: s.id || '',
        name: s.name || '',
        arguments: s.arguments || {},
      }));

    return Response.json(
      {
        id: interaction.id,
        output_text: interaction.output_text || '',
        function_calls: functionCalls,
      },
      { status: 200, headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : 'Error en Gemini Flash' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } }
    );
  }
};

export const config: Config = {
  path: '/api/ai/chat',
  method: ['POST'],
};
