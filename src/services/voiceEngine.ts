import { GoogleGenAI, type Content } from '@google/genai';
import { sanitizeForSpeech } from '../ai/systemPrompt.ts';
import {
  STANDARD_FUNCTION_DECLARATIONS,
  ToolExecutionCallbacks,
  executeToolCall,
} from '../ai/tools.ts';
import { AppState, ScheduleBlock, VoiceActionCard } from '../types/domain.ts';
import { formatNaturalTime, formatTimeShort } from '../utils/time.ts';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionConstructor = new () => SpeechRecognitionLike;

declare global {
  interface Window {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  }
}

export function isSpeechRecognitionSupported(): boolean {
  return Boolean(
    typeof window !== 'undefined' &&
      (window.SpeechRecognition || window.webkitSpeechRecognition)
  );
}

export function stopSpeakingImmediately(): void {
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    window.speechSynthesis.cancel();
  }
}

export function speakWithBargeIn(
  rawText: string,
  enabled: boolean = true,
  onStart?: () => void,
  onEnd?: () => void
): void {
  if (!enabled || typeof window === 'undefined' || !('speechSynthesis' in window)) {
    onEnd?.();
    return;
  }

  const text = sanitizeForSpeech(rawText);
  if (!text) {
    onEnd?.();
    return;
  }

  // Barge-in limpio: cancela cualquier locución en curso antes de empezar otra
  window.speechSynthesis.cancel();

  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = 'es-419';
  utterance.rate = 1.02;
  utterance.pitch = 1.0;

  const voices = window.speechSynthesis.getVoices();
  const preferredVoice =
    voices.find((v) => v.lang.toLowerCase().startsWith('es-419')) ||
    voices.find((v) => v.lang.toLowerCase().startsWith('es-mx')) ||
    voices.find((v) => v.lang.toLowerCase().startsWith('es'));
  if (preferredVoice) {
    utterance.voice = preferredVoice;
  }

  utterance.onstart = () => onStart?.();
  utterance.onend = () => onEnd?.();
  utterance.onerror = () => onEnd?.();

  window.speechSynthesis.speak(utterance);
}

export function startSpeechRecognition(callbacks: {
  onInterim?: (text: string) => void;
  onFinal: (text: string) => void;
  onError?: (reason: string) => void;
  onEnd?: () => void;
}): () => void {
  const Ctor =
    typeof window !== 'undefined'
      ? window.SpeechRecognition || window.webkitSpeechRecognition
      : undefined;

  if (!Ctor) {
    callbacks.onError?.('Tu navegador no tiene dictado por voz nativo. Usa el teclado rápido.');
    return () => {};
  }

  // Barge-in instantáneo: en cuanto el usuario activa escucha, callamos cualquier TTS en curso
  stopSpeakingImmediately();

  const recognition = new Ctor();
  recognition.lang = 'es-419';
  recognition.interimResults = true;
  recognition.continuous = false;

  let finished = false;
  let lastTranscript = '';

  recognition.onresult = (event) => {
    let interim = '';
    let finalText = '';

    for (let i = 0; i < event.results.length; i++) {
      const res = event.results[i];
      const part = res[0]?.transcript || '';
      if (res.isFinal) {
        finalText += `${part} `;
      } else {
        interim += part;
      }
    }

    const combined = (finalText || interim).trim();
    if (combined) {
      lastTranscript = combined;
      stopSpeakingImmediately();
    }

    if (finalText.trim()) {
      finished = true;
      callbacks.onFinal(finalText.trim());
    } else if (interim.trim()) {
      callbacks.onInterim?.(interim.trim());
    }
  };

  recognition.onerror = (ev) => {
    if (!finished) {
      callbacks.onError?.(ev.error || 'No pude escucharte bien.');
    }
  };

  recognition.onend = () => {
    if (!finished && lastTranscript.trim()) {
      finished = true;
      callbacks.onFinal(lastTranscript.trim());
    }
    callbacks.onEnd?.();
  };

  recognition.start();

  return () => {
    try {
      recognition.abort();
    } catch {
      // Ignorar si ya cerró
    }
  };
}

