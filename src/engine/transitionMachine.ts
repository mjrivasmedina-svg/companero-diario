import { ScheduleBlock, TransitionContext } from '../types/domain.ts';
import { diffSeconds } from '../utils/time.ts';

export const PRE_ALERT_MINUTES = 10;
export const RESCUE_DELAY_SECONDS = 180; // T + 3 min
export const SNOOZE_MINUTES = 5;

export interface TransitionAlert {
  type: 'T_MINUS_10' | 'T_ZERO' | 'T_PLUS_3' | 'T_FIN';
  spokenText: string;
  vibrate: boolean;
}

export function createInitialTransition(
  activeBlock: ScheduleBlock | null
): TransitionContext {
  const totalSec = activeBlock ? Math.max(60, activeBlock.durationMin * 60) : 0;
  return {
    state: activeBlock ? 'T_ZERO' : 'IDLE',
    activeBlockId: activeBlock?.id ?? null,
    activeTaskId: activeBlock?.taskId ?? null,
    tZeroEnteredAtIso: activeBlock ? new Date().toISOString() : null,
    rescueSent: false,
    preAlertSentForBlockId: null,
    remainingSec: totalSec,
    totalSec,
    elapsedSec: 0,
    extensionCount: 0,
  };
}

export function getPreAlertMessage(nextBlockTitle: string): string {
  return `Ve cerrando lo que haces; en 10 minutos toca ${nextBlockTitle}`;
}

export function getRescueMessage(taskTitle: string): string {
  return `Parece que ${taskTitle} está costando arrancar. ¿Te trabaste en algo? Podemos partirla en un paso diminuto o pausarla en silencio.`;
}

export interface TickResult {
  next: TransitionContext;
  alert: TransitionAlert | null;
}

export function tickTransitionState(
  current: TransitionContext,
  activeBlock: ScheduleBlock | null,
  nextBlock: ScheduleBlock | null,
  now: Date
): TickResult {
  if (!activeBlock) {
    return {
      next: {
        ...current,
        state: 'IDLE',
        activeBlockId: null,
        activeTaskId: null,
      },
      alert: null,
    };
  }

  let alert: TransitionAlert | null = null;
  let next = { ...current };

  // 1. Pre-aviso T - 10 min antes del siguiente bloque cuando está en curso
  if (
    next.state === 'IN_PROGRESS' &&
    nextBlock &&
    next.preAlertSentForBlockId !== nextBlock.id &&
    next.remainingSec <= PRE_ALERT_MINUTES * 60 &&
    next.remainingSec > 0
  ) {
    next.state = 'T_MINUS_10';
    next.preAlertSentForBlockId = nextBlock.id;
    alert = {
      type: 'T_MINUS_10',
      spokenText: getPreAlertMessage(nextBlock.title),
      vibrate: true,
    };
    return { next, alert };
  }

  // 2. Cuenta regresiva durante IN_PROGRESS o T_MINUS_10
  if (next.state === 'IN_PROGRESS' || next.state === 'T_MINUS_10') {
    const newRemaining = Math.max(0, next.remainingSec - 1);
    const newElapsed = next.elapsedSec + 1;
    next.remainingSec = newRemaining;
    next.elapsedSec = newElapsed;

    if (newRemaining === 0) {
      next.state = 'T_FIN';
      alert = {
        type: 'T_FIN',
        spokenText: `Llegamos al tiempo previsto para ${activeBlock.title}. ¿La damos por terminada o necesitas un poco más de tiempo?`,
        vibrate: true,
      };
    }
    return { next, alert };
  }

  // 3. Estado T = 0 min -> tras 3 minutos sin pulsar [Iniciar], dispara T + 3 min una sola vez
  if (next.state === 'T_ZERO' && !next.rescueSent && next.tZeroEnteredAtIso) {
    const waitedSec = diffSeconds(next.tZeroEnteredAtIso, now);
    if (waitedSec >= RESCUE_DELAY_SECONDS) {
      next.state = 'T_PLUS_3';
      next.rescueSent = true;
      alert = {
        type: 'T_PLUS_3',
        spokenText: getRescueMessage(activeBlock.title),
        vibrate: false,
      };
    }
    return { next, alert };
  }

  return { next, alert };
}

export function startActiveTask(current: TransitionContext): TransitionContext {
  return {
    ...current,
    state: 'IN_PROGRESS',
    rescueSent: false,
  };
}

export function snoozeFiveMinutes(
  current: TransitionContext,
  now: Date
): TransitionContext {
  return {
    ...current,
    state: 'T_ZERO',
    tZeroEnteredAtIso: now.toISOString(),
    rescueSent: false,
  };
}

export function pauseSilently(current: TransitionContext): TransitionContext {
  return {
    ...current,
    state: 'PAUSED_SILENT',
  };
}

export function requestMoreTime(
  current: TransitionContext,
  extraMinutes: number = 10
): TransitionContext {
  const extraSec = extraMinutes * 60;
  return {
    ...current,
    state: 'IN_PROGRESS',
    remainingSec: extraSec,
    totalSec: current.totalSec + extraSec,
    extensionCount: current.extensionCount + 1,
  };
}

export function enterManualTransitionState(
  current: TransitionContext,
  targetState: 'T_MINUS_10' | 'T_ZERO' | 'T_PLUS_3' | 'T_FIN',
  now: Date
): TransitionContext {
  if (targetState === 'T_ZERO') {
    return {
      ...current,
      state: 'T_ZERO',
      tZeroEnteredAtIso: now.toISOString(),
      rescueSent: false,
    };
  }
  if (targetState === 'T_PLUS_3') {
    return {
      ...current,
      state: 'T_PLUS_3',
      rescueSent: true,
    };
  }
  if (targetState === 'T_FIN') {
    return {
      ...current,
      state: 'T_FIN',
      remainingSec: 0,
    };
  }
  return {
    ...current,
    state: 'T_MINUS_10',
  };
}
