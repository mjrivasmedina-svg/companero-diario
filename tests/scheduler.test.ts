import { describe, expect, it } from 'vitest';
import { DEFAULT_ADAPTIVE_MEMORY } from '../src/engine/adaptiveMemory.ts';
import { BUFFER_MINUTES, buildDailySchedule, getEffectiveDurationMin } from '../src/engine/scheduler.ts';
import { ScheduleBlock, Task } from '../src/types/domain.ts';
import { toLocalIso } from '../src/utils/time.ts';

function makeDate(hour: number, minute: number): Date {
  return new Date(2026, 11, 1, hour, minute, 0, 0);
}

function makeTask(overrides: Partial<Task>): Task {
  return {
    id: overrides.id || 't1',
    titulo: overrides.titulo || 'Tarea prueba',
    categoria: overrides.categoria || 'SECUNDARIA',
    carga_mental: overrides.carga_mental || 'MEDIA',
    duracion_estimada_min: overrides.duracion_estimada_min ?? 20,
    primer_micro_paso: overrides.primer_micro_paso || 'Abrir archivo',
    estado: overrides.estado || 'BANDEJA',
    hora_programada: null,
    prioridad: overrides.prioridad ?? 3,
    urgente: overrides.urgente ?? false,
    creada_en: '2026-12-01T08:00:00',
    ...overrides,
  };
}

