import { Behavior, FunctionDeclaration, Type } from '@google/genai';
import {
  EnergyLevel,
  MentalLoad,
  TaskCategory,
  VoiceActionCard,
} from '../types/domain.ts';

export const LIVE_FUNCTION_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: 'agregar_tarea',
    description:
      'Registra una o más ideas o pendientes dictados por el usuario en la bandeja o para mañana, dividiéndolos si vienen mezclados.',
    behavior: Behavior.NON_BLOCKING,
    parameters: {
      type: Type.OBJECT,
      properties: {
        texto: {
          type: Type.STRING,
          description: 'Descripción natural de la tarea o idea (puede contener varias separadas).',
        },
        para_manana: {
          type: Type.BOOLEAN,
          description: 'Verdadero si el usuario dijo explícitamente que es para mañana.',
        },
        categoria: {
          type: Type.STRING,
          description: 'ANCLA o SECUNDARIA (por defecto SECUNDARIA).',
        },
        carga_mental: {
          type: Type.STRING,
          description: 'ALTA, MEDIA o BAJA.',
        },
        duracion_min: {
          type: Type.INTEGER,
          description: 'Duración estimada en minutos si el usuario la menciona.',
        },
      },
      required: ['texto'],
    },
  },
  {
    name: 'reordenar_dia',
    description:
      'Recalcula y reordena los bloques del día según el nivel de energía actual o una petición de cambiar el orden.',
    behavior: Behavior.NON_BLOCKING,
    parameters: {
      type: Type.OBJECT,
      properties: {
        nivel_energia: {
          type: Type.STRING,
          description: 'Opcional: FOCO_ALTO, NORMAL o BATERIA_BAJA.',
        },
        motivo: {
          type: Type.STRING,
          description: 'Motivo breve del reordenamiento.',
        },
      },
    },
  },
  {
    name: 'iniciar_interrupcion',
    description:
      'Congela la tarea activa actual sin culpa e inicia el modo Interrupción / Imprevisto en segundo plano.',
    behavior: Behavior.NON_BLOCKING,
    parameters: {
      type: Type.OBJECT,
      properties: {
        motivo: {
          type: Type.STRING,
          description: 'Motivo breve del imprevisto si el usuario lo mencionó.',
        },
      },
    },
  },
  {
    name: 'dividir_tarea',
    description:
      'Divide la tarea activa (o una indicada) en un micro-paso físico aún más pequeño de menos de 2 minutos para destrabar la parálisis.',
    behavior: Behavior.NON_BLOCKING,
    parameters: {
      type: Type.OBJECT,
      properties: {
        nuevo_micro_paso: {
          type: Type.STRING,
          description: 'Opcional: nuevo paso físico diminuto y concreto menor a 2 minutos.',
        },
      },
    },
  },
  {
    name: 'consultar_calendario',
    description:
      'Sincroniza y consulta las citas fijas y notas de Google Calendar para hoy y mañana.',
    behavior: Behavior.NON_BLOCKING,
    parameters: {
      type: Type.OBJECT,
      properties: {
        forzar_sync: {
          type: Type.BOOLEAN,
          description: 'Si debe intentar resincronizar antes de leer los eventos.',
        },
      },
    },
  },
  {
    name: 'consultar_clima',
    description:
      'Consulta el pronóstico real del tiempo para hoy o mañana usando la ubicación del usuario o una ciudad indicada.',
    behavior: Behavior.NON_BLOCKING,
    parameters: {
      type: Type.OBJECT,
      properties: {
        ciudad: {
          type: Type.STRING,
          description:
            'Opcional: ciudad o comuna si el usuario mencionó una distinta a su ubicación actual.',
        },
        dia: {
          type: Type.STRING,
          description: 'HOY o MANANA (por defecto HOY).',
        },
      },
    },
  },
  {
    name: 'reproducir_musica',
    description:
      'Reproduce, pausa o detiene sonido de enfoque integrado (ruido_cafe, lluvia, ruido_rosa, lofi) con temporizador opcional, o entrega accesos directos de 1 toque para Spotify, YouTube Music o archivos locales del teléfono.',
    behavior: Behavior.NON_BLOCKING,
    parameters: {
      type: Type.OBJECT,
      properties: {
        accion: {
          type: Type.STRING,
          description: 'REPRODUCIR, PAUSAR o DETENER (por defecto REPRODUCIR).',
        },
        estilo: {
          type: Type.STRING,
          description:
            'ruido_cafe, lluvia, ruido_rosa, lofi, archivo_local o app_externa.',
        },
        plataforma: {
          type: Type.STRING,
          description:
            'Opcional: spotify, youtube_music o youtube si pidió abrir una aplicación externa.',
        },
        consulta: {
          type: Type.STRING,
          description:
            'Opcional: canción, artista o lista solicitada para buscar en Spotify/YouTube Music.',
        },
        duracion_min: {
          type: Type.INTEGER,
          description:
            'Opcional: minutos tras los cuales detener la reproducción automáticamente.',
        },
      },
    },
  },
];