export interface ChatTurnResult {
  replyText: string;
  toolsExecuted: string[];
  historyContents?: Content[];
  actionCard?: VoiceActionCard;
}

export async function runGeminiFlashTurn(params: {
  userText: string;
  systemPrompt: string;
  toolCallbacks: ToolExecutionCallbacks;
  historyContents?: Content[];
  sessionApiKey?: string;
  hasBackend?: boolean;
}): Promise<ChatTurnResult> {
  const {
    userText,
    systemPrompt,
    toolCallbacks,
    historyContents = [],
    sessionApiKey,
    hasBackend,
  } = params;

  const executed: string[] = [];
  let latestActionCard: VoiceActionCard | undefined;
  const contents: Content[] = [
    ...historyContents.slice(-10),
    { role: 'user', parts: [{ text: userText }] },
  ];

  if (hasBackend) {
    for (let round = 0; round < 3; round++) {
      const resp = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents,
          systemInstruction: systemPrompt,
          functionDeclarations: STANDARD_FUNCTION_DECLARATIONS,
        }),
      });

      if (!resp.ok) {
        const err = await resp.text();
        throw new Error(`Error del servidor Gemini Flash: ${err}`);
      }

      const data = (await resp.json()) as {
        text?: string;
        modelContent?: Content | null;
        functionCalls?: Array<{
          id: string;
          name: string;
          args: Record<string, unknown>;
        }>;
      };

      if (data.modelContent) {
        contents.push(data.modelContent);
      }

      const calls = data.functionCalls || [];
      if (calls.length === 0) {
        const cleanReply = sanitizeForSpeech(data.text || 'Listo, aquí sigo contigo.');
        if (!data.modelContent) {
          contents.push({ role: 'model', parts: [{ text: cleanReply }] });
        }
        return {
          replyText: cleanReply,
          toolsExecuted: executed,
          historyContents: contents,
          actionCard: latestActionCard,
        };
      }

      const functionResponseParts = [];
      for (const call of calls) {
        const toolResult = await executeToolCall(call.name, call.args, toolCallbacks);
        const { actionCard, ...modelPayload } = toolResult as {
          actionCard?: VoiceActionCard;
          [key: string]: unknown;
        };
        if (actionCard) latestActionCard = actionCard;
        executed.push(call.name);
        functionResponseParts.push({
          functionResponse: {
            name: call.name,
            response: modelPayload,
          },
        });
      }
      contents.push({ role: 'user', parts: functionResponseParts });
    }
  }

  if (sessionApiKey?.trim()) {
    const ai = new GoogleGenAI({ apiKey: sessionApiKey.trim() });

    for (let round = 0; round < 3; round++) {
      const resp = await ai.models.generateContent({
        model: 'gemini-3.8-flash',
        contents,
        config: {
          systemInstruction: systemPrompt,
          tools: [{ functionDeclarations: STANDARD_FUNCTION_DECLARATIONS }],
        },
      });

      const modelContent = resp.candidates?.[0]?.content;
      if (modelContent) {
        contents.push(modelContent);
      }

      const calls = resp.functionCalls || [];
      if (calls.length === 0) {
        const textFromParts =
          modelContent?.parts
            ?.map((p) => (typeof p.text === 'string' ? p.text : ''))
            .join('')
            .trim() || '';
        const cleanReply = sanitizeForSpeech(
          textFromParts || resp.text || 'Listo, ya quedó actualizado.'
        );
        if (!modelContent) {
          contents.push({ role: 'model', parts: [{ text: cleanReply }] });
        }
        return {
          replyText: cleanReply,
          toolsExecuted: executed,
          historyContents: contents,
          actionCard: latestActionCard,
        };
      }

      const functionResponseParts = [];
      for (const call of calls) {
        const name = call.name || '';
        const toolResult = await executeToolCall(
          name,
          (call.args || {}) as Record<string, unknown>,
          toolCallbacks
        );
        const { actionCard, ...modelPayload } = toolResult as {
          actionCard?: VoiceActionCard;
          [key: string]: unknown;
        };
        if (actionCard) latestActionCard = actionCard;
        if (name) executed.push(name);
        functionResponseParts.push({
          functionResponse: {
            name,
            response: modelPayload,
          },
        });
      }
      contents.push({ role: 'user', parts: functionResponseParts });
    }
  }

  throw new Error('No hay conexión configurada para Gemini Flash.');
}

