import { useEffect, useRef, useState } from 'react';
import { CalendarPlus, Mic, MicOff, Send, Sparkles, X } from 'lucide-react';
import {
  isSpeechRecognitionSupported,
  startSpeechRecognition,
} from '../services/voiceEngine.ts';
import { Task } from '../types/domain.ts';

interface BrainDumpSheetProps {
  open: boolean;
  trayTasks: Task[];
  tomorrowTasks: Task[];
  onClose: () => void;
  onSubmit: (text: string) => Promise<{ addedTitles: string[]; summary: string }>;
  onIncludeTrayInToday: () => void;
}

export function BrainDumpSheet({
  open,
  trayTasks,
  tomorrowTasks,
  onClose,
  onSubmit,
  onIncludeTrayInToday,
}: BrainDumpSheetProps) {
  const [text, setText] = useState('');
  const [listening, setListening] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [showHiddenTray, setShowHiddenTray] = useState(false);
  const stopRecRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (!open) {
      stopRecRef.current?.();
      stopRecRef.current = null;
      setListening(false);
      setFeedback(null);
    }
  }, [open]);

  if (!open) return null;

  const handleVoiceCapture = () => {
    if (listening) {
      stopRecRef.current?.();
      stopRecRef.current = null;
      setListening(false);
      return;
    }
    setFeedback(null);
    setListening(true);
    stopRecRef.current = startSpeechRecognition({
      onInterim: (interim) => setText(interim),
      onFinal: async (finalText) => {
        setListening(false);
        setText(finalText);
        setSaving(true);
        const res = await onSubmit(finalText);
        setSaving(false);
        setText('');
        setFeedback(res.summary);
      },
      onError: (err) => {
        setListening(false);
        setFeedback(err);
      },
      onEnd: () => setListening(false),
    });
  };

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!text.trim() || saving) return;
    setSaving(true);
    const res = await onSubmit(text);
    setSaving(false);
    setText('');
    setFeedback(res.summary);
  };

  return (
    <div className="sheet-backdrop" role="dialog" aria-modal="true" aria-label="Bandeja de captura rápida">
      <div className="sheet-panel">
        <div className="sheet-header">
          <h2 className="sheet-title">Vaciar idea rápida</h2>
          <button type="button" className="icon-only-btn" onClick={onClose} aria-label="Cerrar">
            <X size={20} />
          </button>
        </div>

        <p className="small-hint">
          Dilo o escríbelo mezclado si quieres. Todo cae en tu bandeja oculta para no
          romper lo que estás haciendo ahora.
        </p>

        {/* Acción primaria: Micrófono */}
        <button
          type="button"
          className={listening ? 'btn-amber-soft pulse-mic' : 'btn-primary'}
          style={{ width: '100%', minHeight: 58 }}
          onClick={handleVoiceCapture}
          disabled={!isSpeechRecognitionSupported() && !listening}
        >
          {listening ? <MicOff size={20} /> : <Mic size={20} />}
          {listening
            ? 'Escuchando... toca para detener'
            : isSpeechRecognitionSupported()
              ? 'Dictar en 3 segundos'
              : 'Dictado no disponible en este navegador'}
        </button>

        {/* Acción secundaria: Teclado rápido */}
        <form onSubmit={handleFormSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <textarea
            className="field-textarea"
            placeholder="Ej: Pagar la luz, llamar al dentista y mañana enviar el contrato..."
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <button
            type="submit"
            className="btn-secondary"
            disabled={!text.trim() || saving}
            style={{ width: '100%' }}
          >
            <Send size={17} />
            {saving ? 'Separando ideas...' : 'Guardar en bandeja oculta'}
          </button>
        </form>

        {feedback ? (
          <div className="soft-banner" role="status">
            {feedback}
          </div>
        ) : null}

        {/* Acceso discreto a la bandeja oculta y mañana */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 4 }}>
          <button
            type="button"
            className="icon-chip-btn"
            onClick={() => setShowHiddenTray((v) => !v)}
          >
            {showHiddenTray
              ? 'Ocultar bandeja'
              : `Ver bandeja oculta (${trayTasks.length}) y mañana (${tomorrowTasks.length})`}
          </button>

          {trayTasks.length > 0 ? (
            <button
              type="button"
              className="icon-chip-btn"
              onClick={() => {
                onIncludeTrayInToday();
                onClose();
              }}
            >
              <CalendarPlus size={15} />
              Ordenar en hoy
            </button>
          ) : null}
        </div>

        {showHiddenTray ? (
          <div className="section-card">
            <div style={{ fontWeight: 700, fontSize: '0.9rem' }}>
              Bandeja oculta ({trayTasks.length})
            </div>
            {trayTasks.length === 0 ? (
              <p className="small-hint">Tu bandeja está vacía.</p>
            ) : (
              trayTasks.map((t) => (
                <div
                  key={t.id}
                  style={{
                    padding: '8px 0',
                    borderBottom: '1px solid var(--border-subtle)',
                  }}
                >
                  <div style={{ fontWeight: 600, fontSize: '0.92rem' }}>{t.titulo}</div>
                  <div className="small-hint">
                    Micro-paso: {t.primer_micro_paso} · {t.duracion_estimada_min} min
                  </div>
                </div>
              ))
            )}

            <div style={{ fontWeight: 700, fontSize: '0.9rem', marginTop: 6 }}>
              Pasadas con calma a mañana ({tomorrowTasks.length})
            </div>
            {tomorrowTasks.length === 0 ? (
              <p className="small-hint">Nada pendiente para mañana aún.</p>
            ) : (
              tomorrowTasks.map((t) => (
                <div
                  key={t.id}
                  style={{
                    padding: '6px 0',
                    borderBottom: '1px solid var(--border-subtle)',
                    fontSize: '0.88rem',
                    color: 'var(--text-secondary)',
                  }}
                >
                  <Sparkles size={13} style={{ marginRight: 6, verticalAlign: 'middle' }} />
                  {t.titulo}
                </div>
              ))
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
}
