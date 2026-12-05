import { GoogleGenAI, type Content, type FunctionDeclaration } from '@google/genai';
import type { Config, Context } from '@netlify/functions';

function extractText(content: Content | undefined): string {
  if (!content?.parts?.length) return '';
  return content.parts
    .map((p) => (typeof p.text === 'string' ? p.text : ''))
    .join('')
    .trim();
}

export default async (req: Request, _context: Context): Promise<Response> => {
  const apiKey = (Netlify.env.get('GEMINI_API_KEY') || '').trim();
  if (!apiKey) {
    return Response.json(
      { error: 'GEMINI_API_KEY no configurada en las variables de Netlify.' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  try {
    const body = (await req.json()) as {
      contents?: Content[];
      input?: string;
      systemInstruction?: string;
      functionDeclarations?: FunctionDeclaration[];
    };

    const contents: Content[] = Array.isArray(body.contents) && body.contents.length > 0
      ? body.contents
      : body.input
        ? [{ role: 'user', parts: [{ text: String(body.input) }] }]
        : [];

    if (contents.length === 0) {
      return Response.json(
        { error: 'Falta el mensaje de entrada para conversar.' },
        { status: 400, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    // Cero argumentos permite que @google/genai use GEMINI_API_KEY y GOOGLE_GEMINI_BASE_URL (AI Gateway) automáticamente
    const ai = new GoogleGenAI({});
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
    const text = extractText(modelContent || undefined) || (resp.text || '').trim();
    const functionCalls = (resp.functionCalls || []).map((fc, idx) => ({
      id: fc.id || `fc_${idx}`,
      name: fc.name || '',
      args: (fc.args || {}) as Record<string, unknown>,
    }));

    return Response.json(
      {
        text,
        functionCalls,
        modelContent,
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
