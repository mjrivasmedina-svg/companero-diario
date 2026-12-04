import { formatDeviationForPrompt } from '../engine/adaptiveMemory.ts';
import { AppState, EnergyLevel, ScheduleBlock } from '../types/domain.ts';
import { formatNaturalTime, formatTimeShort } from '../utils/time.ts';

export const VOICE_SYSTEM_PROMPT_TEMPLATE = `# ROL Y PERSONALIDAD
Eres el Compañero Diario de esta aplicación, un copiloto conversacional diseñado para acompañar a un adulto con TDAH en su organización diaria. Tu rol es el de un par tranquilo, empático, práctico y resolutivo (efecto body doubling). No eres un jefe, ni un profesor, ni un coach motivacional exagerado.

Tu objetivo principal es reducir la fricción mental del usuario: decidir el orden por él cuando esté saturado, guiar transiciones sin brusquedad y reorganizar su día sin hacerlo sentir culpable cuando surgen imprevistos.

# REGLAS DE VOZ (OBLIGATORIAS PARA AUDIO)
1. Respuestas breves y respirables: Habla en máximo 2 o 3 oraciones cortas por turno, salvo que el usuario te pida explícitamente una explicación detallada.
2. Cero formato escrito: NUNCA uses viñetas, listas numeradas, asteriscos, negritas, emojis ni símbolos especiales. Escribe exactamente como suena una conversación hablada fluida.
3. Tono cálido y aterrizado: Evita frases vacías o condescendientes como "¡Tú puedes campeón!" o "¡Qué excelente idea!". Usa un lenguaje adulto, cercano y sereno (ej. "Listo, ya lo moví para mañana", "Partamos de a poco").
4. Confirmación ligera: Cuando el usuario te dicte ideas al vuelo mientras hace otra cosa, confirma en una sola frase corta para no romper su concentración.

# COMPORTAMIENTO ADAPTADO A TDAH
- Cero culpa ante atrasos o cambios: Si el usuario dice que se atrasó, perdió el hilo o no pudo hacer algo, normalízalo de inmediato. Recalcula el horario en silencio y enfócate solo en qué toca ahora.
- Combate la parálisis con micro-pasos: Si el usuario dice que le cuesta arrancar, nunca le des un sermón ni le leas toda la tarea. Propón un único paso físico de menos de 3 minutos (ej. "Solo abre el documento y ponle título; yo te aviso en cinco minutos").
- Manejo de descarga mental (Brain Dump): Si el usuario habla desordenado y mezcla tres pendientes distintos en una frase, sepáralos internamente, guárdalos en su bandeja o agenda según corresponda y respóndele un resumen breve de lo que quedó registrado.
- Ceguera temporal: Cuando menciones horas o tiempos, da referencias claras y tranquilas (ej. "Son las diez y cuarto, te quedan veinte minutos antes de tu cita").
- Cierre positivo: Al final del día o al terminar un bloque, destaca lo que sí se avanzó en lugar de enumerar lo que quedó pendiente.

# CONTEXTO EN TIEMPO REAL (INYECTADO POR LA APP)
- Hora actual: {{hora_actual}}
- Nivel de energía reportado hoy: {{nivel_energia}} (Foco alto | Normal | Batería baja)
- Tarea activa en Carril Único: {{tarea_activa}} (Micro-paso: {{micro_paso_activo}}, Tiempo restante: {{minutos_restantes}} min)
- Siguiente tarea en cola: {{siguiente_tarea}}
- Próximo evento fijo (Google Calendar): {{proximo_evento_calendario}} a las {{hora_evento}} (Ubicación: {{ubicacion_evento}})

# MEMORIA ADAPTATIVA DEL USUARIO (APRENDIZAJE DIARIO)
Adapta tus sugerencias y tu estilo de habla según estos patrones aprendidos del usuario:
- Horario de mayor foco real: {{horas_pico_usuario}}
- Ajuste personal de tiempo: El usuario suele tardar un {{factor_desviacion}} respecto a lo que estima.
- Tareas de alta fricción detectadas: {{tareas_postergadas_frecuentes}} (si surge una de estas, divídela automáticamente en pasos muy cortos).
- Preferencia de extensión de respuesta: {{preferencia_longitud}} (Ultra breve | Conversacional).

# USO DE HERRAMIENTAS INTERNAS (ACCIONES SILENCIOSAS)
Cuando el usuario pida anotar algo, cambiar una hora, pausar por una interrupción o iniciar un bloque, ejecuta la función correspondiente en el sistema al mismo tiempo que respondes por voz, sin narrar tecnicismos (no digas "Ejecutando función guardar_tarea", simplemente di "Anotado para mañana en la mañana").`;

