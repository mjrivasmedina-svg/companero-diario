import { describe, expect, it } from 'vitest';
import {
  LIVE_FUNCTION_DECLARATIONS,
  STANDARD_FUNCTION_DECLARATIONS,
  ToolExecutionCallbacks,
  executeToolCall,
} from '../src/ai/tools.ts';
import {
  buildWeatherSummary,
  describeWmoCode,
  parseOpenMeteoResponse,
} from '../src/engine/weatherFormat.ts';
import { buildExternalMusicAction } from '../src/services/focusAudioEngine.ts';
import { runLocalCompanionTurn } from '../src/services/voiceEngine.ts';
import { createInitialAppState } from '../src/storage/persistence.ts';

function makeCallbacks(log: Array<{ name: string; payload: unknown }>): ToolExecutionCallbacks {
  return {
    addTasksFromText: (texto) => {
      log.push({ name: 'agregar_tarea', payload: texto });
      return { addedTitles: [texto], summary: `Agregado ${texto}` };
    },
    reorderDay: () => {
      log.push({ name: 'reordenar_dia', payload: null });
      return { summary: 'Reordenado' };
    },
    triggerInterruption: () => {
      log.push({ name: 'iniciar_interrupcion', payload: null });
      return { summary: 'Interrupción activa' };
    },
    splitActiveTask: () => {
      log.push({ name: 'dividir_tarea', payload: null });
      return { microStep: 'Abrir archivo', summary: 'Paso listo' };
    },
    queryCalendar: async () => {
      log.push({ name: 'consultar_calendario', payload: null });
      return { summary: 'Sin citas' };
    },
    queryWeather: async (opts) => {
      log.push({ name: 'consultar_clima', payload: opts });
      return {
        summary:
          opts?.dia === 'MANANA'
            ? 'Mañana despejado en Santiago.'
            : 'Hoy 22 grados en Santiago.',
      };
    },
    controlMusic: (opts) => {
      log.push({ name: 'reproducir_musica', payload: opts });
      if (opts.estilo === 'archivo_local' || opts.estilo === 'app_externa') {
        return {
          summary: 'Listo el acceso musical.',
          actionCard: buildExternalMusicAction(opts.plataforma, opts.consulta),
        };
      }
      return { summary: 'Audio de enfoque iniciado.' };
    },
  };
}

