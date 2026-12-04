import {
  AdaptiveMemory,
  DailyScheduleResult,
  EnergyLevel,
  ScheduleBlock,
  Task,
} from '../types/domain.ts';
import {
  addMinutes,
  diffMinutes,
  parseTimeOnDate,
  toLocalIso,
} from '../utils/time.ts';
import { parsePeakHourStart } from './adaptiveMemory.ts';

export const BUFFER_MINUTES = 10;
export const SATURATION_RATIO = 0.8;

interface TimeInterval {
  startMs: number;
  endMs: number;
  isEndOfDay?: boolean;
}

export interface BuildScheduleInput {
  tasks: Task[];
  fixedBlocks: ScheduleBlock[];
  prepBlocks: ScheduleBlock[];
  energyLevel: EnergyLevel | null;
  memory: AdaptiveMemory;
  now: Date;
  includeTray?: boolean;
}

export function getEffectiveDurationMin(
  task: Pick<Task, 'duracion_estimada_min'>,
  memory: Pick<AdaptiveMemory, 'factor_desviacion'>
): number {
  const factor = Number.isFinite(memory.factor_desviacion) ? memory.factor_desviacion : 1.25;
  return Math.max(5, Math.ceil(Math.max(5, task.duracion_estimada_min) * factor));
}

function mergeOccupiedIntervals(intervals: TimeInterval[]): TimeInterval[] {
  if (intervals.length === 0) return [];
  const sorted = [...intervals].sort((a, b) => a.startMs - b.startMs);
  const merged: TimeInterval[] = [{ ...sorted[0] }];
  for (let i = 1; i < sorted.length; i++) {
    const prev = merged[merged.length - 1];
    const curr = sorted[i];
    if (curr.startMs <= prev.endMs) {
      prev.endMs = Math.max(prev.endMs, curr.endMs);
    } else {
      merged.push({ ...curr });
    }
  }
  return merged;
}

function computeFreeWindows(
  cursorStartMs: number,
  dayEndMs: number,
  anchoredBlocks: ScheduleBlock[]
): TimeInterval[] {
  if (cursorStartMs >= dayEndMs) return [];

  const occupiedRaw: TimeInterval[] = anchoredBlocks
    .map((b) => ({
      startMs: new Date(b.startIso).getTime(),
      endMs: new Date(b.endIso).getTime(),
    }))
    .filter((iv) => iv.endMs > cursorStartMs && iv.startMs < dayEndMs)
    .map((iv) => ({
      startMs: Math.max(cursorStartMs, iv.startMs),
      endMs: Math.min(dayEndMs, iv.endMs),
    }));

  const occupied = mergeOccupiedIntervals(occupiedRaw);
  const free: TimeInterval[] = [];
  let cursor = cursorStartMs;

  for (const occ of occupied) {
    if (occ.startMs > cursor) {
      free.push({ startMs: cursor, endMs: occ.startMs, isEndOfDay: false });
    }
    cursor = Math.max(cursor, occ.endMs);
  }

  if (cursor < dayEndMs) {
    free.push({ startMs: cursor, endMs: dayEndMs, isEndOfDay: true });
  }

  return free.filter((w) => w.endMs - w.startMs >= 5 * 60_000);
}

function isLowEnergyIgnitionCandidate(task: Task): boolean {
  return (
    task.categoria === 'SECUNDARIA' &&
    task.duracion_estimada_min < 15 &&
    task.carga_mental === 'BAJA'
  );
}

function sortByPriorityDesc(a: Task, b: Task): number {
  const urgA = a.urgente ? 1 : 0;
  const urgB = b.urgente ? 1 : 0;
  if (urgA !== urgB) return urgB - urgA;
  const prioA = a.prioridad ?? 3;
  const prioB = b.prioridad ?? 3;
  if (prioA !== prioB) return prioB - prioA;
  return new Date(a.creada_en).getTime() - new Date(b.creada_en).getTime();
}

export function orderTasksForEnergy(
  candidateTasks: Task[],
  energyLevel: EnergyLevel | null
): { ordered: Task[]; overflowAnchors: Task[] } {
  const anchors = candidateTasks
    .filter((t) => t.categoria === 'ANCLA')
    .sort(sortByPriorityDesc);

  // Regla: máximo 1 Tarea Ancla por día
  const mainAnchor = anchors[0] || null;
  const overflowAnchors = anchors.slice(1);

  const secondaries = candidateTasks
    .filter((t) => t.categoria === 'SECUNDARIA')
    .sort(sortByPriorityDesc);

  if (energyLevel === 'BATERIA_BAJA') {
    // Regla de ignición rápida: primero una SECUNDARIA < 15 min y carga BAJA, luego la ANCLA
    let ignitionIdx = secondaries.findIndex(isLowEnergyIgnitionCandidate);
    if (ignitionIdx === -1) {
      ignitionIdx = secondaries.findIndex(
        (t) => t.duracion_estimada_min <= 15 && t.carga_mental === 'BAJA'
      );
    }
    if (ignitionIdx === -1) {
      ignitionIdx = secondaries.findIndex((t) => t.duracion_estimada_min < 15);
    }

    const ordered: Task[] = [];
    const remainingSecondaries = [...secondaries];
    if (ignitionIdx !== -1) {
      ordered.push(remainingSecondaries.splice(ignitionIdx, 1)[0]);
    }
    if (mainAnchor) {
      ordered.push(mainAnchor);
    }
    // En batería baja preferimos carga baja/media antes que alta en las restantes
    remainingSecondaries.sort((a, b) => {
      const loadRank = { BAJA: 0, MEDIA: 1, ALTA: 2 };
      const diff = loadRank[a.carga_mental] - loadRank[b.carga_mental];
      return diff !== 0 ? diff : sortByPriorityDesc(a, b);
    });
    ordered.push(...remainingSecondaries);
    return { ordered, overflowAnchors };
  }

  const ordered: Task[] = [];
  if (mainAnchor) ordered.push(mainAnchor);
  ordered.push(...secondaries);
  return { ordered, overflowAnchors };
}

