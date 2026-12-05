export type TaskCategory = 'ANCLA' | 'SECUNDARIA' | 'CITA_FIJA';

export type MentalLoad = 'ALTA' | 'MEDIA' | 'BAJA';

export type EnergyLevel = 'FOCO_ALTO' | 'NORMAL' | 'BATERIA_BAJA';

export type TaskStatus =
  | 'BANDEJA'
  | 'PROGRAMADA'
  | 'ACTIVA'
  | 'COMPLETADA'
  | 'MANANA'
  | 'MOVIDA_MANANA';

export interface Task {
  id: string;
  titulo: string;
  categoria: TaskCategory;
  carga_mental: MentalLoad;
  duracion_estimada_min: number;
  primer_micro_paso: string;
  estado: TaskStatus;
  hora_programada: string | null; // ISO local o UTC
  prioridad?: number; // mayor = más prioridad (1..5)
  urgente?: boolean;
  veces_postergada?: number;
  notas?: string;
  creada_en: string;
  completada_en?: string | null;
}

export interface CalendarEventDate {
  dateTime?: string;
  date?: string;
  timeZone?: string;
}

export interface CalendarEventRaw {
  id: string;
  summary?: string;
  description?: string;
  location?: string;
  status?: string;
  transparency?: 'opaque' | 'transparent' | string;
  start: CalendarEventDate;
  end: CalendarEventDate;
}

export type BlockKind = 'TASK' | 'FIXED_BLOCK' | 'PREP_BLOCK' | 'BUFFER';

export interface ScheduleBlock {
  id: string;
  kind: BlockKind;
  title: string;
  startIso: string;
  endIso: string;
  durationMin: number;
  taskId?: string;
  eventId?: string;
  location?: string;
  pocketChecklist?: string[];
  forEventTitle?: string;
  category?: TaskCategory;
  mentalLoad?: MentalLoad;
  microStep?: string;
}

export interface InfoNote {
  id: string;
  eventId: string;
  title: string;
  reason: 'ALL_DAY' | 'TRANSPARENT';
  timeLabel: string;
  location?: string;
}

export type TransitionState =
  | 'IDLE'
  | 'T_MINUS_10'
  | 'T_ZERO'
  | 'T_PLUS_3'
  | 'IN_PROGRESS'
  | 'INTERRUPTED'
  | 'T_FIN'
  | 'PAUSED_SILENT';

export interface TransitionContext {
  state: TransitionState;
  activeBlockId: string | null;
  activeTaskId: string | null;
  tZeroEnteredAtIso: string | null;
  rescueSent: boolean;
  preAlertSentForBlockId: string | null;
  remainingSec: number;
  totalSec: number;
  elapsedSec: number;
  extensionCount: number;
}

export interface InterruptionSession {
  id: string;
  frozenBlockId: string | null;
  frozenTaskId: string | null;
  frozenRemainingSec: number;
  frozenElapsedSec: number;
  startedAtIso: string;
  reason?: string;
}

export type ResponseLengthPreference = 'Ultra breve' | 'Conversacional';

export interface AdaptiveMemory {
  factor_desviacion: number; // default 1.25
  horas_pico_usuario: string; // e.g., "09:30 a 12:00"
  tareas_postergadas_frecuentes: string[];
  preferencia_longitud: ResponseLengthPreference;
  hora_inicio_dia: string; // "08:30"
  hora_limite_descanso: string; // "21:00"
  completadas_por_hora: Record<string, number>;
  muestras_tiempo: number;
}

export type VoiceEngineMode = 'gemini-live' | 'gemini-flash' | 'local';

export interface VoiceActionCard {
  primaryLabel: string;
  primaryUrl?: string;
  secondaryLabel?: string;
  secondaryUrl?: string;
  allowLocalMusicPicker?: boolean;
}

export interface VoiceMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  text: string;
  createdAt: string;
  toolActions?: string[];
  actionCard?: VoiceActionCard;
}

export interface AppSettings {
  googleClientId: string;
  useDemoCalendar: boolean;
  voiceMode: VoiceEngineMode;
  voiceAudioEnabled: boolean;
  vibrationEnabled: boolean;
  sessionGeminiApiKey: string;
}

export interface DailyScheduleResult {
  blocks: ScheduleBlock[];
  movedToTomorrow: Task[];
  saturationReached: boolean;
  usedCapacityMin: number;
  maxCapacityMin: number;
  availableWindowsCount: number;
}

export interface AppState {
  version: number;
  dayKey: string;
  energyLevel: EnergyLevel | null;
  energyCheckedInAt: string | null;
  tasks: Task[];
  calendarEvents: CalendarEventRaw[];
  fixedBlocks: ScheduleBlock[];
  prepBlocks: ScheduleBlock[];
  infoNotes: InfoNote[];
  lastCalendarSyncIso: string | null;
  calendarConnected: boolean;
  scheduleBlocks: ScheduleBlock[];
  saturationReached: boolean;
  usedCapacityMin: number;
  maxCapacityMin: number;
  transition: TransitionContext;
  interruption: InterruptionSession | null;
  memory: AdaptiveMemory;
  settings: AppSettings;
  voiceTranscript: VoiceMessage[];
  completedTodayCount: number;
  completedTitlesToday: string[];
}
