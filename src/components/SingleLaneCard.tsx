import {
  CheckCircle2,
  Clock,
  Footprints,
  MapPin,
  PauseCircle,
  Play,
  Plus,
  Scissors,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import {
  InterruptionSession,
  ScheduleBlock,
  TransitionContext,
} from '../types/domain.ts';
import {
  diffSeconds,
  formatDurationCompact,
  formatTimeShort,
} from '../utils/time.ts';

interface SingleLaneCardProps {
  activeBlock: ScheduleBlock | null;
  nextBlock: ScheduleBlock | null;
  transition: TransitionContext;
  interruption: InterruptionSession | null;
  nowTick: Date;
  completedTodayCount: number;
  completedTitlesToday: string[];
  onStart: () => void;
  onSnooze5Min: () => void;
  onBreakDown: () => void;
  onPauseSilent: () => void;
  onComplete: () => void;
  onNeedMoreTime: () => void;
  onStartInterruption: () => void;
  onEndInterruption: () => void;
  onOpenBrainDump: () => void;
}

function ProgressRing({
  progress,
  label,
  sublabel,
  amber,
}: {
  progress: number;
  label: string;
  sublabel: string;
  amber?: boolean;
}) {
  const radius = 64;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.min(1, Math.max(0, progress));
  const strokeDashoffset = circumference * (1 - clamped);

  return (
    <div className="timer-ring-wrap" aria-live="polite">
      <svg width="164" height="164" viewBox="0 0 164 164" aria-hidden="true">
        <circle
          cx="82"
          cy="82"
          r={radius}
          fill="none"
          stroke={amber ? 'rgba(200, 125, 50, 0.16)' : 'rgba(42, 111, 104, 0.14)'}
          strokeWidth="12"
        />
        <circle
          cx="82"
          cy="82"
          r={radius}
          fill="none"
          stroke={amber ? '#C87D32' : '#2A6F68'}
          strokeWidth="12"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={strokeDashoffset}
          transform="rotate(-90 82 82)"
          style={{ transition: 'stroke-dashoffset 0.5s ease' }}
        />
      </svg>
      <div className="timer-center-text">
        <span className="timer-digits">{label}</span>
        <span className="timer-sublabel">{sublabel}</span>
      </div>
    </div>
  );
}

export function SingleLaneCard({
  activeBlock,
  nextBlock,
  transition,
  interruption,
  nowTick,
  completedTodayCount,
  completedTitlesToday,
  onStart,
  onSnooze5Min,
  onBreakDown,
  onPauseSilent,
  onComplete,
  onNeedMoreTime,
  onStartInterruption,
  onEndInterruption,
  onOpenBrainDump,
}: SingleLaneCardProps) {
  // Estado D: Interrupción / Imprevisto activo
  if (transition.state === 'INTERRUPTED' && interruption) {
    const elapsedIntrSec = Math.max(
      0,
      diffSeconds(interruption.startedAtIso, nowTick)
    );
    return (
      <section className="lane-card" aria-label="Imprevisto en curso">
        <div className="lane-card-header">
          <span className="category-badge amber">
            <PauseCircle size={15} />
            Imprevisto en curso
          </span>
          <span className="time-window-pill">Sin cuentas regresivas</span>
        </div>

        <ProgressRing
          progress={1}
          label={formatDurationCompact(elapsedIntrSec)}
          sublabel="tiempo transcurrido"
          amber
        />

        <h1 className="task-title">Tu tarea anterior quedó guardada</h1>

        <div className="soft-banner">
          {interruption.reason
            ? `Atendiendo: ${interruption.reason}. `
            : ''}
          Atiende esto tranquilo. Cuando cierres la interrupción recalcularé el resto
          del día cuidando tus respiros de diez minutos y tu tarea ancla.
        </div>

        <div className="card-actions">
          <button type="button" className="btn-primary" onClick={onEndInterruption}>
            <Play size={19} />
            Cerrar interrupción y recalcular
          </button>
        </div>
      </section>
    );
  }

  // Sin bloques activos -> Cierre positivo del día
  if (!activeBlock) {
    return (
      <section className="lane-card" aria-label="Resumen positivo del día">
        <div className="lane-card-header">
          <span className="category-badge">
            <Sparkles size={15} />
            Carril despejado
          </span>
        </div>

        <h1 className="task-title">
          {completedTodayCount > 0
            ? `Hoy avanzaste en ${completedTodayCount} ${
                completedTodayCount === 1 ? 'bloque' : 'bloques'
              }`
            : 'Tu carril de hoy está libre'}
        </h1>

        <div className="micro-step-box">
          <div className="micro-step-label">Cierre sin presión</div>
          <p className="micro-step-text">
            {completedTitlesToday.length > 0
              ? `Lo logrado hoy: ${completedTitlesToday.join(' · ')}. Ya puedes descansar.`
              : 'Cuando quieras anotar algo nuevo o mover ideas de tu bandeja, dime abajo.'}
          </p>
        </div>

        <div className="card-actions">
          <button type="button" className="btn-secondary" onClick={onOpenBrainDump}>
            <Plus size={18} />
            Vaciar una idea rápida
          </button>
        </div>
      </section>
    );
  }

  const isPrep = activeBlock.kind === 'PREP_BLOCK';
  const isFixed = activeBlock.kind === 'FIXED_BLOCK';

  const badgeLabel = isPrep
    ? 'Traslado · 35 min'
    : isFixed
      ? 'Cita fija · Calendar'
      : activeBlock.category === 'ANCLA'
        ? 'Tarea Ancla'
        : 'Paso siguiente';

  const badgeClass = isPrep
    ? 'category-badge amber'
    : isFixed
      ? 'category-badge slate'
      : 'category-badge';

  const totalSec = Math.max(60, transition.totalSec || activeBlock.durationMin * 60);
  const remainingSec =
    transition.state === 'T_ZERO' || transition.state === 'T_PLUS_3'
      ? totalSec
      : transition.remainingSec;

  const progress =
    transition.state === 'T_ZERO' || transition.state === 'T_PLUS_3'
      ? 1
      : remainingSec / totalSec;

  const microStepText =
    activeBlock.microStep ||
    (isFixed
      ? 'Revisa tus notas y entra a la cita a la hora prevista'
      : 'Da el primer paso físico de menos de tres minutos');

  return (
    <section className="lane-card" aria-label="Tarjeta activa de carril único">
      <div className="lane-card-header">
        <span className={badgeClass}>
          {isPrep ? <Footprints size={15} /> : null}
          {badgeLabel}
        </span>
        <span className="time-window-pill">
          {formatTimeShort(activeBlock.startIso)} – {formatTimeShort(activeBlock.endIso)}
        </span>
      </div>

      {/* Módulo C: T - 10 min Pre-aviso de cierre */}
      {transition.state === 'T_MINUS_10' && nextBlock ? (
        <div className="soft-banner" role="status">
          Ve cerrando lo que haces; en 10 minutos toca <strong>{nextBlock.title}</strong>.
        </div>
      ) : null}

      {/* Módulo C: T + 3 min Rescate anti-bloqueo */}
      {transition.state === 'T_PLUS_3' ? (
        <div className="soft-banner" role="status">
          ¿Te trabaste para arrancar? Es súper común. Podemos dividirlo en un paso
          diminuto o pausarlo en silencio sin culpa.
        </div>
      ) : null}

      <ProgressRing
        progress={progress}
        label={formatDurationCompact(remainingSec)}
        sublabel={
          transition.state === 'IN_PROGRESS' || transition.state === 'T_MINUS_10'
            ? 'en curso'
            : transition.state === 'T_FIN'
              ? 'bloque cerrado'
              : transition.state === 'PAUSED_SILENT'
                ? 'pausa tranquila'
                : 'listo para empezar'
        }
        amber={isPrep || transition.state === 'T_MINUS_10' || transition.state === 'T_PLUS_3'}
      />

      <h1 className="task-title">{activeBlock.title}</h1>

      {activeBlock.location ? (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 6,
            color: 'var(--text-secondary)',
            fontSize: '0.88rem',
            marginTop: -8,
          }}
        >
          <MapPin size={15} />
          <span>{activeBlock.location}</span>
        </div>
      ) : null}

      {/* En T=0 y T+3 mostramos únicamente el primer_micro_paso físico */}
      <div className={isPrep ? 'micro-step-box amber' : 'micro-step-box'}>
        <div className="micro-step-label">
          {isPrep ? 'Recordatorio de bolsillo' : 'Primer micro-paso (< 3 min)'}
        </div>
        <p className="micro-step-text">{microStepText}</p>
        {activeBlock.pocketChecklist?.length ? (
          <div className="pocket-checklist">
            {activeBlock.pocketChecklist.map((item) => (
              <span key={item} className="pocket-chip">
                {item}
              </span>
            ))}
          </div>
        ) : null}
      </div>

      {/* Acciones de la Máquina de Estados de Transición */}
      <div className="card-actions">
        {(transition.state === 'T_ZERO' || transition.state === 'PAUSED_SILENT') && (
          <div className="card-actions-row">
            <button type="button" className="btn-primary" onClick={onStart}>
              <Play size={18} />
              Iniciar
            </button>
            <button type="button" className="btn-secondary" onClick={onSnooze5Min}>
              <Clock size={18} />
              +5 min
            </button>
          </div>
        )}

        {transition.state === 'T_PLUS_3' && (
          <>
            <button type="button" className="btn-primary" onClick={onBreakDown}>
              <Scissors size={18} />
              Dividir en un paso más pequeño
            </button>
            <div className="card-actions-row">
              <button type="button" className="btn-secondary" onClick={onStart}>
                <Play size={18} />
                Iniciar igual
              </button>
              <button type="button" className="btn-secondary" onClick={onPauseSilent}>
                <PauseCircle size={18} />
                Pausar en silencio
              </button>
            </div>
          </>
        )}

        {(transition.state === 'IN_PROGRESS' || transition.state === 'T_MINUS_10') && (
          <>
            <div className="card-actions-row">
              <button type="button" className="btn-primary" onClick={onComplete}>
                <CheckCircle2 size={18} />
                Terminada
              </button>
              <button
                type="button"
                className="btn-amber-soft"
                onClick={onStartInterruption}
              >
                <ShieldAlert size={18} />
                Interrupción / Imprevisto
              </button>
            </div>
          </>
        )}

        {transition.state === 'T_FIN' && (
          <div className="card-actions-row">
            <button type="button" className="btn-primary" onClick={onComplete}>
              <CheckCircle2 size={18} />
              Terminada
            </button>
            <button type="button" className="btn-secondary" onClick={onNeedMoreTime}>
              <Plus size={18} />
              Necesito más tiempo
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