function tryAllocateInWindows(
  windows: TimeInterval[],
  durationMin: number,
  bufferMin: number,
  preferPeakStartMs?: number
): { windowIndex: number; startMs: number; endMs: number; bufferEndMs: number } | null {
  const neededBeforeFixedMs = (durationMin + bufferMin) * 60_000;
  const neededAtEndMs = durationMin * 60_000;

  const tryFromIndex = (idx: number) => {
    const w = windows[idx];
    const req = w.isEndOfDay ? neededAtEndMs : neededBeforeFixedMs;
    if (w.endMs - w.startMs >= req) {
      const startMs = w.startMs;
      const endMs = startMs + durationMin * 60_000;
      const bufferEndMs = Math.min(w.endMs, endMs + bufferMin * 60_000);
      return { windowIndex: idx, startMs, endMs, bufferEndMs };
    }
    return null;
  };

  if (preferPeakStartMs !== undefined) {
    for (let i = 0; i < windows.length; i++) {
      const w = windows[i];
      if (w.endMs > preferPeakStartMs) {
        const res = tryFromIndex(i);
        if (res) return res;
      }
    }
  }

  for (let i = 0; i < windows.length; i++) {
    const res = tryFromIndex(i);
    if (res) return res;
  }

  return null;
}

export function buildDailySchedule(input: BuildScheduleInput): DailyScheduleResult {
  const {
    tasks,
    fixedBlocks,
    prepBlocks,
    energyLevel,
    memory,
    now,
    includeTray = true,
  } = input;

  const dayStartDate = parseTimeOnDate(now, memory.hora_inicio_dia || '08:30');
  const dayEndDate = parseTimeOnDate(now, memory.hora_limite_descanso || '21:00');
  const dayStartMs = dayStartDate.getTime();
  const dayEndMs = Math.max(dayStartMs + 60 * 60_000, dayEndDate.getTime());

  const activeDayMinutes = Math.max(60, diffMinutes(dayStartDate, dayEndDate));
  const maxCapacityMin = Math.floor(activeDayMinutes * SATURATION_RATIO);

  const cursorStartMs = Math.max(now.getTime(), dayStartMs);
  const anchoredBlocks: ScheduleBlock[] = [...fixedBlocks, ...prepBlocks].sort(
    (a, b) => new Date(a.startIso).getTime() - new Date(b.startIso).getTime()
  );

  // Sumamos los bloques fijos/traslados dentro de la jornada activa al cálculo de ocupación del día
  const anchoredMinutesInDay = anchoredBlocks.reduce((acc, block) => {
    const s = Math.max(dayStartMs, new Date(block.startIso).getTime());
    const e = Math.min(dayEndMs, new Date(block.endIso).getTime());
    return e > s ? acc + Math.round((e - s) / 60_000) : acc;
  }, 0);

  let usedCapacityMin = anchoredMinutesInDay;
  let freeWindows = computeFreeWindows(cursorStartMs, dayEndMs, anchoredBlocks);
  const availableWindowsCount = freeWindows.length;

  const activeCandidates = tasks.filter(
    (t) =>
      t.estado === 'PROGRAMADA' ||
      t.estado === 'ACTIVA' ||
      (includeTray && t.estado === 'BANDEJA')
  );

  const { ordered, overflowAnchors } = orderTasksForEnergy(activeCandidates, energyLevel);

  const scheduledTaskBlocks: ScheduleBlock[] = [];
  const movedToTomorrow: Task[] = [...overflowAnchors];
  let saturationReached = false;

  const peakHourStart = parsePeakHourStart(memory.horas_pico_usuario);
  const peakStartDate = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
    peakHourStart,
    0,
    0,
    0
  );

  for (const task of ordered) {
    const effectiveMin = getEffectiveDurationMin(task, memory);
    const neededWithBufferMin = effectiveMin + BUFFER_MINUTES;

    if (usedCapacityMin + neededWithBufferMin > maxCapacityMin) {
      saturationReached = true;
      movedToTomorrow.push({
        ...task,
        estado: 'MOVIDA_MANANA',
        hora_programada: null,
      });
      continue;
    }

    const preferPeak =
      energyLevel === 'FOCO_ALTO' &&
      task.categoria === 'ANCLA' &&
      peakStartDate.getTime() >= cursorStartMs
        ? peakStartDate.getTime()
        : undefined;

    const alloc = tryAllocateInWindows(freeWindows, effectiveMin, BUFFER_MINUTES, preferPeak);

    if (!alloc) {
      saturationReached = true;
      movedToTomorrow.push({
        ...task,
        estado: 'MOVIDA_MANANA',
        hora_programada: null,
      });
      continue;
    }

    const startIso = toLocalIso(new Date(alloc.startMs));
    const endIso = toLocalIso(new Date(alloc.endMs));

    scheduledTaskBlocks.push({
      id: `blk_${task.id}`,
      kind: 'TASK',
      title: task.titulo,
      startIso,
      endIso,
      durationMin: effectiveMin,
      taskId: task.id,
      category: task.categoria,
      mentalLoad: task.carga_mental,
      microStep: task.primer_micro_paso,
    });

    const bufferDuration = Math.max(0, Math.round((alloc.bufferEndMs - alloc.endMs) / 60_000));
    if (bufferDuration > 0) {
      scheduledTaskBlocks.push({
        id: `buf_${task.id}`,
        kind: 'BUFFER',
        title: 'Respiro y transición',
        startIso: endIso,
        endIso: toLocalIso(new Date(alloc.bufferEndMs)),
        durationMin: bufferDuration,
      });
    }

    usedCapacityMin += effectiveMin + BUFFER_MINUTES;

    // Recortamos la ventana consumida (incluyendo el colchón de 10 min)
    const targetWindow = freeWindows[alloc.windowIndex];
    const remainingStart = alloc.bufferEndMs;
    if (targetWindow.endMs - remainingStart >= 5 * 60_000) {
      freeWindows[alloc.windowIndex] = {
        ...targetWindow,
        startMs: remainingStart,
      };
    } else {
      freeWindows.splice(alloc.windowIndex, 1);
    }
  }

  const allBlocks = [...anchoredBlocks, ...scheduledTaskBlocks].sort(
    (a, b) => new Date(a.startIso).getTime() - new Date(b.startIso).getTime()
  );

  return {
    blocks: allBlocks,
    movedToTomorrow,
    saturationReached,
    usedCapacityMin,
    maxCapacityMin,
    availableWindowsCount,
  };
}

