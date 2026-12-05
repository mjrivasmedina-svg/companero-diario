import { useState } from 'react';
import {
  Calendar,
  Music,
  Pause,
  Play,
  Settings,
  Square,
  StickyNote,
} from 'lucide-react';
import { BottomActionDock } from './components/BottomActionDock.tsx';
import { BrainDumpSheet } from './components/BrainDumpSheet.tsx';
import { EnergyCheckIn } from './components/EnergyCheckIn.tsx';
import { NextUpPreview } from './components/NextUpPreview.tsx';
import { SettingsSheet } from './components/SettingsSheet.tsx';
import { SingleLaneCard } from './components/SingleLaneCard.tsx';
import { VoiceCompanionSheet } from './components/VoiceCompanionSheet.tsx';
import { useCompaneroStore } from './hooks/useCompaneroStore.ts';

export function App() {
  const store = useCompaneroStore();
  const [brainDumpOpen, setBrainDumpOpen] = useState(false);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const { state, activeBlock, nextBlock, musicState } = store;

  const musicRemainingLabel =
    musicState.remainingSeconds !== null && musicState.remainingSeconds > 0
      ? ` · ${Math.floor(musicState.remainingSeconds / 60)}:${String(
          musicState.remainingSeconds % 60
        ).padStart(2, '0')}`
      : '';

  const hiddenTrayTasks = state.tasks.filter((t) => t.estado === 'BANDEJA');
  const tomorrowTasks = state.tasks.filter(
    (t) => t.estado === 'MANANA' || t.estado === 'MOVIDA_MANANA'
  );

  const energyPillLabel =
    state.energyLevel === 'FOCO_ALTO'
      ? 'Foco alto'
      : state.energyLevel === 'BATERIA_BAJA'
        ? 'Batería baja'
        : state.energyLevel === 'NORMAL'
          ? 'Ritmo normal'
          : 'Check-in';

  return (
    <div className="app-shell">
      <header className="top-bar">
        <div className="brand-pill">
          <span className="brand-dot" aria-hidden="true" />
          <span>Compañero Diario</span>
        </div>

        <div className="top-actions">
          {state.energyLevel ? (
            <button
              type="button"
              className="icon-chip-btn"
              onClick={() => store.chooseEnergyLevel(
                state.energyLevel === 'FOCO_ALTO'
                  ? 'NORMAL'
                  : state.energyLevel === 'NORMAL'
                    ? 'BATERIA_BAJA'
                    : 'FOCO_ALTO'
              )}
              title="Cambiar energía actual"
            >
              {energyPillLabel}
            </button>
          ) : null}

          <button
            type="button"
            className="icon-only-btn"
            onClick={() => void store.syncCalendar(false)}
            aria-label="Sincronizar calendario"
            title="Sincronizar Google Calendar"
          >
            <Calendar size={18} />
          </button>

          <button
            type="button"
            className="icon-only-btn"
            onClick={() => setSettingsOpen(true)}
            aria-label="Abrir ajustes"
            title="Ajustes y memoria adaptativa"
          >
            <Settings size={18} />
          </button>
        </div>
      </header>

      {/* Nota informativa discreta para eventos todo el día / transparentes (no bloquean horas) */}
      {state.infoNotes.length > 0 ? (
        <div className="info-strip" aria-label="Notas informativas del día">
          <StickyNote size={14} style={{ flexShrink: 0 }} />
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {state.infoNotes.map((n) => `${n.title} (${n.timeLabel})`).join(' · ')}
          </span>
        </div>
      ) : null}

      {musicState.active ? (
        <div className="music-strip" role="region" aria-label="Música de enfoque activa">
          <div className="music-strip-meta">
            <Music size={15} style={{ flexShrink: 0 }} />
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {musicState.trackLabel}
              {musicRemainingLabel}
            </span>
          </div>
          <div className="music-strip-controls">
            <button
              type="button"
              className="music-mini-btn"
              onClick={store.togglePauseMusic}
              aria-label={
                musicState.status === 'playing' ? 'Pausar música' : 'Reanudar música'
              }
              title={
                musicState.status === 'playing' ? 'Pausar música' : 'Reanudar música'
              }
            >
              {musicState.status === 'playing' ? <Pause size={14} /> : <Play size={14} />}
            </button>
            <button
              type="button"
              className="music-mini-btn"
              onClick={store.stopMusic}
              aria-label="Detener música"
              title="Detener música"
            >
              <Square size={13} />
            </button>
          </div>
        </div>
      ) : null}

      <main className="main-lane">
        {!state.energyLevel ? (
          <EnergyCheckIn onSelect={store.chooseEnergyLevel} />
        ) : (
          <>
            <SingleLaneCard
              activeBlock={activeBlock}
              nextBlock={nextBlock}
              transition={state.transition}
              interruption={state.interruption}
              nowTick={store.nowTick}
              completedTodayCount={state.completedTodayCount}
              completedTitlesToday={state.completedTitlesToday}
              onStart={store.handleStartActive}
              onSnooze5Min={store.handleSnooze5Min}
              onBreakDown={() => void store.handleBreakDownStep()}
              onPauseSilent={store.handlePauseSilent}
              onComplete={store.handleCompleteActive}
              onNeedMoreTime={store.handleNeedMoreTime}
              onStartInterruption={() => store.handleStartInterruption()}
              onEndInterruption={store.handleEndInterruption}
              onOpenBrainDump={() => setBrainDumpOpen(true)}
            />

            <NextUpPreview
              nextBlock={nextBlock}
              saturationReached={state.saturationReached}
            />
          </>
        )}

        {store.toastMessage ? (
          <div className="soft-banner" role="status" style={{ textAlign: 'center' }}>
            {store.toastMessage}
          </div>
        ) : null}
      </main>

      <BottomActionDock
        hiddenTrayCount={hiddenTrayTasks.length}
        onOpenVoice={() => setVoiceOpen(true)}
        onOpenBrainDump={() => setBrainDumpOpen(true)}
      />

      <BrainDumpSheet
        open={brainDumpOpen}
        trayTasks={hiddenTrayTasks}
        tomorrowTasks={tomorrowTasks}
        onClose={() => setBrainDumpOpen(false)}
        onSubmit={(txt) => store.submitBrainDump(txt)}
        onIncludeTrayInToday={store.includeHiddenTrayInToday}
      />

      <VoiceCompanionSheet
        open={voiceOpen}
        state={state}
        activeBlock={activeBlock}
        nextBlock={nextBlock}
        systemPrompt={store.voiceSystemPrompt}
        backendHasGeminiKey={store.backendHasGeminiKey}
        backendHasDirectLive={store.backendHasDirectLive}
        toolCallbacks={store.toolCallbacks}
        onAppendMessage={store.appendVoiceMessage}
        onLoadLocalMusicFiles={store.loadLocalMusicFiles}
        onClose={() => setVoiceOpen(false)}
      />

      <SettingsSheet
        open={settingsOpen}
        state={state}
        backendAvailable={store.backendAvailable}
        backendHasGeminiKey={store.backendHasGeminiKey}
        backendHasDirectLive={store.backendHasDirectLive}
        backendHasCalendarIcs={store.backendHasCalendarIcs}
        calendarSource={store.calendarSource}
        calendarSyncing={store.calendarSyncing}
        calendarError={store.calendarError}
        onClose={() => setSettingsOpen(false)}
        onUpdateSettings={store.updateSettings}
        onUpdateMemory={store.updateMemory}
        onSyncCalendar={store.syncCalendar}
        onSimulateTransition={store.simulateTransition}
        onResetDay={store.resetAllDemo}
      />
    </div>
  );
}

export default App;