describe('Módulo B - Motor de Priorización y Ordenamiento Diario', () => {
  it('aplica factor 1.25 por ceguera temporal e inserta colchón invisible de 10 minutos sin pegar bloques', () => {
    const now = makeDate(8, 30);
    const t1 = makeTask({ id: 'ancla', titulo: 'Informe anual', categoria: 'ANCLA', duracion_estimada_min: 40 });
    const t2 = makeTask({ id: 'sec1', titulo: 'Responder correo', categoria: 'SECUNDARIA', duracion_estimada_min: 20 });

    const res = buildDailySchedule({
      tasks: [t1, t2],
      fixedBlocks: [],
      prepBlocks: [],
      energyLevel: 'NORMAL',
      memory: { ...DEFAULT_ADAPTIVE_MEMORY },
      now,
    });

    expect(getEffectiveDurationMin(t1, DEFAULT_ADAPTIVE_MEMORY)).toBe(50);
    expect(getEffectiveDurationMin(t2, DEFAULT_ADAPTIVE_MEMORY)).toBe(25);

    const taskBlocks = res.blocks.filter((b) => b.kind === 'TASK');
    const bufferBlocks = res.blocks.filter((b) => b.kind === 'BUFFER');

    expect(taskBlocks).toHaveLength(2);
    expect(bufferBlocks).toHaveLength(2);
    expect(bufferBlocks[0].durationMin).toBe(BUFFER_MINUTES);

    const end1 = new Date(taskBlocks[0].endIso).getTime();
    const start2 = new Date(taskBlocks[1].startIso).getTime();
    expect((start2 - end1) / 60_000).toBe(10);
  });

  it('aplica la Regla de Ignición Rápida en Batería Baja: secundaria corta (<15 min) y baja carga antes de la Ancla', () => {
    const now = makeDate(9, 0);
    const anchor = makeTask({
      id: 'ancla',
      titulo: 'Declaración de impuestos',
      categoria: 'ANCLA',
      carga_mental: 'ALTA',
      duracion_estimada_min: 45,
      prioridad: 5,
    });
    const heavySec = makeTask({
      id: 'sec_heavy',
      titulo: 'Revisar presupuesto complejo',
      categoria: 'SECUNDARIA',
      carga_mental: 'ALTA',
      duracion_estimada_min: 30,
      prioridad: 5,
    });
    const quickLow = makeTask({
      id: 'sec_quick',
      titulo: 'Confirmar hora por WhatsApp',
      categoria: 'SECUNDARIA',
      carga_mental: 'BAJA',
      duracion_estimada_min: 10,
      prioridad: 2,
    });

    const res = buildDailySchedule({
      tasks: [anchor, heavySec, quickLow],
      fixedBlocks: [],
      prepBlocks: [],
      energyLevel: 'BATERIA_BAJA',
      memory: { ...DEFAULT_ADAPTIVE_MEMORY },
      now,
    });

    const taskBlocks = res.blocks.filter((b) => b.kind === 'TASK');
    expect(taskBlocks[0].taskId).toBe('sec_quick');
    expect(taskBlocks[1].taskId).toBe('ancla');
    expect(taskBlocks[2].taskId).toBe('sec_heavy');
  });

  it('respeta los bloques fijos de Google Calendar y ubica tareas solo en ventanas disponibles', () => {
    const now = makeDate(8, 30);
    const fixed: ScheduleBlock = {
      id: 'fixed_1',
      kind: 'FIXED_BLOCK',
      title: 'Reunión equipo',
      startIso: toLocalIso(makeDate(9, 0)),
      endIso: toLocalIso(makeDate(10, 30)),
      durationMin: 90,
      category: 'CITA_FIJA',
    };
    const anchor = makeTask({
      id: 'ancla',
      titulo: 'Diseño propuesta',
      categoria: 'ANCLA',
      duracion_estimada_min: 40,
    });

    const res = buildDailySchedule({
      tasks: [anchor],
      fixedBlocks: [fixed],
      prepBlocks: [],
      energyLevel: 'FOCO_ALTO',
      memory: { ...DEFAULT_ADAPTIVE_MEMORY },
      now,
    });

    const anchorBlock = res.blocks.find((b) => b.taskId === 'ancla');
    expect(anchorBlock).toBeDefined();
    // Como entre 08:30 y 09:00 solo hay 30 min y el ancla efectiva toma 50+10 min, va después de las 10:30
    expect(new Date(anchorBlock!.startIso).getTime()).toBeGreaterThanOrEqual(
      makeDate(10, 30).getTime()
    );
  });

  it('aplica la Regla del 80% de saturación y mueve secundarias sobrantes a mañana', () => {
    const now = makeDate(8, 30);
    // Jornada de 08:30 a 13:30 (5h = 300 min -> tope 80% = 240 min)
    const memory = {
      ...DEFAULT_ADAPTIVE_MEMORY,
      hora_inicio_dia: '08:30',
      hora_limite_descanso: '13:30',
    };

    const tasks: Task[] = [
      makeTask({ id: 'a1', titulo: 'Ancla', categoria: 'ANCLA', duracion_estimada_min: 80 }), // 100 + 10 = 110
      makeTask({ id: 's1', titulo: 'Secundaria 1', duracion_estimada_min: 60 }), // 75 + 10 = 85 (total 195 <= 240)
      makeTask({ id: 's2', titulo: 'Secundaria 2', duracion_estimada_min: 60 }), // +85 = 280 > 240 -> a mañana
    ];

    const res = buildDailySchedule({
      tasks,
      fixedBlocks: [],
      prepBlocks: [],
      energyLevel: 'NORMAL',
      memory,
      now,
    });

    expect(res.maxCapacityMin).toBe(240);
    expect(res.saturationReached).toBe(true);
    expect(res.movedToTomorrow.map((t) => t.id)).toContain('s2');
    expect(res.movedToTomorrow[0].estado).toBe('MOVIDA_MANANA');
  });

  it('cuando includeTray es false protege la bandeja oculta sin meter ideas al carril activo', () => {
    const now = makeDate(9, 0);
    const activeTask = makeTask({
      id: 'prog_1',
      titulo: 'Tarea programada',
      estado: 'PROGRAMADA',
      duracion_estimada_min: 20,
    });
    const hiddenTrayTask = makeTask({
      id: 'tray_1',
      titulo: 'Idea capturada en bandeja oculta',
      estado: 'BANDEJA',
      duracion_estimada_min: 20,
    });

    const res = buildDailySchedule({
      tasks: [activeTask, hiddenTrayTask],
      fixedBlocks: [],
      prepBlocks: [],
      energyLevel: 'NORMAL',
      memory: { ...DEFAULT_ADAPTIVE_MEMORY },
      now,
      includeTray: false,
    });

    const taskBlocks = res.blocks.filter((b) => b.kind === 'TASK');
    expect(taskBlocks.map((b) => b.taskId)).toEqual(['prog_1']);
  });
});
