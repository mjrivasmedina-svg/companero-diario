import { AdaptiveMemory, Task } from '../types/domain.ts';

export const DEFAULT_ADAPTIVE_MEMORY: AdaptiveMemory = {
  factor_desviacion: 1.25,
  horas_pico_usuario: '09:30 a 12:00',
  tareas_postergadas_frecuentes: [],
  preferencia_longitud: 'Ultra breve',
  hora_inicio_dia: '08:30',
  hora_limite_descanso: '21:00',
  completadas_por_hora: {},
  muestras_tiempo: 0,
};

const PAD = (n: number): string => String(n).padStart(2, '0');

function computePeakHoursWindow(byHour: Record<string, number>): string {
  const entries = Object.entries(byHour).filter(([, count]) => count > 0);
  if (entries.length === 0) return DEFAULT_ADAPTIVE_MEMORY.horas_pico_usuario;

  let bestStartHour = 9;
  let bestScore = -1;

  for (let h = 6; h <= 20; h++) {
    const score =
      (byHour[String(h)] || 0) +
      (byHour[String(h + 1)] || 0) +
      (byHour[String(h + 2)] || 0) * 0.5;
    if (score > bestScore) {
      bestScore = score;
      bestStartHour = h;
    }
  }

  const endHour = Math.min(22, bestStartHour + 2);
  return `${PAD(bestStartHour)}:00 a ${PAD(endHour)}:30`;
}

export function recordTaskCompletion(
  memory: AdaptiveMemory,
  task: Pick<Task, 'duracion_estimada_min'>,
  actualMinutes: number,
  completedAt: Date = new Date()
): AdaptiveMemory {
  const safeEstimated = Math.max(5, task.duracion_estimada_min || 15);
  const safeActual = Math.max(2, actualMinutes);
  const ratio = Math.min(2.2, Math.max(0.75, safeActual / safeEstimated));

  // Media móvil exponencial suave para adaptar la ceguera temporal sin saltos bruscos
  const alpha = memory.muestras_tiempo < 3 ? 0.35 : 0.25;
  const nextFactor = Number(
    (memory.factor_desviacion * (1 - alpha) + ratio * alpha).toFixed(2)
  );

  const hourKey = String(completedAt.getHours());
  const nextByHour: Record<string, number> = {
    ...memory.completadas_por_hora,
    [hourKey]: (memory.completadas_por_hora[hourKey] || 0) + 1,
  };

  return {
    ...memory,
    factor_desviacion: Math.min(2.2, Math.max(0.75, nextFactor)),
    completadas_por_hora: nextByHour,
    horas_pico_usuario: computePeakHoursWindow(nextByHour),
    muestras_tiempo: memory.muestras_tiempo + 1,
  };
}

export function recordTaskFriction(
  memory: AdaptiveMemory,
  taskTitle: string,
  postponesCount: number
): AdaptiveMemory {
  if (postponesCount < 2) return memory;
  const cleanTitle = taskTitle.trim();
  if (!cleanTitle) return memory;

  const alreadyExists = memory.tareas_postergadas_frecuentes.some(
    (item) => item.toLowerCase() === cleanTitle.toLowerCase()
  );
  if (alreadyExists) return memory;

  return {
    ...memory,
    tareas_postergadas_frecuentes: [
      ...memory.tareas_postergadas_frecuentes.slice(-7),
      cleanTitle,
    ],
  };
}

export function isHighFrictionTask(memory: AdaptiveMemory, title: string): boolean {
  const lower = title.toLowerCase();
  return memory.tareas_postergadas_frecuentes.some((pattern) => {
    const p = pattern.toLowerCase().trim();
    if (!p) return false;
    const keywords = p.split(/\s+/).filter((w) => w.length >= 4);
    if (lower.includes(p) || p.includes(lower)) return true;
    return keywords.some((kw) => lower.includes(kw));
  });
}

export function formatDeviationForPrompt(factor: number): string {
  const pct = Math.round((factor - 1) * 100);
  if (pct > 3) return `${pct}% más`;
  if (pct < -3) return `${Math.abs(pct)}% menos`;
  return 'tiempo muy cercano al estimado';
}

export function parsePeakHourStart(horasPico: string): number {
  const match = horasPico.match(/(\d{1,2})[:h]/);
  if (!match) return 9;
  const h = Number(match[1]);
  return Number.isFinite(h) && h >= 5 && h <= 22 ? h : 9;
}
