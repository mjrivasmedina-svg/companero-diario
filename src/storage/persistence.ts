import { DEFAULT_ADAPTIVE_MEMORY } from '../engine/adaptiveMemory.ts';
import { translateCalendarEvents } from '../engine/googleCalendar.ts';
import { buildDailySchedule, applyScheduleResultToTasks } from '../engine/scheduler.ts';
import { createDemoCalendarEvents } from '../services/googleCalendarApi.ts';
import { AppState, Task } from '../types/domain.ts';
import { getTodayKey } from '../utils/time.ts';

const STORAGE_KEY = 'companero_diario_state_v1';

export function createSeedTasks(now: Date = new Date()): Task[] {
  const iso = now.toISOString();
  return [
    {
      id: 'seed_ignicion_1',
      titulo: 'Responder mensaje pendiente de confirmación',
      categoria: 'SECUNDARIA',
      carga_mental: 'BAJA',
      duracion_estimada_min: 10,
      primer_micro_paso: 'Abre el chat y escribe únicamente el saludo inicial',
      estado: 'PROGRAMADA',
      hora_programada: null,
      prioridad: 4,
      urgente: false,
      veces_postergada: 0,
      creada_en: iso,
      completada_en: null,
    },
    {
      id: 'seed_ancla_1',
      titulo: 'Avanzar en la presentación o informe principal',
      categoria: 'ANCLA',
      carga_mental: 'ALTA',
      duracion_estimada_min: 45,
      primer_micro_paso: 'Abre el documento y escribe solo tres puntos clave del inicio',
      estado: 'PROGRAMADA',
      hora_programada: null,
      prioridad: 5,
      urgente: true,
      veces_postergada: 0,
      creada_en: iso,
      completada_en: null,
    },
    {
      id: 'seed_sec_2',
      titulo: 'Ordenar papeles y despejar el escritorio',
      categoria: 'SECUNDARIA',
      carga_mental: 'MEDIA',
      duracion_estimada_min: 20,
      primer_micro_paso: 'Pon un vaso de agua al lado y junta solo los papeles sueltos',
      estado: 'PROGRAMADA',
      hora_programada: null,
      prioridad: 3,
      urgente: false,
      veces_postergada: 0,
      creada_en: iso,
      completada_en: null,
    },
  ];
}

export function createInitialAppState(now: Date = new Date()): AppState {
  const dayKey = getTodayKey(now);
  const demoEvents = createDemoCalendarEvents(now);
  const translated = translateCalendarEvents(demoEvents, dayKey);
  const seedTasks = createSeedTasks(now);

  const schedule = buildDailySchedule({
    tasks: seedTasks,
    fixedBlocks: translated.fixedBlocks,
    prepBlocks: translated.prepBlocks,
    energyLevel: null,
    memory: { ...DEFAULT_ADAPTIVE_MEMORY },
    now,
  });

  const envClientId =
    typeof import.meta !== 'undefined' && import.meta.env?.VITE_GOOGLE_CLIENT_ID
      ? String(import.meta.env.VITE_GOOGLE_CLIENT_ID)
      : '';

  return {
    version: 1,
    dayKey,
    energyLevel: null,
    energyCheckedInAt: null,
    tasks: applyScheduleResultToTasks(seedTasks, schedule),
    calendarEvents: demoEvents,
    fixedBlocks: translated.fixedBlocks,
    prepBlocks: translated.prepBlocks,
    infoNotes: translated.infoNotes,
    lastCalendarSyncIso: now.toISOString(),
    calendarConnected: false,
    scheduleBlocks: schedule.blocks,
    saturationReached: schedule.saturationReached,
    usedCapacityMin: schedule.usedCapacityMin,
    maxCapacityMin: schedule.maxCapacityMin,
    transition: {
      state: 'IDLE',
      activeBlockId: null,
      activeTaskId: null,
      tZeroEnteredAtIso: null,
      rescueSent: false,
      preAlertSentForBlockId: null,
      remainingSec: 0,
      totalSec: 0,
      elapsedSec: 0,
      extensionCount: 0,
    },
    interruption: null,
    memory: { ...DEFAULT_ADAPTIVE_MEMORY },
    settings: {
      googleClientId: envClientId,
      useDemoCalendar: true,
      voiceMode: 'local',
      voiceAudioEnabled: true,
      vibrationEnabled: true,
      sessionGeminiApiKey: '',
    },
    voiceTranscript: [
      {
        id: 'welcome_1',
        role: 'assistant',
        text: 'Hola, aquí estoy contigo. Cuando quieras podemos ordenar tu día o vaciar lo que traes en la cabeza.',
        createdAt: now.toISOString(),
      },
    ],
    completedTodayCount: 0,
    completedTitlesToday: [],
  };
}

export function loadPersistedState(now: Date = new Date()): AppState {
  if (typeof window === 'undefined' || !window.localStorage) {
    return createInitialAppState(now);
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return createInitialAppState(now);

    const parsed = JSON.parse(raw) as AppState;
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.tasks)) {
      return createInitialAppState(now);
    }

    const todayKey = getTodayKey(now);
    // Si cambió el día, promovemos tareas de mañana sin culpa y pedimos check-in de 5 seg
    if (parsed.dayKey !== todayKey) {
      const rolledTasks: Task[] = parsed.tasks
        .filter((t) => t.estado !== 'COMPLETADA')
        .map((t) => ({
          ...t,
          estado: t.estado === 'BANDEJA' ? ('BANDEJA' as const) : ('PROGRAMADA' as const),
          hora_programada: null,
        }));

      const events = parsed.settings?.useDemoCalendar
        ? createDemoCalendarEvents(now)
        : parsed.calendarEvents || [];
      const translated = translateCalendarEvents(events, todayKey);
      const schedule = buildDailySchedule({
        tasks: rolledTasks,
        fixedBlocks: translated.fixedBlocks,
        prepBlocks: translated.prepBlocks,
        energyLevel: null,
        memory: parsed.memory || { ...DEFAULT_ADAPTIVE_MEMORY },
        now,
      });

      return {
        ...createInitialAppState(now),
        memory: parsed.memory || { ...DEFAULT_ADAPTIVE_MEMORY },
        settings: {
          ...createInitialAppState(now).settings,
          ...parsed.settings,
          sessionGeminiApiKey: '',
        },
        tasks: applyScheduleResultToTasks(rolledTasks, schedule),
        calendarEvents: events,
        fixedBlocks: translated.fixedBlocks,
        prepBlocks: translated.prepBlocks,
        infoNotes: translated.infoNotes,
        scheduleBlocks: schedule.blocks,
        saturationReached: schedule.saturationReached,
        usedCapacityMin: schedule.usedCapacityMin,
        maxCapacityMin: schedule.maxCapacityMin,
      };
    }

    return {
      ...createInitialAppState(now),
      ...parsed,
      settings: {
        ...createInitialAppState(now).settings,
        ...parsed.settings,
        sessionGeminiApiKey: '', // Nunca persistimos claves API en localStorage por seguridad
      },
    };
  } catch {
    return createInitialAppState(now);
  }
}

export function savePersistedState(state: AppState): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const safeToSave: AppState = {
      ...state,
      settings: {
        ...state.settings,
        sessionGeminiApiKey: '',
      },
      voiceTranscript: state.voiceTranscript.slice(-24),
    };
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(safeToSave));
  } catch {
    // Ignorar errores de cuota de almacenamiento
  }
}

export function clearPersistedState(): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  window.localStorage.removeItem(STORAGE_KEY);
}
