import { BatteryLow, Compass, Sparkles } from 'lucide-react';
import { EnergyLevel } from '../types/domain.ts';

interface EnergyCheckInProps {
  onSelect: (level: EnergyLevel) => void;
}

export function EnergyCheckIn({ onSelect }: EnergyCheckInProps) {
  return (
    <section className="lane-card" aria-label="Check-in de energía del día">
      <div className="lane-card-header">
        <span className="category-badge">Inicio tranquilo · 5 seg</span>
      </div>

      <div>
        <h1 className="task-title" style={{ textAlign: 'left', marginBottom: 8 }}>
          ¿Cómo amaneció tu batería hoy?
        </h1>
        <p className="small-hint" style={{ fontSize: '0.94rem' }}>
          Elijo el orden de tu día por ti para que no tengas que decidir nada ahora.
        </p>
      </div>

      <div className="energy-grid">
        <button
          type="button"
          className="energy-option-btn"
          onClick={() => onSelect('FOCO_ALTO')}
        >
          <span className="energy-icon-circle">
            <Sparkles size={22} />
          </span>
          <div>
            <div style={{ fontWeight: 700, fontSize: '1.02rem' }}>Foco alto</div>
            <div className="small-hint">
              Vamos directo a tu tarea ancla en tu mejor bloque.
            </div>
          </div>
        </button>

        <button
          type="button"
          className="energy-option-btn"
          onClick={() => onSelect('NORMAL')}
        >
          <span className="energy-icon-circle">
            <Compass size={22} />
          </span>
          <div>
            <div style={{ fontWeight: 700, fontSize: '1.02rem' }}>Normal</div>
            <div className="small-hint">
              Ritmo estable con colchones de diez minutos entre bloques.
            </div>
          </div>
        </button>

        <button
          type="button"
          className="energy-option-btn"
          onClick={() => onSelect('BATERIA_BAJA')}
        >
          <span className="energy-icon-circle">
            <BatteryLow size={22} />
          </span>
          <div>
            <div style={{ fontWeight: 700, fontSize: '1.02rem' }}>Batería baja</div>
            <div className="small-hint">
              Ignición suave: primero una tarea corta y liviana para tomar impulso.
            </div>
          </div>
        </button>
      </div>
    </section>
  );
}
