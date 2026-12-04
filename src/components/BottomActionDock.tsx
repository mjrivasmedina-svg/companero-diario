import { Mic, Plus } from 'lucide-react';

interface BottomActionDockProps {
  hiddenTrayCount: number;
  onOpenVoice: () => void;
  onOpenBrainDump: () => void;
}

export function BottomActionDock({
  hiddenTrayCount,
  onOpenVoice,
  onOpenBrainDump,
}: BottomActionDockProps) {
  return (
    <nav className="bottom-dock" aria-label="Acciones principales a una mano">
      <div className="bottom-dock-inner">
        <button
          type="button"
          className="dock-voice-btn"
          onClick={onOpenVoice}
        >
          <Mic size={22} />
          <span>Hablar con Compañero</span>
        </button>

        <button
          type="button"
          className="dock-dump-btn"
          onClick={onOpenBrainDump}
          title="Vaciar idea rápida sin interrumpir"
        >
          <Plus size={20} />
          <span>Idea{hiddenTrayCount > 0 ? ` (${hiddenTrayCount})` : ''}</span>
        </button>
      </div>
    </nav>
  );
}
