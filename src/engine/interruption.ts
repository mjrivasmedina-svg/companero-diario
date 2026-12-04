import {
  AdaptiveMemory,
  EnergyLevel,
  InterruptionSession,
  ScheduleBlock,
  Task,
  TransitionContext,
} from '../types/domain.ts';
import { createUid, parseTimeOnDate, toLocalIso } from '../utils/time.ts';
import { BUFFER_MINUTES, getEffectiveDurationMin, orderTasksForEnergy } from './scheduler.ts';

export interface StartInterruptionResult {
  interruption: InterruptionSession;
  nextTransition: TransitionContext;
}

export function startInterruption(
  transition: TransitionContext,
  nowIso: string,
  reason?: string
): StartInterruptionResult {
  const interruption: InterruptionSession = {
    id: createUid('intr'),
    frozenBlockId: transition.activeBlockId,
    frozenTaskId: transition.activeTaskId,
    frozenRemainingSec: transition.remainingSec,
    frozenElapsedSec: transition.elapsedSec,
    startedAtIso: nowIso,
    reason,
  };

  return {
    interruption,
    nextTransition: {
      ...transition,
      state: 'INTERRUPTED',
    },
  };
}

export interface EndInterruptionInput {
  interruption: InterruptionSession;
  tasks: Task[];
  fixedBlocks: ScheduleBlock[];
  prepBlocks: ScheduleBlock[];
  energyLevel: EnergyLevel | null;
  memory: AdaptiveMemory;
  nowIso: string;
}

export interface EndInterruptionResult {
  blocks: ScheduleBlock[];
  prunedToTomorrow: Task[];
  updatedTasks: Task[];
  resumedRemainingSec: number;
}

interface OccupiedRange {
  startMs: number;
  endMs: number;
}

function advanceOverOccupied(
  cursorMs: number,
  neededWithBufferMs: number,
  occupied: OccupiedRange[]
): number {
  let start = cursorMs;
  let moved = true;
  while (moved) {
    moved = false;
    const endWithBuffer = start + neededWithBufferMs;
    for (const occ of occupied) {
      // Si se solapa con un bloque fijo/traslado, saltamos después de ese bloque
      if (start < occ.endMs && endWithBuffer > occ.startMs) {
        start = occ.endMs;
        moved = true;
        break;
      }
    }
  }
  return start;
}

function cascadePlaceTasks(
  queue: Array<{ task: Task; durationMin: number }>,
  startCursorMs: number,
  occupied: OccupiedRange[],
  anchoredBlocks: ScheduleBlock[]
): { blocks: ScheduleBlock[]; lastTaskEndMs: number } {
  const taskBlocks: ScheduleBlock[] = [];
  let cursorMs = startCursorMs;
  let lastTaskEndMs = startCursorMs;

  for (const entry of queue) {
    const durMs = entry.durationMin * 60_000;
    const bufferMs = BUFFER_MINUTES * 60_000;
    const slotStartMs = advanceOverOccupied(cursorMs, durMs + bufferMs, occupied);
    const slotEndMs = slotStartMs + durMs;
    const bufferEndMs = slotEndMs + bufferMs;

    const startIso = toLocalIso(new Date(slotStartMs));
    const endIso = toLocalIso(new Date(slotEndMs));

    taskBlocks.push({
      id: `blk_${entry.task.id}`,
      kind: 'TASK',
      title: entry.task.titulo,
      startIso,
      endIso,
      durationMin: entry.durationMin,
      taskId: entry.task.id,
      category: entry.task.categoria,
      mentalLoad: entry.task.carga_mental,
      microStep: entry.task.primer_micro_paso,
    });

    taskBlocks.push({
      id: `buf_${entry.task.id}`,
      kind: 'BUFFER',
      title: 'Respiro y transición',
      startIso: endIso,
      endIso: toLocalIso(new Date(bufferEndMs)),
      durationMin: BUFFER_MINUTES,
    });

    lastTaskEndMs = slotEndMs;
    cursorMs = bufferEndMs;
  }

  const allBlocks = [...anchoredBlocks, ...taskBlocks].sort(
    (a, b) => new Date(a.startIso).getTime() - new Date(b.startIso).getTime()
  );
  return { blocks: allBlocks, lastTaskEndMs };
}

