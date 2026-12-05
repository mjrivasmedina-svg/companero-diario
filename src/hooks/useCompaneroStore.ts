import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { buildVoiceSystemPrompt } from '../ai/systemPrompt.ts';
import { ToolExecutionCallbacks } from '../ai/tools.ts';
import {
  recordTaskCompletion,
  recordTaskFriction,
} from '../engine/adaptiveMemory.ts';
import {
  createTasksFromParsed,
  generateSmallerMicroStep,
  parseBrainDumpLocal,
} from '../engine/brainDump.ts';
import { translateCalendarEvents } from '../engine/googleCalendar.ts';
import { endInterruption, startInterruption } from '../engine/interruption.ts';
import {
  applyScheduleResultToTasks,
  buildDailySchedule,
  findNextBlockAfter,
  selectActiveBlock,
} from '../engine/scheduler.ts';
import {
  createInitialTransition,
  enterManualTransitionState,
  pauseSilently,
  requestMoreTime,
  snoozeFiveMinutes,
  startActiveTask,
  tickTransitionState,
} from '../engine/transitionMachine.ts';
import {
  createDemoCalendarEvents,
  fetchCalendarWindow,
  fetchIcsCalendarWindow,
  requestGoogleCalendarToken,
} from '../services/googleCalendarApi.ts';
import { speakWithBargeIn } from '../services/voiceEngine.ts';
import {
  FocusMusicState,
  FocusSoundStyle,
  buildExternalMusicAction,
  focusAudioEngine,
} from '../services/focusAudioEngine.ts';
import {
  clearPersistedState,
  createInitialAppState,
  loadPersistedState,
  savePersistedState,
} from '../storage/persistence.ts';
import {
  AdaptiveMemory,
  AppSettings,
  AppState,
  CalendarEventRaw,
  EnergyLevel,
  MentalLoad,
  ScheduleBlock,
  TaskCategory,
  VoiceMessage,
} from '../types/domain.ts';
import { createUid, formatTimeShort, getTodayKey } from '../utils/time.ts';

function gentleVibrate(enabled: boolean, pattern: number | number[] = [110, 60, 110]): void {
  if (!enabled || typeof navigator === 'undefined' || !('vibrate' in navigator)) return;
  try {
    navigator.vibrate(pattern);
  } catch {
    // Ignorar en dispositivos sin vibración
  }
}

function buildRecalculatedState(
  prev: AppState,
  overrides: Partial<AppState> = {},
  now: Date = new Date()
): AppState {
  const merged = { ...prev, ...overrides };
  const result = buildDailySchedule({
    tasks: merged.tasks,
    fixedBlocks: merged.fixedBlocks,
    prepBlocks: merged.prepBlocks,
    energyLevel: merged.energyLevel,
    memory: merged.memory,
    now,
    includeTray: false,
  });

  const nextTasks = applyScheduleResultToTasks(merged.tasks, result);
  const currentActive = selectActiveBlock(
    result.blocks,
    now,
    merged.transition.activeTaskId
  );

  // Si todavía no había bloque activo o cambió porque la tarea se completó, sincronizamos transición
  const keepTransition =
    merged.transition.activeBlockId &&
    currentActive &&
    merged.transition.activeBlockId === currentActive.id &&
    merged.transition.state !== 'IDLE';

  const nextTransition = keepTransition
    ? merged.transition
    : createInitialTransition(currentActive);

  return {
    ...merged,
    tasks: nextTasks,
    scheduleBlocks: result.blocks,
    saturationReached: result.saturationReached,
    usedCapacityMin: result.usedCapacityMin,
    maxCapacityMin: result.maxCapacityMin,
    transition: nextTransition,
  };
}

