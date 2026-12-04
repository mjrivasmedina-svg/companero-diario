import { describe, expect, it } from 'vitest';
import {
  RESCUE_DELAY_SECONDS,
  createInitialTransition,
  getPreAlertMessage,
  snoozeFiveMinutes,
  startActiveTask,
  tickTransitionState,
} from '../src/engine/transitionMachine.ts';
import { ScheduleBlock } from '../src/types/domain.ts';

const currentBlock: ScheduleBlock = {
  id: 'blk_1',
  kind: 'TASK',
  title: 'Redactar correo clave',
  startIso: '2026-12-01T10:00:00',
  endIso: '2026-12-01T10:30:00',
  durationMin: 30,
  taskId: 't1',
  microStep: 'Abrir borrador',
};

const nextBlock: ScheduleBlock = {
  id: 'blk_2',
  kind: 'FIXED_BLOCK',
  title: 'Control médico',
  startIso: '2026-12-01T10:40:00',
  endIso: '2026-12-01T11:40:00',
  durationMin: 60,
};

describe('Módulo C - Máquina de Estados de Transición', () => {
  it('inicia en T_ZERO y dispara T_PLUS_3 rescate una sola vez tras 3 minutos sin iniciar', () => {
    const start = new Date('2026-12-01T10:00:00');
    const t0 = {
      ...createInitialTransition(currentBlock),
      tZeroEnteredAtIso: start.toISOString(),
    };

    // A los 120s sigue en T_ZERO
    const before3Min = tickTransitionState(
      t0,
      currentBlock,
      nextBlock,
      new Date(start.getTime() + 120_000)
    );
    expect(before3Min.next.state).toBe('T_ZERO');
    expect(before3Min.alert).toBeNull();

    // A los 180s dispara T_PLUS_3 una sola vez
    const at3Min = tickTransitionState(
      before3Min.next,
      currentBlock,
      nextBlock,
      new Date(start.getTime() + RESCUE_DELAY_SECONDS * 1000)
    );
    expect(at3Min.next.state).toBe('T_PLUS_3');
    expect(at3Min.next.rescueSent).toBe(true);
    expect(at3Min.alert?.type).toBe('T_PLUS_3');

    // En ticks posteriores NO vuelve a saturar notificaciones
    const afterRescue = tickTransitionState(
      at3Min.next,
      currentBlock,
      nextBlock,
      new Date(start.getTime() + 240_000)
    );
    expect(afterRescue.alert).toBeNull();
  });

  it('dispara T - 10 min pre-aviso de cierre con el mensaje suave exacto y pasa a T_FIN al llegar a 0', () => {
    let ctx = startActiveTask(createInitialTransition(currentBlock));
    ctx = { ...ctx, remainingSec: 600 }; // exactos 10 min restantes

    const preAlert = tickTransitionState(ctx, currentBlock, nextBlock, new Date());
    expect(preAlert.next.state).toBe('T_MINUS_10');
    expect(preAlert.alert?.type).toBe('T_MINUS_10');
    expect(preAlert.alert?.spokenText).toBe(getPreAlertMessage('Control médico'));

    // Al quedar 1 seg y avanzar 1 tick, pasa a T_FIN
    const nearEnd = { ...preAlert.next, remainingSec: 1 };
    const endTick = tickTransitionState(nearEnd, currentBlock, nextBlock, new Date());
    expect(endTick.next.state).toBe('T_FIN');
    expect(endTick.next.remainingSec).toBe(0);
    expect(endTick.alert?.type).toBe('T_FIN');
  });

  it('botón +5 min reinicia T_ZERO sin penalización', () => {
    const ctx = createInitialTransition(currentBlock);
    const later = new Date('2026-12-01T10:05:00');
    const snoozed = snoozeFiveMinutes({ ...ctx, rescueSent: true }, later);
    expect(snoozed.state).toBe('T_ZERO');
    expect(snoozed.rescueSent).toBe(false);
    expect(snoozed.tZeroEnteredAtIso).toBe(later.toISOString());
  });
});