function findLowestPrioritySecondaryIndex(
  queue: Array<{ task: Task; durationMin: number }>,
  frozenTaskId: string | null
): number {
  let candidateIdx = -1;
  let worstScore = Infinity;

  for (let i = 0; i < queue.length; i++) {
    const t = queue[i].task;
    // Blindamos la Tarea Ancla; nunca se poda antes que las secundarias
    if (t.categoria === 'ANCLA') continue;
    // Preferimos conservar la tarea congelada si hay otras secundarias que podar
    const isFrozen = t.id === frozenTaskId ? 10 : 0;
    const score =
      (t.urgente ? 100 : 0) + (t.prioridad ?? 3) * 10 + isFrozen;
    if (score < worstScore) {
      worstScore = score;
      candidateIdx = i;
    }
  }

  // Si todas las secundarias excepto la congelada se acabaron y sigue excediendo,
  // solo en último caso podar la secundaria congelada (nunca la ANCLA)
  return candidateIdx;
}

export function endInterruption(input: EndInterruptionInput): EndInterruptionResult {
  const {
    interruption,
    tasks,
    fixedBlocks,
    prepBlocks,
    energyLevel,
    memory,
    nowIso,
  } = input;

  const now = new Date(nowIso);
  const nowMs = now.getTime();
  const dayEndMs = parseTimeOnDate(now, memory.hora_limite_descanso || '21:00').getTime();

  const anchoredBlocks: ScheduleBlock[] = [...fixedBlocks, ...prepBlocks].sort(
    (a, b) => new Date(a.startIso).getTime() - new Date(b.startIso).getTime()
  );

  const occupied: OccupiedRange[] = anchoredBlocks.map((b) => ({
    startMs: new Date(b.startIso).getTime(),
    endMs: new Date(b.endIso).getTime(),
  }));

  const remainingCandidates = tasks.filter(
    (t) => t.estado === 'PROGRAMADA' || t.estado === 'ACTIVA'
  );

  const { ordered, overflowAnchors } = orderTasksForEnergy(remainingCandidates, energyLevel);

  // Coloca primero la tarea que quedó congelada por la interrupción (si sigue activa)
  const frozenTask = ordered.find((t) => t.id === interruption.frozenTaskId) || null;
  const restTasks = ordered.filter((t) => t.id !== interruption.frozenTaskId);

  const resumedRemainingMin = frozenTask
    ? Math.max(5, Math.ceil(interruption.frozenRemainingSec / 60))
    : 0;

  let queue: Array<{ task: Task; durationMin: number }> = [];
  if (frozenTask) {
    queue.push({ task: frozenTask, durationMin: resumedRemainingMin });
  }
  for (const t of restTasks) {
    queue.push({ task: t, durationMin: getEffectiveDurationMin(t, memory) });
  }

  const prunedToTomorrow: Task[] = [...overflowAnchors];
  let cascade = cascadePlaceTasks(queue, nowMs, occupied, anchoredBlocks);

  // Podado inteligente: si la cascada supera hora_limite_descanso, mover SECUNDARIA de menor prioridad a mañana
  while (cascade.lastTaskEndMs > dayEndMs && queue.length > 0) {
    const pruneIdx = findLowestPrioritySecondaryIndex(queue, interruption.frozenTaskId);
    if (pruneIdx === -1) {
      // Solo queda la Tarea Ancla: está blindada
      break;
    }
    const [removed] = queue.splice(pruneIdx, 1);
    prunedToTomorrow.push({
      ...removed.task,
      estado: 'MOVIDA_MANANA',
      hora_programada: null,
    });
    cascade = cascadePlaceTasks(queue, nowMs, occupied, anchoredBlocks);
  }

  const scheduledStartById = new Map<string, string>();
  for (const blk of cascade.blocks) {
    if (blk.kind === 'TASK' && blk.taskId) {
      scheduledStartById.set(blk.taskId, blk.startIso);
    }
  }
  const prunedIds = new Set(prunedToTomorrow.map((t) => t.id));

  const updatedTasks = tasks.map((t) => {
    if (t.estado === 'COMPLETADA' || t.estado === 'MANANA') return t;
    if (prunedIds.has(t.id)) {
      return {
        ...t,
        estado: 'MOVIDA_MANANA' as const,
        hora_programada: null,
      };
    }
    const startIso = scheduledStartById.get(t.id);
    if (startIso) {
      return {
        ...t,
        estado: t.id === interruption.frozenTaskId ? ('ACTIVA' as const) : ('PROGRAMADA' as const),
        hora_programada: startIso,
      };
    }
    return t;
  });

  return {
    blocks: cascade.blocks,
    prunedToTomorrow,
    updatedTasks,
    resumedRemainingSec: frozenTask ? resumedRemainingMin * 60 : 0,
  };
}