export function applyScheduleResultToTasks(
  tasks: Task[],
  result: DailyScheduleResult
): Task[] {
  const scheduledMap = new Map<string, string>();
  for (const blk of result.blocks) {
    if (blk.kind === 'TASK' && blk.taskId) {
      scheduledMap.set(blk.taskId, blk.startIso);
    }
  }
  const movedSet = new Set(result.movedToTomorrow.map((t) => t.id));

  return tasks.map((task) => {
    if (task.estado === 'COMPLETADA' || task.estado === 'MANANA') {
      return task;
    }
    if (movedSet.has(task.id)) {
      return {
        ...task,
        estado: 'MOVIDA_MANANA',
        hora_programada: null,
      };
    }
    const scheduledStart = scheduledMap.get(task.id);
    if (scheduledStart) {
      return {
        ...task,
        estado: task.estado === 'ACTIVA' ? 'ACTIVA' : 'PROGRAMADA',
        hora_programada: scheduledStart,
      };
    }
    return task;
  });
}

export function findNextBlockAfter(
  blocks: ScheduleBlock[],
  currentBlockId: string | null,
  now: Date
): ScheduleBlock | null {
  const meaningful = blocks.filter((b) => b.kind !== 'BUFFER');
  if (meaningful.length === 0) return null;

  if (currentBlockId) {
    const idx = meaningful.findIndex((b) => b.id === currentBlockId);
    if (idx !== -1 && idx + 1 < meaningful.length) {
      return meaningful[idx + 1];
    }
  }

  const nowMs = now.getTime();
  return (
    meaningful.find(
      (b) => b.id !== currentBlockId && new Date(b.endIso).getTime() > nowMs
    ) || null
  );
}

export function selectActiveBlock(
  blocks: ScheduleBlock[],
  now: Date,
  activeTaskId: string | null
): ScheduleBlock | null {
  const meaningful = blocks.filter((b) => b.kind !== 'BUFFER');
  if (meaningful.length === 0) return null;

  if (activeTaskId) {
    const matching = meaningful.find((b) => b.taskId === activeTaskId);
    if (matching) return matching;
  }

  const nowMs = now.getTime();
  const ongoing = meaningful.find(
    (b) =>
      new Date(b.startIso).getTime() <= nowMs &&
      new Date(b.endIso).getTime() > nowMs
  );
  if (ongoing) return ongoing;

  const upcoming = meaningful.find((b) => new Date(b.startIso).getTime() >= nowMs);
  if (upcoming) return upcoming;

  return meaningful.find((b) => b.kind === 'TASK') || meaningful[0];
}

export function addMinutesToScheduleTail(iso: string, mins: number): string {
  return toLocalIso(addMinutes(iso, mins));
}