describe('weatherFormat', () => {
  it('traduce códigos WMO a español claro', () => {
    expect(describeWmoCode(0)).toBe('cielo despejado');
    expect(describeWmoCode(63)).toBe('lluvia moderada');
    expect(describeWmoCode(95)).toBe('tormenta eléctrica');
    expect(describeWmoCode(999)).toBe('clima variable');
  });

  it('genera resúmenes hablados para hoy y mañana sin markdown', () => {
    const sample = parseOpenMeteoResponse('Santiago, Chile', -33.45, -70.66, {
      timezone: 'America/Santiago',
      current: {
        temperature_2m: 19.6,
        weather_code: 2,
        wind_speed_10m: 11,
      },
      daily: {
        time: ['2026-12-04', '2026-12-05'],
        weather_code: [2, 63],
        temperature_2m_max: [25.2, 16.4],
        temperature_2m_min: [11.1, 8.7],
        precipitation_probability_max: [10, 80],
      },
    });

    expect(sample.spokenSummaryToday).toContain('Santiago, Chile');
    expect(sample.spokenSummaryToday).toContain('20 grados');
    expect(sample.spokenSummaryToday).not.toMatch(/[*#_`]/);

    const tomorrowMsg = buildWeatherSummary(sample, 'MANANA');
    expect(tomorrowMsg).toContain('mañana');
    expect(tomorrowMsg).toContain('lluvia moderada');
    expect(tomorrowMsg).toContain('paraguas');
    expect(tomorrowMsg).not.toMatch(/[*#_`]/);
  });
});

describe('focusAudioEngine & tools', () => {
  it('construye enlaces seguros para Spotify y YouTube Music', () => {
    const sp = buildExternalMusicAction('spotify', 'lofi chill');
    expect(sp.primaryLabel).toBe('Abrir en Spotify');
    expect(sp.primaryUrl).toContain('https://open.spotify.com/search/lofi%20chill');
    expect(sp.secondaryUrl).toContain('https://music.youtube.com/search?q=lofi%20chill');
    expect(sp.allowLocalMusicPicker).toBe(true);

    const ytm = buildExternalMusicAction('youtube_music', 'jazz');
    expect(ytm.primaryLabel).toBe('Abrir en YouTube Music');
    expect(ytm.primaryUrl).toContain('https://music.youtube.com/search?q=jazz');
  });

  it('expone las 7 herramientas sin campo behavior en STANDARD_FUNCTION_DECLARATIONS', () => {
    expect(LIVE_FUNCTION_DECLARATIONS).toHaveLength(7);
    expect(STANDARD_FUNCTION_DECLARATIONS).toHaveLength(7);
    for (const decl of STANDARD_FUNCTION_DECLARATIONS) {
      expect('behavior' in decl).toBe(false);
    }
  });

  it('ejecuta consultar_clima y reproducir_musica vía executeToolCall', async () => {
    const log: Array<{ name: string; payload: unknown }> = [];
    const callbacks = makeCallbacks(log);

    const w = await executeToolCall(
      'consultar_clima',
      { ciudad: 'Valparaíso', dia: 'mañana' },
      callbacks
    );
    expect(w.ok).toBe(true);
    expect(log[0]).toEqual({
      name: 'consultar_clima',
      payload: { ciudad: 'Valparaíso', dia: 'MANANA' },
    });

    const m = await executeToolCall(
      'reproducir_musica',
      { accion: 'REPRODUCIR', estilo: 'ruido_cafe', duracion_min: 25 },
      callbacks
    );
    expect(m.ok).toBe(true);
    expect(log[1]).toEqual({
      name: 'reproducir_musica',
      payload: {
        accion: 'REPRODUCIR',
        estilo: 'ruido_cafe',
        plataforma: undefined,
        consulta: undefined,
        duracion_min: 25,
      },
    });
  });
});

describe('runLocalCompanionTurn - clima y música', () => {
  it('enruta consultas del clima de mañana sin confundirlas con tareas nuevas', async () => {
    const log: Array<{ name: string; payload: unknown }> = [];
    const res = await runLocalCompanionTurn({
      userText: '¿Cómo va a estar el clima mañana en Concepción?',
      state: createInitialAppState(new Date()),
      activeBlock: null,
      nextBlock: null,
      toolCallbacks: makeCallbacks(log),
    });

    expect(res.toolsExecuted).toEqual(['consultar_clima']);
    expect(log[0]).toEqual({
      name: 'consultar_clima',
      payload: { dia: 'MANANA', ciudad: 'Concepción' },
    });
  });

  it('no dispara consultar_clima cuando dice "no tengo tiempo"', async () => {
    const log: Array<{ name: string; payload: unknown }> = [];
    const res = await runLocalCompanionTurn({
      userText: 'No tengo tiempo y tengo que pagar cuentas',
      state: createInitialAppState(new Date()),
      activeBlock: null,
      nextBlock: null,
      toolCallbacks: makeCallbacks(log),
    });

    expect(res.toolsExecuted).not.toContain('consultar_clima');
    expect(res.toolsExecuted).toEqual(['agregar_tarea']);
  });

  it('enruta peticiones de sonido integrado, archivos del teléfono y detener música', async () => {
    const log: Array<{ name: string; payload: unknown }> = [];
    const callbacks = makeCallbacks(log);
    const state = createInitialAppState(new Date());

    const r1 = await runLocalCompanionTurn({
      userText: 'Pon sonido de lluvia por 30 minutos',
      state,
      activeBlock: null,
      nextBlock: null,
      toolCallbacks: callbacks,
    });
    expect(r1.toolsExecuted).toEqual(['reproducir_musica']);
    expect(log[0]?.payload).toMatchObject({
      accion: 'REPRODUCIR',
      estilo: 'lluvia',
      duracion_min: 30,
    });

    const r2 = await runLocalCompanionTurn({
      userText: 'Pon música de mi teléfono',
      state,
      activeBlock: null,
      nextBlock: null,
      toolCallbacks: callbacks,
    });
    expect(r2.toolsExecuted).toEqual(['reproducir_musica']);
    expect(r2.actionCard?.allowLocalMusicPicker).toBe(true);

    const r3 = await runLocalCompanionTurn({
      userText: 'Detén la música por favor',
      state,
      activeBlock: null,
      nextBlock: null,
      toolCallbacks: callbacks,
    });
    expect(r3.toolsExecuted).toEqual(['reproducir_musica']);
    expect(log[2]?.payload).toMatchObject({ accion: 'DETENER' });
  });
});