export function useCompaneroStore() {
  const [state, setState] = useState<AppState>(() => loadPersistedState(new Date()));
  const [nowTick, setNowTick] = useState<Date>(() => new Date());
  const [backendAvailable, setBackendAvailable] = useState<boolean>(false);
  const [backendHasGeminiKey, setBackendHasGeminiKey] = useState<boolean>(false);
  const [backendHasDirectLive, setBackendHasDirectLive] = useState<boolean>(false);
  const [backendHasCalendarIcs, setBackendHasCalendarIcs] = useState<boolean>(false);
  const [calendarSource, setCalendarSource] = useState<'ics' | 'oauth' | 'demo' | 'none'>('demo');
  const [calendarSyncing, setCalendarSyncing] = useState<boolean>(false);
  const [calendarError, setCalendarError] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [musicState, setMusicState] = useState<FocusMusicState>(() =>
    focusAudioEngine.getState()
  );

  const googleAccessTokenRef = useRef<string | null>(null);
  const backendHasCalendarIcsRef = useRef<boolean>(false);
  const geoCoordsRef = useRef<{ lat: number; lon: number; ts: number } | null>(null);
  const stateRef = useRef<AppState>(state);
  stateRef.current = state;

  useEffect(() => focusAudioEngine.subscribe(setMusicState), []);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage((curr) => (curr === msg ? null : curr));
    }, 3600);
  }, []);

  // Persistencia automática
  useEffect(() => {
    savePersistedState(state);
  }, [state]);

  // Sincronización de Google Calendar (OAuth 2.0, iCal privado .ics o demo)
  const syncCalendar = useCallback(
    async (
      interactive: boolean = false,
      overrideUseDemo?: boolean,
      overrideUseIcs?: boolean
    ): Promise<string> => {
      setCalendarSyncing(true);
      setCalendarError(null);
      try {
        const now = new Date();
        const current = stateRef.current;
        const useIcs =
          overrideUseIcs !== undefined
            ? overrideUseIcs
            : backendHasCalendarIcsRef.current;
        const useDemo =
          overrideUseDemo !== undefined
            ? overrideUseDemo
            : current.settings.useDemoCalendar && !useIcs;

        let events: CalendarEventRaw[];
        let connected = current.calendarConnected;
        let nextSource: 'ics' | 'oauth' | 'demo' | 'none' = 'none';

        if (interactive) {
          const token =
            googleAccessTokenRef.current ||
            (await requestGoogleCalendarToken(current.settings.googleClientId, true));
          googleAccessTokenRef.current = token;
          events = await fetchCalendarWindow(token, now);
          connected = true;
          nextSource = 'oauth';
        } else if (googleAccessTokenRef.current) {
          events = await fetchCalendarWindow(googleAccessTokenRef.current, now);
          connected = true;
          nextSource = 'oauth';
        } else if (!useDemo && useIcs) {
          const icsResp = await fetchIcsCalendarWindow(now);
          if (icsResp.configured) {
            events = icsResp.items;
            connected = true;
            nextSource = 'ics';
          } else {
            events = [];
            connected = false;
            nextSource = 'none';
          }
        } else if (useDemo) {
          events = createDemoCalendarEvents(now);
          connected = false;
          nextSource = 'demo';
        } else {
          events = [];
          connected = false;
          nextSource = 'none';
        }

        setCalendarSource(nextSource);
        const translated = translateCalendarEvents(events, getTodayKey(now));
        setState((prev) =>
          buildRecalculatedState(
            prev,
            {
              calendarEvents: events,
              fixedBlocks: translated.fixedBlocks,
              prepBlocks: translated.prepBlocks,
              infoNotes: translated.infoNotes,
              lastCalendarSyncIso: now.toISOString(),
              calendarConnected: connected,
              settings:
                nextSource === 'oauth' || nextSource === 'ics'
                  ? { ...prev.settings, useDemoCalendar: false }
                  : prev.settings,
            },
            now
          )
        );

        const summary =
          translated.fixedBlocks.length > 0
            ? `Tienes ${translated.fixedBlocks.length} bloque fijo hoy. El próximo es ${translated.fixedBlocks[0].title} a las ${formatTimeShort(translated.fixedBlocks[0].startIso)}.`
            : 'No tienes citas fijas bloqueando el horario hoy.';
        return summary;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'No pude sincronizar el calendario.';
        setCalendarError(msg);
        return msg;
      } finally {
        setCalendarSyncing(false);
      }
    },
    []
  );

  // Comprobar servidor / Netlify Functions (/api/health)
  useEffect(() => {
    fetch('/api/health')
      .then((r) => (r.ok ? r.json() : null))
      .then(
        (
          data: {
            ok?: boolean;
            hasGeminiKey?: boolean;
            hasDirectLiveSupport?: boolean;
            hasCalendarIcs?: boolean;
          } | null
        ) => {
          if (data?.ok) {
            setBackendAvailable(true);
            setBackendHasGeminiKey(Boolean(data.hasGeminiKey));
            const hasDirectLive = Boolean(data.hasDirectLiveSupport);
            setBackendHasDirectLive(hasDirectLive);
            const hasIcs = Boolean(data.hasCalendarIcs);
            setBackendHasCalendarIcs(hasIcs);
            backendHasCalendarIcsRef.current = hasIcs;

            if (data.hasGeminiKey) {
              setState((prev) => {
                const curMode = prev.settings.voiceMode;
                let nextMode = curMode;
                if (hasDirectLive && curMode === 'local') {
                  nextMode = 'gemini-live';
                } else if (
                  !hasDirectLive &&
                  (curMode === 'local' ||
                    (curMode === 'gemini-live' && !prev.settings.sessionGeminiApiKey.trim()))
                ) {
                  nextMode = 'gemini-flash';
                }
                if (nextMode === curMode) return prev;
                return {
                  ...prev,
                  settings: {
                    ...prev.settings,
                    voiceMode: nextMode,
                  },
                };
              });
            }

            if (hasIcs) {
              void syncCalendar(false, false, true);
            }
          }
        }
      )
      .catch(() => {
        setBackendAvailable(false);
        setBackendHasGeminiKey(false);
        setBackendHasDirectLive(false);
        setBackendHasCalendarIcs(false);
        backendHasCalendarIcsRef.current = false;
      });
  }, [syncCalendar]);

  // Sincronizar al abrir y al volver de segundo plano (visibilitychange)
  useEffect(() => {
    void syncCalendar(false);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void syncCalendar(false);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [syncCalendar]);

  const activeBlock = useMemo<ScheduleBlock | null>(
    () =>
      selectActiveBlock(
        state.scheduleBlocks,
        nowTick,
        state.transition.activeTaskId
      ),
    [state.scheduleBlocks, nowTick, state.transition.activeTaskId]
  );

  const nextBlock = useMemo<ScheduleBlock | null>(
    () => findNextBlockAfter(state.scheduleBlocks, activeBlock?.id ?? null, nowTick),
    [state.scheduleBlocks, activeBlock?.id, nowTick]
  );

  // Tick de 1 segundo para la máquina de estados (Módulo C) y reloj en vivo
  useEffect(() => {
    const id = window.setInterval(() => {
      const now = new Date();
      setNowTick(now);

      setState((prev) => {
        if (!prev.energyLevel || prev.transition.state === 'IDLE') {
          return prev;
        }
        if (prev.transition.state === 'INTERRUPTED') {
          return prev;
        }
        const currActive = selectActiveBlock(
          prev.scheduleBlocks,
          now,
          prev.transition.activeTaskId
        );
        const currNext = findNextBlockAfter(
          prev.scheduleBlocks,
          currActive?.id ?? null,
          now
        );
        const { next, alert } = tickTransitionState(
          prev.transition,
          currActive,
          currNext,
          now
        );

        if (alert) {
          if (alert.vibrate) {
            gentleVibrate(prev.settings.vibrationEnabled);
          }
          speakWithBargeIn(alert.spokenText, prev.settings.voiceAudioEnabled);
          if (alert.type === 'T_PLUS_3' && currActive?.taskId) {
            const targetTask = prev.tasks.find((t) => t.id === currActive.taskId);
            const nextTasks = prev.tasks.map((t) =>
              t.id === currActive.taskId
                ? { ...t, veces_postergada: (t.veces_postergada || 0) + 1 }
                : t
            );
            const updatedTarget = nextTasks.find((t) => t.id === currActive.taskId);
            const nextMemory =
              targetTask && updatedTarget
                ? recordTaskFriction(
                    prev.memory,
                    targetTask.titulo,
                    updatedTarget.veces_postergada || 0
                  )
                : prev.memory;
            return {
              ...prev,
              tasks: nextTasks,
              memory: nextMemory,
              transition: next,
            };
          }
        }

        if (next === prev.transition) return prev;
        return { ...prev, transition: next };
      });
    }, 1000);

    return () => window.clearInterval(id);
  }, []);

  // Módulo B: Check-in de energía
  const chooseEnergyLevel = useCallback((energy: EnergyLevel) => {
    const now = new Date();
    setState((prev) => {
      const recalculated = buildRecalculatedState(
        prev,
        {
          energyLevel: energy,
          energyCheckedInAt: now.toISOString(),
        },
        now
      );
      const firstActive = selectActiveBlock(recalculated.scheduleBlocks, now, null);
      return {
        ...recalculated,
        transition: createInitialTransition(firstActive),
      };
    });
  }, []);

  // Módulo A: Brain Dump (siempre cae en bandeja oculta / mañana sin interrumpir tarjeta activa)
  const submitBrainDump = useCallback(
    async (
      rawText: string,
      opts?: {
        para_manana?: boolean;
        categoria?: TaskCategory;
        carga_mental?: MentalLoad;
        duracion_min?: number;
        scheduleNow?: boolean;
      }
    ): Promise<{ addedTitles: string[]; summary: string }> => {
      const clean = rawText.trim();
      if (!clean) return { addedTitles: [], summary: 'No recibí texto para anotar.' };

      const now = new Date();
      const current = stateRef.current;

      let parsedItems = parseBrainDumpLocal(clean, current.memory);
      if (backendHasGeminiKey && !opts?.categoria) {
        try {
          const resp = await fetch('/api/ai/brain-dump', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              text: clean,
              frictionTasks: current.memory.tareas_postergadas_frecuentes,
            }),
          });
          if (resp.ok) {
            const data = (await resp.json()) as { items?: typeof parsedItems };
            if (Array.isArray(data.items) && data.items.length > 0) {
              parsedItems = data.items;
            }
          }
        } catch {
          // Fallback local transparente
        }
      }

      if (parsedItems.length === 0) {
        return { addedTitles: [], summary: 'No alcancé a identificar una tarea clara.' };
      }

      const adjustedItems = parsedItems.map((item) => ({
        ...item,
        estado: opts?.para_manana ? ('MANANA' as const) : item.estado,
        categoria: opts?.categoria || item.categoria,
        carga_mental: opts?.carga_mental || item.carga_mental,
        duracion_estimada_min: opts?.duracion_min || item.duracion_estimada_min,
      }));

      const newTasks = createTasksFromParsed(adjustedItems, now.toISOString());

      setState((prev) => {
        const nextTasks = [...prev.tasks, ...newTasks];
        if (opts?.scheduleNow) {
          return buildRecalculatedState(prev, { tasks: nextTasks }, now);
        }
        // Regla Módulo A: cae en bandeja oculta fuera de la vista principal para NO interrumpir
        return {
          ...prev,
          tasks: nextTasks,
        };
      });

      const titles = newTasks.map((t) => t.titulo);
      const tomorrowCount = newTasks.filter((t) => t.estado === 'MANANA').length;
      const trayCount = newTasks.length - tomorrowCount;

      let summary = '';
      if (newTasks.length === 1) {
        summary =
          tomorrowCount === 1
            ? `Guardado para mañana: ${titles[0]}.`
            : `Guardado en tu bandeja oculta: ${titles[0]}.`;
      } else {
        summary = `Separé ${newTasks.length} pendientes sin interrumpir tu carril (${trayCount} en bandeja y ${tomorrowCount} para mañana).`;
      }

      showToast(summary);
      return { addedTitles: titles, summary };
    },
    [backendHasGeminiKey, showToast]
  );

  // Promover bandeja oculta a la agenda de hoy cuando el usuario quiera reordenar
  const includeHiddenTrayInToday = useCallback(() => {
    const now = new Date();
    setState((prev) => {
      const updated = prev.tasks.map((t) =>
        t.estado === 'BANDEJA' ? { ...t, estado: 'PROGRAMADA' as const } : t
      );
      return buildRecalculatedState(prev, { tasks: updated }, now);
    });
    showToast('Agenda actualizada respetando tu límite del 80%.');
  }, [showToast]);

  // Módulo C: Acciones sobre tarjeta activa
  const handleStartActive = useCallback(() => {
    setState((prev) => {
      const nextTasks = prev.tasks.map((t) =>
        t.id === prev.transition.activeTaskId
          ? { ...t, estado: 'ACTIVA' as const }
          : t
      );
      return {
        ...prev,
        tasks: nextTasks,
        transition: startActiveTask(prev.transition),
      };
    });
  }, []);

  const handleSnooze5Min = useCallback(() => {
    const now = new Date();
    setState((prev) => {
      const taskId = prev.transition.activeTaskId;
      let nextTasks = prev.tasks;
      let nextMemory = prev.memory;

      if (taskId) {
        nextTasks = prev.tasks.map((t) =>
          t.id === taskId
            ? { ...t, veces_postergada: (t.veces_postergada || 0) + 1 }
            : t
        );
        const target = nextTasks.find((t) => t.id === taskId);
        if (target) {
          nextMemory = recordTaskFriction(
            prev.memory,
            target.titulo,
            target.veces_postergada || 0
          );
        }
      }

      return {
        ...prev,
        tasks: nextTasks,
        memory: nextMemory,
        transition: snoozeFiveMinutes(prev.transition, now),
      };
    });
    showToast('Sin apuro. Te aviso de nuevo en cinco minutos.');
  }, [showToast]);

  const handleBreakDownStep = useCallback(
    (customMicroStep?: string): string => {
      const current = stateRef.current;
      const activeTask = current.transition.activeTaskId
        ? current.tasks.find((t) => t.id === current.transition.activeTaskId) || null
        : null;

      const nextMicro =
        customMicroStep?.trim() ||
        (activeTask
          ? generateSmallerMicroStep(activeTask)
          : 'Solo acomoda un elemento frente a ti durante sesenta segundos');

      setState((prev) => {
        const taskId = prev.transition.activeTaskId;
        const nextTasks = prev.tasks.map((t) =>
          t.id === taskId ? { ...t, primer_micro_paso: nextMicro } : t
        );
        const nextBlocks = prev.scheduleBlocks.map((b) =>
          b.taskId === taskId ? { ...b, microStep: nextMicro } : b
        );
        return {
          ...prev,
          tasks: nextTasks,
          scheduleBlocks: nextBlocks,
          transition: {
            ...prev.transition,
            state: 'T_ZERO',
            tZeroEnteredAtIso: new Date().toISOString(),
            rescueSent: false,
          },
        };
      });

      return nextMicro;
    },
    []
  );

  const handlePauseSilent = useCallback(() => {
    setState((prev) => ({
      ...prev,
      transition: pauseSilently(prev.transition),
    }));
    showToast('Pausado en silencio. Cuando quieras retomamos.');
  }, [showToast]);

  const handleNeedMoreTime = useCallback(() => {
    setState((prev) => ({
      ...prev,
      transition: requestMoreTime(prev.transition, 10),
    }));
  }, []);

  const handleCompleteActive = useCallback(() => {
    const now = new Date();
    setState((prev) => {
      const completedBlockId = prev.transition.activeBlockId;
      const completedTaskId = prev.transition.activeTaskId;
      const currentBlock = prev.scheduleBlocks.find((b) => b.id === completedBlockId);
      const currentTask = prev.tasks.find((t) => t.id === completedTaskId);

      let nextMemory = prev.memory;
      if (currentTask) {
        const actualMin = Math.max(
          2,
          Math.round(prev.transition.elapsedSec / 60) || currentTask.duracion_estimada_min
        );
        nextMemory = recordTaskCompletion(prev.memory, currentTask, actualMin, now);
      }

      const nextTasks = prev.tasks.map((t) =>
        t.id === completedTaskId
          ? {
              ...t,
              estado: 'COMPLETADA' as const,
              completada_en: now.toISOString(),
            }
          : t
      );

      // Avanzamos al siguiente bloque real (saltando el bloque ya terminado y buffers)
      const remainingBlocks = prev.scheduleBlocks.filter(
        (b) => b.id !== completedBlockId && b.id !== `buf_${completedTaskId}`
      );
      const nextMeaningful =
        remainingBlocks.find((b) => b.kind !== 'BUFFER') || null;

      const completedTitle = currentBlock?.title || currentTask?.titulo;
      const completedTitlesToday = completedTitle
        ? [...prev.completedTitlesToday, completedTitle]
        : prev.completedTitlesToday;

      return {
        ...prev,
        tasks: nextTasks,
        memory: nextMemory,
        scheduleBlocks: remainingBlocks,
        transition: createInitialTransition(nextMeaningful),
        completedTodayCount: prev.completedTodayCount + 1,
        completedTitlesToday,
      };
    });
  }, []);

  // Módulo D: Interrupción y Recálculo en Cascada
  const handleStartInterruption = useCallback((reason?: string) => {
    const nowIso = new Date().toISOString();
    setState((prev) => {
      const { interruption, nextTransition } = startInterruption(
        prev.transition,
        nowIso,
        reason
      );
      return {
        ...prev,
        interruption,
        transition: nextTransition,
      };
    });
  }, []);

  const handleEndInterruption = useCallback(() => {
    const now = new Date();
    setState((prev) => {
      if (!prev.interruption) return prev;
      const result = endInterruption({
        interruption: prev.interruption,
        tasks: prev.tasks,
        fixedBlocks: prev.fixedBlocks,
        prepBlocks: prev.prepBlocks,
        energyLevel: prev.energyLevel,
        memory: prev.memory,
        nowIso: now.toISOString(),
      });

      const resumedActive = selectActiveBlock(
        result.blocks,
        now,
        prev.interruption.frozenTaskId
      );

      return {
        ...prev,
        tasks: result.updatedTasks,
        scheduleBlocks: result.blocks,
        interruption: null,
        transition: {
          ...prev.transition,
          state: 'T_ZERO',
          activeBlockId: resumedActive?.id ?? prev.transition.activeBlockId,
          activeTaskId: resumedActive?.taskId ?? prev.transition.activeTaskId,
          remainingSec:
            result.resumedRemainingSec ||
            (resumedActive ? resumedActive.durationMin * 60 : prev.transition.remainingSec),
          tZeroEnteredAtIso: now.toISOString(),
          rescueSent: false,
        },
      };
    });
    showToast('Horario recalculado en silencio. La tarea ancla está protegida.');
  }, [showToast]);

  // Utilidades de ajustes, pruebas de estados y mensajes de voz
  const updateSettings = useCallback((patch: Partial<AppSettings>) => {
    setState((prev) => ({
      ...prev,
      settings: { ...prev.settings, ...patch },
    }));
  }, []);

  const updateMemory = useCallback((patch: Partial<AdaptiveMemory>) => {
    const now = new Date();
    setState((prev) =>
      buildRecalculatedState(
        prev,
        { memory: { ...prev.memory, ...patch } },
        now
      )
    );
  }, []);

  const appendVoiceMessage = useCallback(
    (msg: Omit<VoiceMessage, 'id' | 'createdAt'>) => {
      setState((prev) => ({
        ...prev,
        voiceTranscript: [
          ...prev.voiceTranscript,
          {
            ...msg,
            id: createUid('msg'),
            createdAt: new Date().toISOString(),
          },
        ],
      }));
    },
    []
  );

  const simulateTransition = useCallback(
    (target: 'T_MINUS_10' | 'T_ZERO' | 'T_PLUS_3' | 'T_FIN') => {
      const now = new Date();
      setState((prev) => ({
        ...prev,
        transition: enterManualTransitionState(prev.transition, target, now),
      }));
    },
    []
  );

  const resetAllDemo = useCallback(() => {
    clearPersistedState();
    googleAccessTokenRef.current = null;
    setState(createInitialAppState(new Date()));
    showToast('Día reiniciado desde cero.');
  }, [showToast]);

  const voiceSystemPrompt = useMemo(
    () =>
      buildVoiceSystemPrompt({
        state,
        activeBlock,
        nextBlock,
        now: nowTick,
      }),
    [state, activeBlock, nextBlock, nowTick]
  );

  // Callbacks conectados al Function Calling del Compañero de Voz
  const toolCallbacks = useMemo<ToolExecutionCallbacks>(
    () => ({
      addTasksFromText: (texto, opts) => {
        const res = parseBrainDumpLocal(texto, stateRef.current.memory);
        const now = new Date();
        const adjusted = res.map((item) => ({
          ...item,
          estado: opts?.para_manana ? ('MANANA' as const) : item.estado,
          categoria: opts?.categoria || item.categoria,
          carga_mental: opts?.carga_mental || item.carga_mental,
          duracion_estimada_min: opts?.duracion_min || item.duracion_estimada_min,
        }));
        const created = createTasksFromParsed(adjusted, now.toISOString());

        setState((prev) => ({
          ...prev,
          tasks: [...prev.tasks, ...created],
        }));

        const titles = created.map((t) => t.titulo);
        const tomorrowCount = created.filter((t) => t.estado === 'MANANA').length;
        if (created.length === 0) {
          return { addedTitles: [], summary: 'No pude distinguir una tarea clara.' };
        }
        const summary =
          created.length === 1
            ? tomorrowCount === 1
              ? `Anotado para mañana: ${titles[0]}.`
              : `Listo, lo guardé en tu bandeja sin mover tu tarea actual: ${titles[0]}.`
            : `Separé ${created.length} cosas y ya quedaron anotadas sin interrumpir lo que haces.`;
        return { addedTitles: titles, summary };
      },
      reorderDay: (energy) => {
        const now = new Date();
        const chosen = energy || stateRef.current.energyLevel || 'NORMAL';
        let firstTitle = '';
        setState((prev) => {
          const updated = prev.tasks.map((t) =>
            t.estado === 'BANDEJA' ? { ...t, estado: 'PROGRAMADA' as const } : t
          );
          const next = buildRecalculatedState(
            prev,
            { tasks: updated, energyLevel: chosen },
            now
          );
          const first = selectActiveBlock(next.scheduleBlocks, now, null);
          firstTitle = first?.title || '';
          return {
            ...next,
            transition: createInitialTransition(first),
          };
        });
        return {
          summary: firstTitle
            ? `Empecemos por ${firstTitle} para tomar ritmo tranquilo.`
            : 'Listo, tu día quedó despejado.',
        };
      },
      triggerInterruption: (motivo) => {
        handleStartInterruption(motivo);
        return {
          summary:
            'Tranquilo, ya pausé tu tarea actual sin contarte atrasos. Avísame cuando quieras retomar.',
        };
      },
      splitActiveTask: (nuevoMicroPaso) => {
        const step = handleBreakDownStep(nuevoMicroPaso);
        return {
          microStep: step,
          summary: `La dividí en este único paso corto: ${step}.`,
        };
      },
      queryCalendar: async (forzarSync) => {
        const summary = forzarSync
          ? await syncCalendar(false)
          : stateRef.current.fixedBlocks.length > 0
            ? `Tu próximo bloque fijo es ${stateRef.current.fixedBlocks[0].title} a las ${formatTimeShort(stateRef.current.fixedBlocks[0].startIso)}.`
            : 'No tienes eventos fijos bloqueando hoy.';
        return { summary };
      },
      queryWeather: async (opts) => {
        const ciudad = opts?.ciudad?.trim();
        const dia = opts?.dia === 'MANANA' ? 'MANANA' : 'HOY';
        const params = new URLSearchParams();

        if (ciudad) {
          params.set('city', ciudad);
        } else {
          const cached = geoCoordsRef.current;
          let coords: { lat: number; lon: number } | null =
            cached && Date.now() - cached.ts < 15 * 60 * 1000
              ? { lat: cached.lat, lon: cached.lon }
              : null;

          if (!coords && typeof navigator !== 'undefined' && 'geolocation' in navigator) {
            coords = await new Promise<{ lat: number; lon: number } | null>((resolve) => {
              let settled = false;
              const finish = (val: { lat: number; lon: number } | null) => {
                if (settled) return;
                settled = true;
                resolve(val);
              };
              const timer = window.setTimeout(() => finish(null), 2300);
              try {
                navigator.geolocation.getCurrentPosition(
                  (pos) => {
                    window.clearTimeout(timer);
                    const nextCoords = {
                      lat: pos.coords.latitude,
                      lon: pos.coords.longitude,
                    };
                    geoCoordsRef.current = { ...nextCoords, ts: Date.now() };
                    finish(nextCoords);
                  },
                  () => {
                    window.clearTimeout(timer);
                    finish(null);
                  },
                  { enableHighAccuracy: false, timeout: 2100, maximumAge: 600000 }
                );
              } catch {
                window.clearTimeout(timer);
                finish(null);
              }
            });
          }

          if (coords) {
            params.set('lat', String(coords.lat));
            params.set('lon', String(coords.lon));
          }
        }

        try {
          const qs = params.toString();
          const resp = await fetch(`/api/weather${qs ? `?${qs}` : ''}`);
          if (!resp.ok) {
            const errData = (await resp.json().catch(() => null)) as {
              error?: string;
            } | null;
            return {
              summary:
                errData?.error ||
                'No pude consultar el pronóstico del tiempo en este momento.',
            };
          }
          const data = (await resp.json()) as {
            spokenSummaryToday?: string;
            spokenSummaryTomorrow?: string;
          };
          const summary =
            dia === 'MANANA'
              ? data.spokenSummaryTomorrow || data.spokenSummaryToday
              : data.spokenSummaryToday;
          return {
            summary: summary || 'No pude leer el pronóstico del tiempo.',
          };
        } catch {
          return {
            summary:
              'No tengo conexión para revisar el clima ahora mismo.',
          };
        }
      },
      controlMusic: (opts) => {
        if (opts.accion === 'DETENER') {
          focusAudioEngine.stop();
          return { summary: 'Listo, ya detuve la música.' };
        }
        if (opts.accion === 'PAUSAR') {
          focusAudioEngine.pause();
          return { summary: 'Música pausada. Avísame cuando quieras seguir.' };
        }

        if (opts.estilo === 'archivo_local') {
          return {
            summary:
              'Toca el botón de abajo para elegir canciones o audios guardados en tu teléfono.',
            actionCard: {
              primaryLabel: 'Abrir Spotify',
              primaryUrl: 'https://open.spotify.com/',
              allowLocalMusicPicker: true,
            },
          };
        }

        if (opts.estilo === 'app_externa' || opts.plataforma) {
          const actionCard = buildExternalMusicAction(opts.plataforma, opts.consulta);
          const appName =
            opts.plataforma === 'youtube_music'
              ? 'YouTube Music'
              : opts.plataforma === 'youtube'
                ? 'YouTube'
                : 'Spotify';
          const queryPart = opts.consulta ? ` para buscar ${opts.consulta}` : '';
          return {
            summary: `Por seguridad del navegador no puedo abrir ${appName} solo, pero te dejé el acceso directo de un toque aquí abajo${queryPart}.`,
            actionCard,
          };
        }

        const synthStyle: Exclude<FocusSoundStyle, 'archivo_local'> =
          opts.estilo === 'ruido_cafe' ||
          opts.estilo === 'lluvia' ||
          opts.estilo === 'ruido_rosa' ||
          opts.estilo === 'lofi'
            ? opts.estilo
            : 'lofi';

        const started = focusAudioEngine.startSoundscape(
          synthStyle,
          opts.duracion_min
        );
        if (!started.ok) {
          return {
            summary:
              started.error ||
              'No pude iniciar el audio directo aquí, pero puedes abrir Spotify o elegir un archivo abajo.',
            actionCard: buildExternalMusicAction(opts.plataforma, opts.consulta),
          };
        }

        const durationNote = opts.duracion_min
          ? ` con temporizador de ${Math.round(opts.duracion_min)} minutos`
          : '';
        return {
          summary: `Puse ${started.label} integrado para acompañarte${durationNote}.`,
          actionCard: opts.estilo
            ? undefined
            : buildExternalMusicAction(undefined, opts.consulta),
        };
      },
    }),
    [handleBreakDownStep, handleStartInterruption, syncCalendar]
  );

  const stopMusic = useCallback(() => {
    focusAudioEngine.stop();
  }, []);

  const togglePauseMusic = useCallback(() => {
    focusAudioEngine.togglePause();
  }, []);

  const loadLocalMusicFiles = useCallback(
    async (files: FileList, durationMinutes?: number) => {
      return focusAudioEngine.loadLocalFiles(files, durationMinutes);
    },
    []
  );

  return {
    state,
    nowTick,
    activeBlock,
    nextBlock,
    backendAvailable,
    backendHasGeminiKey,
    backendHasDirectLive,
    backendHasCalendarIcs,
    calendarSource,
    calendarSyncing,
    calendarError,
    toastMessage,
    musicState,
    voiceSystemPrompt,
    toolCallbacks,
    stopMusic,
    togglePauseMusic,
    loadLocalMusicFiles,
    chooseEnergyLevel,
    submitBrainDump,
    includeHiddenTrayInToday,
    handleStartActive,
    handleSnooze5Min,
    handleBreakDownStep,
    handlePauseSilent,
    handleNeedMoreTime,
    handleCompleteActive,
    handleStartInterruption,
    handleEndInterruption,
    syncCalendar,
    updateSettings,
    updateMemory,
    appendVoiceMessage,
    simulateTransition,
    resetAllDemo,
  };
}
