import { useState } from 'react';
import { Calendar, Cpu, RefreshCw, RotateCcw, Sparkles, X } from 'lucide-react';
import { formatDeviationForPrompt } from '../engine/adaptiveMemory.ts';
import { AppSettings, AppState, VoiceEngineMode } from '../types/domain.ts';

interface SettingsSheetProps {
  open: boolean;
  state: AppState;
  backendAvailable: boolean;
  backendHasGeminiKey: boolean;
  backendHasDirectLive: boolean;
  backendHasCalendarIcs: boolean;
  calendarSource: 'ics' | 'oauth' | 'demo' | 'none';
  calendarSyncing: boolean;
  calendarError: string | null;
  onClose: () => void;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onUpdateMemory: (patch: Partial<AppState['memory']>) => void;
  onSyncCalendar: (
    interactive: boolean,
    overrideUseDemo?: boolean,
    overrideUseIcs?: boolean
  ) => Promise<string>;
  onSimulateTransition: (
    target: 'T_MINUS_10' | 'T_ZERO' | 'T_PLUS_3' | 'T_FIN'
  ) => void;
  onResetDay: () => void;
}

export function SettingsSheet({
  open,
  state,
  backendAvailable,
  backendHasGeminiKey,
  backendHasDirectLive,
  backendHasCalendarIcs,
  calendarSource,
  calendarSyncing,
  calendarError,
  onClose,
  onUpdateSettings,
  onUpdateMemory,
  onSyncCalendar,
  onSimulateTransition,
  onResetDay,
}: SettingsSheetProps) {
  const [showOAuthAdvanced, setShowOAuthAdvanced] = useState(false);

  if (!open) return null;

  const { settings, memory } = state;

  return (
    <div className="sheet-backdrop" role="dialog" aria-modal="true" aria-label="Ajustes y Memoria Adaptativa">
      <div className="sheet-panel">
        <div className="sheet-header">
          <h2 className="sheet-title">Ajustes tranquilos</h2>
          <button type="button" className="icon-only-btn" onClick={onClose} aria-label="Cerrar">
            <X size={20} />
          </button>
        </div>

        {/* Google Calendar */}
        <div className="section-card">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700 }}>
              <Calendar size={18} />
              <span>Google Calendar (solo lectura)</span>
            </div>
            {backendHasCalendarIcs && !settings.useDemoCalendar ? (
              <span className="category-badge">iCal activo</span>
            ) : null}
          </div>

          {backendHasCalendarIcs ? (
            <p className="small-hint">
              Sincronizado automáticamente vía tu enlace secreto iCal (<code>.ics</code>)
              sin caducidad de sesión.
            </p>
          ) : (
            <p className="small-hint">
              Para sincronizar automáticamente sin iniciar sesión cada hora, agrega la
              variable privada <code>GOOGLE_CALENDAR_ICS_URL</code> (scope Functions) en
              Netlify y re-despliega.
            </p>
          )}

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn-primary"
              style={{ flex: 1, minHeight: 46 }}
              onClick={() =>
                void onSyncCalendar(
                  !backendHasCalendarIcs && Boolean(settings.googleClientId.trim()),
                  false,
                  backendHasCalendarIcs
                )
              }
              disabled={calendarSyncing}
            >
              <RefreshCw size={16} />
              {calendarSyncing
                ? 'Sincronizando...'
                : backendHasCalendarIcs
                  ? 'Sincronizar ahora'
                  : 'Conectar Google Calendar'}
            </button>

            <button
              type="button"
              className="btn-secondary"
              style={{ minHeight: 46 }}
              onClick={() => {
                const nextDemo = !settings.useDemoCalendar;
                onUpdateSettings({ useDemoCalendar: nextDemo });
                void onSyncCalendar(false, nextDemo, nextDemo ? false : backendHasCalendarIcs);
              }}
            >
              {settings.useDemoCalendar ? 'Demo: ON' : 'Demo: OFF'}
            </button>
          </div>

          <button
            type="button"
            className="icon-chip-btn"
            style={{ alignSelf: 'flex-start' }}
            onClick={() => setShowOAuthAdvanced((v) => !v)}
          >
            {showOAuthAdvanced ? 'Ocultar opción OAuth 2.0' : 'Opción avanzada: OAuth 2.0'}
          </button>

          {showOAuthAdvanced ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <label className="small-hint" htmlFor="gcal-client-id">
                Client ID de Google OAuth 2.0 (scope: calendar.readonly)
              </label>
              <input
                id="gcal-client-id"
                type="text"
                className="field-input"
                placeholder="123456-abc.apps.googleusercontent.com"
                value={settings.googleClientId}
                onChange={(e) => onUpdateSettings({ googleClientId: e.target.value })}
              />
              <button
                type="button"
                className="btn-secondary"
                style={{ minHeight: 42 }}
                onClick={() => void onSyncCalendar(true)}
                disabled={calendarSyncing}
              >
                Iniciar sesión con OAuth 2.0
              </button>
            </div>
          ) : null}

          {calendarError ? (
            <p className="small-hint" style={{ color: 'var(--accent-amber-deep)' }}>
              {calendarError}
            </p>
          ) : (
            <p className="small-hint">
              {calendarSource === 'ics'
                ? 'Fuente activa: enlace secreto iCal (.ics).'
                : calendarSource === 'oauth'
                  ? 'Conectado a tu cuenta real vía OAuth.'
                  : settings.useDemoCalendar
                    ? 'Usando eventos demo locales (incluye cita médica con traslado de 35 min y notas discretas).'
                    : 'Sin eventos cargados.'}
            </p>
          )}
        </div>

        {/* Motor de Voz IA */}
        <div className="section-card">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700 }}>
            <Cpu size={18} />
            <span>Compañero de Voz IA</span>
          </div>

          <p className="small-hint">
            Servidor: {backendAvailable ? 'Activo' : 'No detectado'} · Gemini:{' '}
            {backendHasGeminiKey
              ? backendHasDirectLive
                ? 'Live + Flash activos'
                : 'Gemini 3.8 Flash activo (AI Gateway)'
              : 'Sin clave de servidor'}
          </p>

          <select
            className="field-input"
            value={settings.voiceMode}
            onChange={(e) =>
              onUpdateSettings({ voiceMode: e.target.value as VoiceEngineMode })
            }
          >
            <option value="gemini-flash">Gemini 3.8 Flash + Voz navegador (Recomendado)</option>
            <option value="local">Modo Local Offline (Web Speech + NLP)</option>
            <option value="gemini-live">
              Gemini 3.8 Live (requiere clave API directa en sesión)
            </option>
          </select>

          {!backendHasGeminiKey || settings.voiceMode === 'gemini-live' ? (
            <div>
              <label className="small-hint" htmlFor="session-gemini-key">
                Clave Gemini opcional (solo en memoria de esta sesión, nunca se guarda en disco):
              </label>
              <input
                id="session-gemini-key"
                type="password"
                className="field-input"
                style={{ marginTop: 6 }}
                placeholder="AIza..."
                value={settings.sessionGeminiApiKey}
                onChange={(e) =>
                  onUpdateSettings({ sessionGeminiApiKey: e.target.value })
                }
              />
            </div>
          ) : null}

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <button
              type="button"
              className="btn-secondary"
              style={{ minHeight: 44 }}
              onClick={() =>
                onUpdateSettings({ voiceAudioEnabled: !settings.voiceAudioEnabled })
              }
            >
              Voz hablada: {settings.voiceAudioEnabled ? 'Sí' : 'Silencio'}
            </button>
            <button
              type="button"
              className="btn-secondary"
              style={{ minHeight: 44 }}
              onClick={() =>
                onUpdateMemory({
                  preferencia_longitud:
                    memory.preferencia_longitud === 'Ultra breve'
                      ? 'Conversacional'
                      : 'Ultra breve',
                })
              }
            >
              Estilo: {memory.preferencia_longitud}
            </button>
          </div>
        </div>

        {/* Memoria Adaptativa y Horario */}
        <div className="section-card">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700 }}>
            <Sparkles size={18} />
            <span>Memoria Adaptativa (aprendizaje diario)</span>
          </div>
          <div className="small-hint">
            Foco pico real: <strong>{memory.horas_pico_usuario}</strong>
          </div>
          <div className="small-hint">
            Corrección ceguera temporal: <strong>×{memory.factor_desviacion.toFixed(2)}</strong> (
            {formatDeviationForPrompt(memory.factor_desviacion)})
          </div>
          <div className="small-hint">
            Tareas con mayor fricción:{' '}
            <strong>
              {memory.tareas_postergadas_frecuentes.length > 0
                ? memory.tareas_postergadas_frecuentes.join(', ')
                : 'Ninguna aún'}
            </strong>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <div>
              <label className="small-hint" htmlFor="start-hour">Inicio del día</label>
              <input
                id="start-hour"
                type="time"
                className="field-input"
                value={memory.hora_inicio_dia}
                onChange={(e) => onUpdateMemory({ hora_inicio_dia: e.target.value })}
              />
            </div>
            <div>
              <label className="small-hint" htmlFor="rest-hour">Límite descanso</label>
              <input
                id="rest-hour"
                type="time"
                className="field-input"
                value={memory.hora_limite_descanso}
                onChange={(e) => onUpdateMemory({ hora_limite_descanso: e.target.value })}
              />
            </div>
          </div>
        </div>

        {/* Simulador rápido de estados de transición (Módulo C) */}
        <div className="section-card">
          <div style={{ fontWeight: 700, fontSize: '0.92rem' }}>
            Probar máquina de estados de transición
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <button
              type="button"
              className="btn-secondary"
              style={{ minHeight: 42, fontSize: '0.84rem' }}
              onClick={() => {
                onSimulateTransition('T_MINUS_10');
                onClose();
              }}
            >
              Simular T - 10 min
            </button>
            <button
              type="button"
              className="btn-secondary"
              style={{ minHeight: 42, fontSize: '0.84rem' }}
              onClick={() => {
                onSimulateTransition('T_ZERO');
                onClose();
              }}
            >
              Simular T = 0 min
            </button>
            <button
              type="button"
              className="btn-secondary"
              style={{ minHeight: 42, fontSize: '0.84rem' }}
              onClick={() => {
                onSimulateTransition('T_PLUS_3');
                onClose();
              }}
            >
              Simular T + 3 rescate
            </button>
            <button
              type="button"
              className="btn-secondary"
              style={{ minHeight: 42, fontSize: '0.84rem' }}
              onClick={() => {
                onSimulateTransition('T_FIN');
                onClose();
              }}
            >
              Simular T_fin cierre
            </button>
          </div>
        </div>

        <button
          type="button"
          className="btn-secondary"
          onClick={() => {
            onResetDay();
            onClose();
          }}
        >
          <RotateCcw size={17} />
          Reiniciar día de ejemplo
        </button>
      </div>
    </div>
  );
}
