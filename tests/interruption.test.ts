import { describe, expect, it } from 'vitest';
import { DEFAULT_ADAPTIVE_MEMORY } from '../src/engine/adaptiveMemory.ts';
import { endInterruption, startInterruption } from '../src/engine/interruption.ts';
import { ScheduleBlock, Task, TransitionContext } from '../src/types/domain.ts';
import { toLocalIso } from '../src/utils/time.ts';

function makeDate(hour: number, minute: number): Date {
  return new Date(2026, 11, 1, hour, minute, 0, 0);
}

describe('Módulo D - Interrupción y Recálculo en Cascada', () => {
  it('congela la tarea en curso y al cerrar desplaza hacia adelante respetando colchones de 10 min y citas fijas', () => {
    const startTrans: TransitionContext = {
      state: 'IN_PROGRESS',
      activeBlockId: 'blk_ancla',
      activeTaskId: 'ancla',
      tZeroEnteredAtIso: '2026-12-01T10:00:00',
      rescueSent: false,
      preAlertSentForBlockId: null,
      remainingSec: 1800, // 30 min restantes
      totalSec: 3000,
      elapsedSec: 1200,
      extensionCount: 0,
    };

    const { interruption, nextTransition } = startInterruption(
      startTrans,
      toLocalIso(makeDate(10, 20)),
      'Llamada imprevista'
    );
    expect(nextTransition.state).toBe('INTERRUPTED');
    expect(interruption.frozenRemainingSec).toBe(1800);

    const fixedBlock: ScheduleBlock = {
      id: 'fixed_lunch',
      kind: 'FIXED_BLOCK',
      title: 'Cita médica',
      startIso: toLocalIso(makeDate(11, 30)),
      endIso: toLocalIso(makeDate(12, 30)),
      durationMin: 60,
      category: 'CITA_FIJA',
    };

    const tasks: Task[] = [
      {
        id: 'ancla',
        titulo: 'Presentación clave',
        categoria: 'ANCLA',
        carga_mental: 'ALTA',
        duracion_estimada_min: 40,
        primer_micro_paso: 'Abrir slides',
        estado: 'ACTIVA',
        hora_programada: toLocalIso(makeDate(10, 0)),
        prioridad: 5,
        creada_en: '2026-12-01T08:00:00',
      },
      {
        id: 'sec1',
        titulo: 'Responder correo',
        categoria: 'SECUNDARIA',
        carga_mental: 'BAJA',
        duracion_estimada_min: 20,
        primer_micro_paso: 'Abrir bandeja',
        estado: 'PROGRAMADA',
        hora_programada: toLocalIso(makeDate(11, 0)),
        prioridad: 3,
        creada_en: '2026-12-01T08:05:00',
      },
    ];

    const endRes = endInterruption({
      interruption,
      tasks,
      fixedBlocks: [fixedBlock],
      prepBlocks: [],
      energyLevel: 'NORMAL',
      memory: { ...DEFAULT_ADAPTIVE_MEMORY },
      nowIso: toLocalIso(makeDate(11, 0)),
    });

    const anclaBlk = endRes.blocks.find((b) => b.taskId === 'ancla');
    const secBlk = endRes.blocks.find((b) => b.taskId === 'sec1');

    expect(anclaBlk).toBeDefined();
    expect(secBlk).toBeDefined();
    // La ancla se desplaza a 11:00..11:30? No, con buffer de 10 min (30+10=40) choca con cita 11:30 -> salta tras 12:30
    expect(new Date(anclaBlk!.startIso).getTime()).toBeGreaterThanOrEqual(
      makeDate(12, 30).getTime()
    );
    const gapAfterAncla =
      (new Date(secBlk!.startIso).getTime() - new Date(anclaBlk!.endIso).getTime()) /
      60_000;
    expect(gapAfterAncla).toBe(10);
  });

  it('podado inteligente mueve secundaria de menor prioridad a mañana y blinda la Tarea Ancla si supera hora_limite_descanso', () => {
    const interruption = {
      id: 'intr_1',
      frozenBlockId: 'blk_ancla',
      frozenTaskId: 'ancla',
      frozenRemainingSec: 3600, // 60 min restantes
      frozenElapsedSec: 600,
      startedAtIso: toLocalIso(makeDate(19, 0)),
    };

    const tasks: Task[] = [
      {
        id: 'ancla',
        titulo: 'Entregable Ancla Blindado',
        categoria: 'ANCLA',
        carga_mental: 'ALTA',
        duracion_estimada_min: 60,
        primer_micro_paso: 'Abrir entrega',
        estado: 'ACTIVA',
        hora_programada: toLocalIso(makeDate(18, 0)),
        prioridad: 5,
        creada_en: '2026-12-01T08:00:00',
      },
      {
        id: 'sec_low',
        titulo: 'Secundaria prescindible',
        categoria: 'SECUNDARIA',
        carga_mental: 'BAJA',
        duracion_estimada_min: 40, // efectiva 50 min
        primer_micro_paso: 'Revisar',
        estado: 'PROGRAMADA',
        hora_programada: toLocalIso(makeDate(19, 30)),
        prioridad: 1,
        creada_en: '2026-12-01T08:10:00',
      },
    ];

    const memory = {
      ...DEFAULT_ADAPTIVE_MEMORY,
      hora_limite_descanso: '21:00',
    };

    // Reanudamos a las 19:50: ancla (60m -> 20:50 + 10m buffer = 21:00) + sec_low (50m -> 21:50 > 21:00)
    const endRes = endInterruption({
      interruption,
      tasks,
      fixedBlocks: [],
      prepBlocks: [],
      energyLevel: 'NORMAL',
      memory,
      nowIso: toLocalIso(makeDate(19, 50)),
    });

    expect(endRes.prunedToTomorrow.map((t) => t.id)).toContain('sec_low');
    expect(endRes.prunedToTomorrow.map((t) => t.id)).not.toContain('ancla');
    expect(endRes.blocks.some((b) => b.taskId === 'ancla')).toBe(true);
  });
});