export const STANDARD_FUNCTION_DECLARATIONS: FunctionDeclaration[] =
  LIVE_FUNCTION_DECLARATIONS.map(({ behavior: _behavior, ...rest }) => rest);

export const INTERACTIONS_FUNCTION_TOOLS = LIVE_FUNCTION_DECLARATIONS.map((decl) => ({
  type: 'function' as const,
  name: decl.name!,
  description: decl.description,
  parameters: {
    type: 'object',
    properties: Object.fromEntries(
      Object.entries(decl.parameters?.properties || {}).map(([key, schema]) => [
        key,
        {
          type: String(schema.type || 'string').toLowerCase(),
          description: schema.description,
        },
      ])
    ),
    required: decl.parameters?.required || [],
  },
}));

export interface ToolExecutionCallbacks {
  addTasksFromText: (
    texto: string,
    opts?: {
      para_manana?: boolean;
      categoria?: TaskCategory;
      carga_mental?: MentalLoad;
      duracion_min?: number;
    }
  ) => { addedTitles: string[]; summary: string };
  reorderDay: (energy?: EnergyLevel) => { summary: string };
  triggerInterruption: (motivo?: string) => { summary: string };
  splitActiveTask: (nuevoMicroPaso?: string) => { microStep: string; summary: string };
  queryCalendar: (forzarSync?: boolean) => Promise<{ summary: string }>;
  queryWeather?: (opts?: {
    ciudad?: string;
    dia?: 'HOY' | 'MANANA';
  }) => Promise<{ summary: string }>;
  controlMusic?: (opts: {
    accion: 'REPRODUCIR' | 'PAUSAR' | 'DETENER';
    estilo?:
      | 'ruido_cafe'
      | 'lluvia'
      | 'ruido_rosa'
      | 'lofi'
      | 'archivo_local'
      | 'app_externa';
    plataforma?: 'spotify' | 'youtube_music' | 'youtube';
    consulta?: string;
    duracion_min?: number;
  }) => { summary: string; actionCard?: VoiceActionCard };
}

