import { useEffect, useRef, useState } from 'react';
import type { Content } from '@google/genai';
import {
  ExternalLink,
  Mic,
  MicOff,
  Music,
  Radio,
  Send,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { ToolExecutionCallbacks } from '../ai/tools.ts';
import { focusAudioEngine } from '../services/focusAudioEngine.ts';
import { GeminiLiveVoiceSession } from '../services/geminiLiveClient.ts';
import {
  isSpeechRecognitionSupported,
  runGeminiFlashTurn,
  runLocalCompanionTurn,
  speakWithBargeIn,
  startSpeechRecognition,
  stopSpeakingImmediately,
} from '../services/voiceEngine.ts';
import { AppState, ScheduleBlock, VoiceMessage } from '../types/domain.ts';

interface VoiceCompanionSheetProps {
  open: boolean;
  state: AppState;
  activeBlock: ScheduleBlock | null;
  nextBlock: ScheduleBlock | null;
  systemPrompt: string;
  backendHasGeminiKey: boolean;
  backendHasDirectLive: boolean;
  toolCallbacks: ToolExecutionCallbacks;
  onAppendMessage: (msg: Omit<VoiceMessage, 'id' | 'createdAt'>) => void;
  onLoadLocalMusicFiles?: (
    files: FileList
  ) => Promise<{ ok: boolean; label: string; count: number; error?: string }>;
  onClose: () => void;
}

export function VoiceCompanionSheet({
  open,
  state,
  activeBlock,
  nextBlock,
  systemPrompt,
  backendHasGeminiKey,
  backendHasDirectLive,
  toolCallbacks,
  onAppendMessage,
  onLoadLocalMusicFiles,
  onClose,
}: VoiceCompanionSheetProps) {
  const [statusLabel, setStatusLabel] = useState<string>('Listo para acompañarte');
  const [isListening, setIsListening] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isLiveConnected, setIsLiveConnected] = useState(false);
  const [textInput, setTextInput] = useState('');
  const [interimText, setInterimText] = useState('');

  const liveRef = useRef<GeminiLiveVoiceSession | null>(null);
  const stopRecRef = useRef<(() => void) | null>(null);
  const historyContentsRef = useRef<Content[]>([]);
  const localMusicInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    focusAudioEngine.setDucked(open && (isListening || isSpeaking));
    return () => {
      if (!open) {
        focusAudioEngine.setDucked(false);
      }
    };
  }, [open, isListening, isSpeaking]);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [state.voiceTranscript.length, open]);

  useEffect(() => {
    if (!open) {
      stopRecRef.current?.();
      stopRecRef.current = null;
      liveRef.current?.disconnect();
      liveRef.current = null;
      stopSpeakingImmediately();
      setIsListening(false);
      setIsSpeaking(false);
      setIsLiveConnected(false);
    }
  }, [open]);

  if (!open) return null;

  const hasSessionKey = Boolean(state.settings.sessionGeminiApiKey.trim());
  const canUseGeminiLive =
    state.settings.voiceMode === 'gemini-live' &&
    (backendHasDirectLive || hasSessionKey);

  const canUseGeminiFlash =
    (state.settings.voiceMode === 'gemini-flash' ||
      (state.settings.voiceMode === 'gemini-live' && !canUseGeminiLive)) &&
    (backendHasGeminiKey || hasSessionKey);

  const handleBargeInStop = () => {
    stopSpeakingImmediately();
    liveRef.current?.stopPlaybackQueue();
    setIsSpeaking(false);
  };

  const startStandardRecognition = (prefixStatus?: string) => {
    setIsListening(true);
    setInterimText('');
    setStatusLabel(prefixStatus || 'Te escucho...');
    stopRecRef.current = startSpeechRecognition({
      onInterim: (txt) => setInterimText(txt),
      onFinal: (finalText) => {
        setIsListening(false);
        setInterimText('');
        void processUserTextTurn(finalText);
      },
      onError: (reason) => {
        setIsListening(false);
        setInterimText('');
        setStatusLabel(reason);
      },
      onEnd: () => {
        setIsListening(false);
      },
    });
  };

  const startLiveGeminiAudio = async () => {
    if (liveRef.current) {
      liveRef.current.disconnect();
      liveRef.current = null;
      setIsLiveConnected(false);
      setIsListening(false);
      setStatusLabel('Sesión en vivo pausada');
      return;
    }

    try {
      setStatusLabel('Conectando audio en vivo...');
      let keyOrToken = state.settings.sessionGeminiApiKey.trim();
      let isEphemeral = false;

      if (!keyOrToken && backendHasGeminiKey) {
        const tokenResp = await fetch('/api/voice/ephemeral-token', {
          method: 'POST',
        });
        if (!tokenResp.ok) {
          throw new Error('Modo en vivo directo no disponible; usando dictado estándar');
        }
        const tokenData = (await tokenResp.json()) as { token: string };
        keyOrToken = tokenData.token;
        isEphemeral = true;
      }

      const session = new GeminiLiveVoiceSession();
      liveRef.current = session;

      await session.connect({
        apiKeyOrToken: keyOrToken,
        isEphemeralToken: isEphemeral,
        systemInstruction: systemPrompt,
        toolCallbacks,
        handlers: {
          onStatusChange: (st, detail) => {
            if (st === 'connecting') setStatusLabel('Conectando con Gemini Live...');
            if (st === 'connected') {
              setIsLiveConnected(true);
              setStatusLabel('Conectado en vivo');
            }
            if (st === 'listening') {
              setIsListening(true);
              setIsSpeaking(false);
              setStatusLabel('Escuchando · puedes interrumpir cuando quieras');
            }
            if (st === 'speaking') {
              setIsSpeaking(true);
              setStatusLabel('Hablando · habla encima para interrumpir');
            }
            if (st === 'closed') {
              setIsLiveConnected(false);
              setIsListening(false);
              setIsSpeaking(false);
              setStatusLabel('Conversación cerrada');
            }
            if (st === 'error') {
              setStatusLabel(detail || 'Problema de audio; puedes escribir abajo');
            }
          },
          onUserTranscript: (txt) => {
            onAppendMessage({ role: 'user', text: txt });
          },
          onAssistantTranscript: (txt, tools) => {
            onAppendMessage({
              role: 'assistant',
              text: txt,
              toolActions: tools,
            });
          },
          onInterrupted: () => {
            setIsSpeaking(false);
            setStatusLabel('Interrumpido · te escucho');
          },
        },
      });
    } catch {
      liveRef.current?.disconnect();
      liveRef.current = null;
      setIsLiveConnected(false);
      // Fallback inmediato para que el usuario pueda hablar sin quedarse bloqueado
      if (isSpeechRecognitionSupported()) {
        startStandardRecognition('Te escucho (voz con Gemini 3.8 Flash)...');
      } else {
        setStatusLabel('Usa el campo de texto de abajo');
      }
    }
  };

  const processUserTextTurn = async (rawUserText: string) => {
    const clean = rawUserText.trim();
    if (!clean) return;

    handleBargeInStop();
    onAppendMessage({ role: 'user', text: clean });

    if (isLiveConnected && liveRef.current) {
      liveRef.current.sendTextTurn(clean);
      return;
    }

    setStatusLabel('Pensando contigo...');
    try {
      let result;
      if (canUseGeminiFlash) {
        result = await runGeminiFlashTurn({
          userText: clean,
          systemPrompt,
          toolCallbacks,
          historyContents: historyContentsRef.current,
          sessionApiKey: state.settings.sessionGeminiApiKey,
          hasBackend: backendHasGeminiKey,
        });
        if (result.historyContents) {
          historyContentsRef.current = result.historyContents;
        }
      } else {
        result = await runLocalCompanionTurn({
          userText: clean,
          state,
          activeBlock,
          nextBlock,
          toolCallbacks,
        });
      }

      onAppendMessage({
        role: 'assistant',
        text: result.replyText,
        toolActions: result.toolsExecuted.length ? result.toolsExecuted : undefined,
        actionCard: result.actionCard,
      });

      setStatusLabel('Listo para escucharte');
      speakWithBargeIn(
        result.replyText,
        state.settings.voiceAudioEnabled,
        () => setIsSpeaking(true),
        () => setIsSpeaking(false)
      );
    } catch {
      // Fallback silencioso a compañero local si falla la red
      const fallback = await runLocalCompanionTurn({
        userText: clean,
        state,
        activeBlock,
        nextBlock,
        toolCallbacks,
      });
      onAppendMessage({
        role: 'assistant',
        text: fallback.replyText,
        toolActions: fallback.toolsExecuted.length ? fallback.toolsExecuted : undefined,
        actionCard: fallback.actionCard,
      });
      setStatusLabel('Modo local activo');
      speakWithBargeIn(
        fallback.replyText,
        state.settings.voiceAudioEnabled,
        () => setIsSpeaking(true),
        () => setIsSpeaking(false)
      );
    }
  };

  const toggleTurnVoice = () => {
    // Si está hablando el asistente, tocar el botón hace barge-in inmediato
    if (isSpeaking) {
      handleBargeInStop();
    }

    if (canUseGeminiLive) {
      void startLiveGeminiAudio();
      return;
    }

    if (isListening) {
      stopRecRef.current?.();
      stopRecRef.current = null;
      setIsListening(false);
      setStatusLabel('Listo');
      return;
    }

    startStandardRecognition();
  };

  const modeBadge = canUseGeminiLive
    ? 'Gemini 3.8 Live'
    : canUseGeminiFlash
      ? 'Gemini 3.8 Flash'
      : 'Compañero Local';

  return (
    <div className="sheet-backdrop" role="dialog" aria-modal="true" aria-label="Compañero de Voz">
      <div className="sheet-panel">
        <div className="sheet-header">
          <div>
            <h2 className="sheet-title">Compañero Diario</h2>
            <div className="small-hint">{modeBadge} · {statusLabel}</div>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            {isSpeaking ? (
              <button
                type="button"
                className="icon-chip-btn"
                onClick={handleBargeInStop}
                title="Silenciar voz al instante"
              >
                <VolumeX size={16} />
                Callar
              </button>
            ) : (
              <span className="icon-chip-btn" style={{ cursor: 'default' }}>
                <Volume2 size={15} />
                {state.settings.voiceAudioEnabled ? 'Voz ON' : 'Texto'}
              </span>
            )}
            <button type="button" className="icon-only-btn" onClick={onClose} aria-label="Cerrar">
              <X size={20} />
            </button>
          </div>
        </div>

        <div className="voice-messages">
          {state.voiceTranscript.map((m) => (
            <div key={m.id} className={`voice-bubble ${m.role}`}>
              <div>{m.text}</div>
              {m.actionCard ? (
                <div className="voice-action-card">
                  {m.actionCard.allowLocalMusicPicker && onLoadLocalMusicFiles ? (
                    <button
                      type="button"
                      className="btn-secondary voice-action-btn"
                      onClick={() => localMusicInputRef.current?.click()}
                    >
                      <Music size={16} />
                      Elegir audio del teléfono
                    </button>
                  ) : null}
                  {m.actionCard.primaryUrl ? (
                    <a
                      href={m.actionCard.primaryUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="btn-primary voice-action-btn"
                    >
                      <ExternalLink size={16} />
                      {m.actionCard.primaryLabel}
                    </a>
                  ) : null}
                  {m.actionCard.secondaryUrl && m.actionCard.secondaryLabel ? (
                    <a
                      href={m.actionCard.secondaryUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="btn-secondary voice-action-btn"
                    >
                      <ExternalLink size={16} />
                      {m.actionCard.secondaryLabel}
                    </a>
                  ) : null}
                </div>
              ) : null}
              {m.toolActions?.length ? (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {m.toolActions.map((t) => (
                    <span key={t} className="tool-tag">
                      Acción: {t}
                    </span>
                  ))}
                </div>
              ) : null}
            </div>
          ))}
          <input
            ref={localMusicInputRef}
            type="file"
            accept="audio/*"
            multiple
            style={{ display: 'none' }}
            onChange={(e) => {
              const files = e.target.files;
              if (!files || files.length === 0 || !onLoadLocalMusicFiles) return;
              void onLoadLocalMusicFiles(files).then((res) => {
                onAppendMessage({
                  role: 'assistant',
                  text: res.ok
                    ? `Reproduciendo ${res.label} desde tu teléfono.`
                    : res.error || 'No se pudo cargar ese audio.',
                });
              });
              e.target.value = '';
            }}
          />
          {interimText ? (
            <div className="voice-bubble user" style={{ opacity: 0.72 }}>
              {interimText}
            </div>
          ) : null}
          <div ref={messagesEndRef} />
        </div>

        <button
          type="button"
          className={
            isListening || isLiveConnected
              ? 'btn-amber-soft pulse-mic'
              : 'btn-primary'
          }
          style={{ width: '100%', minHeight: 58 }}
          onClick={toggleTurnVoice}
          disabled={!canUseGeminiLive && !isSpeechRecognitionSupported()}
        >
          {isLiveConnected ? (
            <>
              <Radio size={20} />
              En vivo · Toca para desconectar
            </>
          ) : isListening ? (
            <>
              <MicOff size={20} />
              Escuchando... toca para parar
            </>
          ) : (
            <>
              <Mic size={20} />
              {canUseGeminiLive
                ? 'Iniciar conversación de voz en vivo'
                : isSpeechRecognitionSupported()
                  ? isSpeaking
                    ? 'Interrumpir y hablar'
                    : 'Tocar para hablar'
                  : 'Usa el campo de texto abajo'}
            </>
          )}
        </button>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            const val = textInput;
            setTextInput('');
            void processUserTextTurn(val);
          }}
          style={{ display: 'flex', gap: 8 }}
        >
          <input
            type="text"
            className="field-input"
            placeholder="O escríbele aquí (ej. Me atrasé, qué sigue)..."
            value={textInput}
            onChange={(e) => setTextInput(e.target.value)}
          />
          <button
            type="submit"
            className="btn-secondary"
            style={{ minWidth: 52, padding: '0 14px' }}
            aria-label="Enviar mensaje"
          >
            <Send size={18} />
          </button>
        </form>
      </div>
    </div>
  );
}