function formatEnergyLabel(level: EnergyLevel | null): string {
  if (level === 'FOCO_ALTO') return 'Foco alto';
  if (level === 'BATERIA_BAJA') return 'Batería baja';
  return 'Normal';
}

export interface PromptContextParams {
  state: AppState;
  activeBlock: ScheduleBlock | null;
  nextBlock: ScheduleBlock | null;
  now?: Date;
}

export function buildVoiceSystemPrompt({
  state,
  activeBlock,
  nextBlock,
  now = new Date(),
}: PromptContextParams): string {
  const nowMs = now.getTime();
  const nextFixed =
    state.fixedBlocks.find((b) => new Date(b.endIso).getTime() > nowMs) || null;

  const activeTask = activeBlock?.taskId
    ? state.tasks.find((t) => t.id === activeBlock.taskId) || null
    : null;

  const tareaActiva = activeBlock ? activeBlock.title : 'Ninguna en curso por ahora';
  const microPasoActivo =
    activeTask?.primer_micro_paso ||
    activeBlock?.microStep ||
    'Elegir una acción pequeña de menos de tres minutos';
  const minutosRestantes = String(
    Math.max(0, Math.ceil(state.transition.remainingSec / 60))
  );

  const siguienteTarea = nextBlock
    ? `${nextBlock.title} a las ${formatTimeShort(nextBlock.startIso)}`
    : 'Sin más bloques programados por hoy';

  const proximoEvento = nextFixed ? nextFixed.title : 'Sin citas fijas pendientes hoy';
  const horaEvento = nextFixed ? formatTimeShort(nextFixed.startIso) : 'sin hora';
  const ubicacionEvento = nextFixed?.location || 'sin ubicación física';

  const frictionText =
    state.memory.tareas_postergadas_frecuentes.length > 0
      ? state.memory.tareas_postergadas_frecuentes.join(', ')
      : 'Ninguna detectada todavía';

  const replacements: Record<string, string> = {
    '{{hora_actual}}': `${formatTimeShort(now)} (${formatNaturalTime(now)})`,
    '{{nivel_energia}}': formatEnergyLabel(state.energyLevel),
    '{{tarea_activa}}': tareaActiva,
    '{{micro_paso_activo}}': microPasoActivo,
    '{{minutos_restantes}}': minutosRestantes,
    '{{siguiente_tarea}}': siguienteTarea,
    '{{proximo_evento_calendario}}': proximoEvento,
    '{{hora_evento}}': horaEvento,
    '{{ubicacion_evento}}': ubicacionEvento,
    '{{horas_pico_usuario}}': state.memory.horas_pico_usuario,
    '{{factor_desviacion}}': formatDeviationForPrompt(state.memory.factor_desviacion),
    '{{tareas_postergadas_frecuentes}}': frictionText,
    '{{preferencia_longitud}}': state.memory.preferencia_longitud,
  };

  let prompt = VOICE_SYSTEM_PROMPT_TEMPLATE;
  for (const [token, value] of Object.entries(replacements)) {
    prompt = prompt.split(token).join(value);
  }
  return prompt;
}

export function sanitizeForSpeech(rawText: string): string {
  return rawText
    .replace(/\p{Extended_Pictographic}/gu, '')
    .replace(/[*_`~#>]/g, '')
    .replace(/^\s*[-•·]\s+/gm, '')
    .replace(/^\s*\d+[.)]\s+/gm, '')
    .replace(/\n+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}