export async function executeToolCall(
  name: string,
  args: Record<string, unknown> | undefined,
  callbacks: ToolExecutionCallbacks
): Promise<Record<string, unknown>> {
  const safeArgs = args || {};

  switch (name) {
    case 'agregar_tarea': {
      const texto = String(safeArgs.texto || '').trim();
      if (!texto) {
        return { ok: false, detalle: 'No recibí descripción de la tarea.' };
      }
      const rawCat = String(safeArgs.categoria || '').toUpperCase();
      const categoria: TaskCategory | undefined =
        rawCat === 'ANCLA' || rawCat === 'SECUNDARIA' ? rawCat : undefined;
      const rawLoad = String(safeArgs.carga_mental || '').toUpperCase();
      const carga_mental: MentalLoad | undefined =
        rawLoad === 'ALTA' || rawLoad === 'MEDIA' || rawLoad === 'BAJA'
          ? rawLoad
          : undefined;
      const duracion_min =
        typeof safeArgs.duracion_min === 'number' ? safeArgs.duracion_min : undefined;

      const res = callbacks.addTasksFromText(texto, {
        para_manana: Boolean(safeArgs.para_manana),
        categoria,
        carga_mental,
        duracion_min,
      });
      return { ok: true, ...res };
    }

    case 'reordenar_dia': {
      const rawEnergy = String(safeArgs.nivel_energia || '').toUpperCase();
      const energy: EnergyLevel | undefined =
        rawEnergy === 'FOCO_ALTO' ||
        rawEnergy === 'NORMAL' ||
        rawEnergy === 'BATERIA_BAJA'
          ? rawEnergy
          : undefined;
      const res = callbacks.reorderDay(energy);
      return { ok: true, ...res };
    }

    case 'iniciar_interrupcion': {
      const motivo = safeArgs.motivo ? String(safeArgs.motivo) : undefined;
      const res = callbacks.triggerInterruption(motivo);
      return { ok: true, ...res };
    }

    case 'dividir_tarea': {
      const step = safeArgs.nuevo_micro_paso
        ? String(safeArgs.nuevo_micro_paso)
        : undefined;
      const res = callbacks.splitActiveTask(step);
      return { ok: true, ...res };
    }

    case 'consultar_calendario': {
      const res = await callbacks.queryCalendar(Boolean(safeArgs.forzar_sync));
      return { ok: true, ...res };
    }

    case 'consultar_clima': {
      if (!callbacks.queryWeather) {
        return { ok: false, detalle: 'Consulta de clima no disponible.' };
      }
      const rawDia = String(safeArgs.dia || '').toUpperCase();
      const dia: 'HOY' | 'MANANA' =
        rawDia.includes('MANANA') || rawDia.includes('MAÑANA') ? 'MANANA' : 'HOY';
      const ciudad = safeArgs.ciudad ? String(safeArgs.ciudad).trim() : undefined;
      const res = await callbacks.queryWeather({ ciudad: ciudad || undefined, dia });
      return { ok: true, ...res };
    }

    case 'reproducir_musica': {
      if (!callbacks.controlMusic) {
        return { ok: false, detalle: 'Control de música no disponible.' };
      }
      const rawAccion = String(safeArgs.accion || 'REPRODUCIR').toUpperCase();
      const accion: 'REPRODUCIR' | 'PAUSAR' | 'DETENER' =
        rawAccion === 'PAUSAR' || rawAccion === 'DETENER' ? rawAccion : 'REPRODUCIR';

      const rawEstilo = String(safeArgs.estilo || '').toLowerCase();
      const validStyles = new Set([
        'ruido_cafe',
        'lluvia',
        'ruido_rosa',
        'lofi',
        'archivo_local',
        'app_externa',
      ]);
      const estilo = validStyles.has(rawEstilo)
        ? (rawEstilo as
            | 'ruido_cafe'
            | 'lluvia'
            | 'ruido_rosa'
            | 'lofi'
            | 'archivo_local'
            | 'app_externa')
        : undefined;

      const rawPlat = String(safeArgs.plataforma || '').toLowerCase();
      const plataforma =
        rawPlat === 'spotify' || rawPlat === 'youtube_music' || rawPlat === 'youtube'
          ? (rawPlat as 'spotify' | 'youtube_music' | 'youtube')
          : undefined;

      const consulta = safeArgs.consulta ? String(safeArgs.consulta).trim() : undefined;
      const duracion_min =
        typeof safeArgs.duracion_min === 'number' && safeArgs.duracion_min > 0
          ? safeArgs.duracion_min
          : undefined;

      const res = callbacks.controlMusic({
        accion,
        estilo,
        plataforma,
        consulta: consulta || undefined,
        duracion_min,
      });
      return { ok: true, ...res };
    }

    default:
      return { ok: false, detalle: `Herramienta desconocida: ${name}` };
  }
}