export async function runLocalCompanionTurn(params: {
  userText: string;
  state: AppState;
  activeBlock: ScheduleBlock | null;
  nextBlock: ScheduleBlock | null;
  toolCallbacks: ToolExecutionCallbacks;
  now?: Date;
}): Promise<ChatTurnResult> {
  const {
    userText,
    state,
    activeBlock,
    nextBlock,
    toolCallbacks,
    now = new Date(),
  } = params;

  const text = userText.trim();
  const lower = text.toLowerCase();
  const executed: string[] = [];

  // 1. Interrupción / Imprevisto
  if (
    /\b(imprevisto|interrupci[oó]n|emergencia|llamaron|lleg[oó] alguien|pausa por|me interrumpieron|se cruz[oó])\b/i.test(
      lower
    )
  ) {
    const res = await executeToolCall(
      'iniciar_interrupcion',
      { motivo: text },
      toolCallbacks
    );
    executed.push('iniciar_interrupcion');
    return {
      replyText: sanitizeForSpeech(
        String(
          res.summary ||
            'Tranquilo, ya pausé tu tarea actual sin contar atrasos. Avísame cuando quieras retomar.'
        )
      ),
      toolsExecuted: executed,
    };
  }

  // 2. Parálisis / Cuesta arrancar / Dividir en paso más pequeño
  if (
    /\b(me cuesta|no puedo empezar|trabado|bloqueado|par[aá]lisis|no s[eé] por d[oó]nde|div[ií]dela|m[aá]s peque[nñ]o|paso chico|muy grande)\b/i.test(
      lower
    )
  ) {
    const res = await executeToolCall('dividir_tarea', {}, toolCallbacks);
    executed.push('dividir_tarea');
    const step = String(res.microStep || 'abre lo mínimo necesario');
    return {
      replyText: sanitizeForSpeech(
        `Partamos sin presión. Solo haz esto ahora: ${step}. Yo te acompaño aquí.`
      ),
      toolsExecuted: executed,
    };
  }

  // 3. Reordenar el día / Cambio de energía / Atraso sin culpa
  if (
    /\b(reordena|reorganiza|me atras[eé]|perd[ií] el hilo|no alcanc[eé]|bater[ií]a baja|sin energ[ií]a|cansado|cansada|foco alto|mucha energ[ií]a|cambia el orden)\b/i.test(
      lower
    )
  ) {
    let nivel: string | undefined;
    if (/\b(bater[ií]a baja|sin energ[ií]a|cansad[oa]|agotad[oa])\b/i.test(lower)) {
      nivel = 'BATERIA_BAJA';
    } else if (/\b(foco alto|con energ[ií]a|con todo)\b/i.test(lower)) {
      nivel = 'FOCO_ALTO';
    }
    const res = await executeToolCall(
      'reordenar_dia',
      nivel ? { nivel_energia: nivel, motivo: text } : { motivo: text },
      toolCallbacks
    );
    executed.push('reordenar_dia');
    return {
      replyText: sanitizeForSpeech(
        `No pasa nada, ya ajusté tu carril en silencio. ${String(res.summary || '')}`
      ),
      toolsExecuted: executed,
    };
  }

  // 3.5. Música y sonidos de enfoque
  const isMusicStop =
    /\b(para|det[eé]n|apaga|silencia|pausa|quita)\b.*\b(m[uú]sica|sonido|ruido|audio|canci[oó]n|reproducci[oó]n)\b|\b(apagar|detener|pausar)\s+(?:la\s+)?m[uú]sica\b/i.test(
      lower
    );
  const isMusicPlay =
    /\b(m[uú]sica|canci[oó]n|canciones|playlist|spotify|youtube\s*music|youtube|ruido\s*caf[eé]|ruido\s*rosa|ruido\s*blanco|lo[\s-]?fi|lofi|sonido\s+de\s+lluvia|pon(?:er|me)?\s+(?:lluvia|m[uú]sica|ruido|audio)|mi\s+tel[eé]fono|archivos?\s+de\s+audio|m[uú]sica\s+(?:local|del\s+tel[eé]fono|de\s+mi\s+celular))\b/i.test(
      lower
    );

  if (isMusicStop || isMusicPlay) {
    let accion: 'REPRODUCIR' | 'PAUSAR' | 'DETENER' = 'REPRODUCIR';
    if (isMusicStop) {
      accion = /\bpaus/i.test(lower) ? 'PAUSAR' : 'DETENER';
    }

    let estilo:
      | 'ruido_cafe'
      | 'lluvia'
      | 'ruido_rosa'
      | 'lofi'
      | 'archivo_local'
      | 'app_externa'
      | undefined;
    let plataforma: 'spotify' | 'youtube_music' | 'youtube' | undefined;

    if (/\byoutube\s*music\b/i.test(lower)) {
      plataforma = 'youtube_music';
      estilo = 'app_externa';
    } else if (/\bspotify\b/i.test(lower)) {
      plataforma = 'spotify';
      estilo = 'app_externa';
    } else if (/\byoutube\b/i.test(lower)) {
      plataforma = 'youtube';
      estilo = 'app_externa';
    } else if (/\b(tel[eé]fono|celular|local|archivo|mp3|mis\s+canciones)\b/i.test(lower)) {
      estilo = 'archivo_local';
    } else if (/\b(ruido\s*caf[eé]|ruido\s*marr[oó]n|ruido\s*blanco)\b/i.test(lower)) {
      estilo = 'ruido_cafe';
    } else if (/\bruido\s*rosa\b/i.test(lower)) {
      estilo = 'ruido_rosa';
    } else if (/\blluvia\b/i.test(lower)) {
      estilo = 'lluvia';
    } else if (/\b(lo[\s-]?fi|lofi)\b/i.test(lower)) {
      estilo = 'lofi';
    }

    const minMatch = lower.match(/(\d+)\s*(?:min(?:uto)?s?|m)\b/i);
    const hrMatch = lower.match(/(\d+)\s*hora/i);
    const duracion_min = minMatch
      ? Number(minMatch[1])
      : hrMatch
        ? Number(hrMatch[1]) * 60
        : undefined;

    const queryMatch = text.match(
      /(?:de|pon(?:er|me)?|reproduce|busca|escuchar)\s+(?:m[uú]sica\s+de\s+)?(.+)/i
    );
    const cleanedQuery = queryMatch?.[1]
      ?.replace(/\b(en\s+spotify|en\s+youtube(?:\s+music)?|por\s+\d+\s*(?:min(?:uto)?s?|horas?))\b/gi, '')
      .trim();

    const res = await executeToolCall(
      'reproducir_musica',
      {
        accion,
        estilo,
        plataforma,
        consulta: estilo === 'app_externa' ? cleanedQuery : undefined,
        duracion_min,
      },
      toolCallbacks
    );
    executed.push('reproducir_musica');
    return {
      replyText: sanitizeForSpeech(
        String(res.summary || 'Listo con la música de enfoque.')
      ),
      toolsExecuted: executed,
      actionCard: res.actionCard as VoiceActionCard | undefined,
    };
  }

  // 3.6. Pronóstico del tiempo / clima
  const isTimeIdiomatic =
    /\b(cu[aá]nto tiempo|poco tiempo|sin tiempo|no tengo tiempo|a tiempo|m[aá]s tiempo|menos tiempo)\b/i.test(
      lower
    );
  const isWeatherQuery =
    !isTimeIdiomatic &&
    /\b(clima|pron[oó]stico|temperatura|llover[aá]?|llueve|paraguas|grados|hace fr[ií]o|hace calor|va a hacer fr[ií]o|va a hacer calor|el tiempo|qu[eé] tiempo\s+(?:har[aá]|va a hacer|hace)|tiempo\s+(?:hoy|ma[nñ]ana|en\b)|lluvia)\b/i.test(
      lower
    );

  if (isWeatherQuery) {
    const dia = /\bma[nñ]ana\b/i.test(lower) ? 'MANANA' : 'HOY';
    const cityMatch = text.match(
      /\ben\s+([A-ZÁÉÍÓÚÑa-záéíóúñ]+(?:\s+[A-ZÁÉÍÓÚÑa-záéíóúñ]+){0,2}?)(?=\s+(?:hoy|ma[nñ]ana)\b|[?.!]|$)/i
    );
    const candidateCity = cityMatch?.[1]?.trim();
    const ignoredCities = new Set(['casa', 'mi casa', 'el trabajo', 'la oficina', 'mi zona']);
    const ciudad =
      candidateCity && !ignoredCities.has(candidateCity.toLowerCase())
        ? candidateCity
        : undefined;

    const res = await executeToolCall(
      'consultar_clima',
      { dia, ciudad },
      toolCallbacks
    );
    executed.push('consultar_clima');
    return {
      replyText: sanitizeForSpeech(
        String(res.summary || 'No pude consultar el pronóstico en este momento.')
      ),
      toolsExecuted: executed,
    };
  }

  // 4. Consultar agenda / calendario / qué hora es / qué sigue
  if (
    /\b(calendario|agenda|citas|reuni[oó]n|qu[eé] sigue|qu[eé] toca|cu[aá]nto falta|qu[eé] hora)\b/i.test(
      lower
    )
  ) {
    if (/\b(calendario|agenda|citas|reuni[oó]n)\b/i.test(lower)) {
      const calRes = await executeToolCall(
        'consultar_calendario',
        { forzar_sync: true },
        toolCallbacks
      );
      executed.push('consultar_calendario');
      return {
        replyText: sanitizeForSpeech(
          `Son ${formatNaturalTime(now)}. ${String(calRes.summary || '')}`
        ),
        toolsExecuted: executed,
      };
    }

    const minsLeft = Math.max(0, Math.ceil(state.transition.remainingSec / 60));
    if (activeBlock) {
      const nextPart = nextBlock
        ? ` Después viene ${nextBlock.title} a las ${formatTimeShort(nextBlock.startIso)}.`
        : ' No tienes más bloques cargados después.';
      return {
        replyText: sanitizeForSpeech(
          `Son ${formatNaturalTime(now)}. Estás con ${activeBlock.title} y te quedan unos ${minsLeft} minutos.${nextPart}`
        ),
        toolsExecuted: executed,
      };
    }
  }

  // 5. Agregar / Brain dump por defecto si expresa un pendiente o idea
  if (
    /\b(anota|agrega|recuerda|tengo que|debo|hay que|necesito|pendiente|ma[nñ]ana|comprar|llamar|pagar|enviar|mandar|hacer|revisar|escribir)\b/i.test(
      lower
    ) ||
    text.split(',').length >= 2 ||
    text.includes(' y ')
  ) {
    const res = await executeToolCall(
      'agregar_tarea',
      { texto: text },
      toolCallbacks
    );
    executed.push('agregar_tarea');
    return {
      replyText: sanitizeForSpeech(
        String(
          res.summary ||
            'Anotado en tu bandeja sin interrumpir lo que estás haciendo.'
        )
      ),
      toolsExecuted: executed,
    };
  }

  // Respuesta empática breve por defecto
  if (activeBlock) {
    return {
      replyText: sanitizeForSpeech(
        `Aquí estoy contigo. Si quieres seguimos con ${activeBlock.title}, o dime qué se cruzó y lo reordenamos.`
      ),
      toolsExecuted: executed,
    };
  }

  return {
    replyText: sanitizeForSpeech(
      'Aquí estoy contigo. Cuéntame qué necesitas sacar de la cabeza o si quieres que ordenemos tu siguiente paso.'
    ),
    toolsExecuted: executed,
  };
}
