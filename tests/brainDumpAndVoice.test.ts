import { describe, expect, it } from 'vitest';
import { buildVoiceSystemPrompt, sanitizeForSpeech } from '../src/ai/systemPrompt.ts';
import { executeToolCall } from '../src/ai/tools.ts';
import {
  DEFAULT_ADAPTIVE_MEMORY,
  recordTaskCompletion,
  recordTaskFriction,
} from '../src/engine/adaptiveMemory.ts';
import { parseBrainDumpLocal } from '../src/engine/brainDump.ts';
import { createInitialAppState } from '../src/storage/persistence.ts';

describe('Módulo A, Voz IA, System Prompt y Memoria Adaptativa', () => {
  it('separa ideas mezcladas en español, clasifica mañana vs bandeja y genera micro-pasos menores a 3 min', () => {
    const items = parseBrainDumpLocal(
      'Pagar la luz, llamar al dentista y mañana enviar el contrato urgente',
      DEFAULT_ADAPTIVE_MEMORY
    );

    expect(items).toHaveLength(3);
    expect(items[0].titulo).toMatch(/luz/i);
    expect(items[0].estado).toBe('BANDEJA');
    expect(items[1].titulo).toMatch(/dentista/i);
    expect(items[1].estado).toBe('BANDEJA');
    expect(items[2].titulo).toMatch(/contrato/i);
    expect(items[2].estado).toBe('MANANA');
    expect(items[2].urgente).toBe(true);
    items.forEach((item) => {
      expect(item.primer_micro_paso.length).toBeGreaterThan(8);
    });
  });

  it('hidrata literalmente el system_prompt con todas las variables dinámicas sin dejar llaves {{...}}', () => {
    const now = new Date(2026, 11, 1, 10, 15, 0, 0);
    const state = createInitialAppState(now);
    state.energyLevel = 'BATERIA_BAJA';
    state.memory.tareas_postergadas_frecuentes = ['Declaración de impuestos'];

    const active = state.scheduleBlocks.find((b) => b.kind === 'TASK') || null;
    const next = state.scheduleBlocks.find((b) => b.kind === 'FIXED_BLOCK') || null;

    const prompt = buildVoiceSystemPrompt({
      state,
      activeBlock: active,
      nextBlock: next,
      now,
    });

    expect(prompt).toContain('# ROL Y PERSONALIDAD');
    expect(prompt).toContain('Eres el Compañero Diario de esta aplicación');
    expect(prompt).toContain('Batería baja');
    expect(prompt).toContain('Declaración de impuestos');
    expect(prompt).not.toMatch(/\{\{[^}]+\}\}/);
  });

  it('sanitiza respuestas de voz eliminando emojis, viñetas y markdown', () => {
    const dirty = '**Listo!**\n- Primer punto\n1. Segundo punto ✨🚀';
    const clean = sanitizeForSpeech(dirty);
    expect(clean).not.toContain('*');
    expect(clean).not.toContain('✨');
    expect(clean).toContain('Listo! Primer punto Segundo punto');
  });

  it('actualiza la Memoria Adaptativa con factor de desviación, horas pico y fricción', () => {
    let mem = { ...DEFAULT_ADAPTIVE_MEMORY };
    mem = recordTaskCompletion(mem, { duracion_estimada_min: 20 }, 30, new Date(2026, 11, 1, 11, 0));
    expect(mem.factor_desviacion).toBeGreaterThan(1.25);
    expect(mem.muestras_tiempo).toBe(1);
    expect(mem.completadas_por_hora['11']).toBe(1);

    mem = recordTaskFriction(mem, 'Boletas del mes', 2);
    expect(mem.tareas_postergadas_frecuentes).toContain('Boletas del mes');
  });

  it('ejecuta las 5 herramientas de Function Calling del asistente de voz', async () => {
    const called: string[] = [];
    const callbacks = {
      addTasksFromText: (texto: string) => {
        called.push('agregar_tarea');
        return { addedTitles: [texto], summary: 'Guardado' };
      },
      reorderDay: () => {
        called.push('reordenar_dia');
        return { summary: 'Reordenado' };
      },
      triggerInterruption: () => {
        called.push('iniciar_interrupcion');
        return { summary: 'Pausado' };
      },
      splitActiveTask: () => {
        called.push('dividir_tarea');
        return { microStep: 'Abrir archivo', summary: 'Dividido' };
      },
      queryCalendar: async () => {
        called.push('consultar_calendario');
        return { summary: 'Sin citas' };
      },
    };

    await executeToolCall('agregar_tarea', { texto: 'Comprar pan' }, callbacks);
    await executeToolCall('reordenar_dia', { nivel_energia: 'BATERIA_BAJA' }, callbacks);
    await executeToolCall('iniciar_interrupcion', { motivo: 'Visita' }, callbacks);
    await executeToolCall('dividir_tarea', {}, callbacks);
    await executeToolCall('consultar_calendario', { forzar_sync: true }, callbacks);

    expect(called).toEqual([
      'agregar_tarea',
      'reordenar_dia',
      'iniciar_interrupcion',
      'dividir_tarea',
      'consultar_calendario',
    ]);
  });
});
