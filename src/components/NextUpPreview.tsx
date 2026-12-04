import { ArrowRight } from 'lucide-react';
import { ScheduleBlock } from '../types/domain.ts';
import { formatTimeShort } from '../utils/time.ts';

interface NextUpPreviewProps {
  nextBlock: ScheduleBlock | null;
  saturationReached: boolean;
}

export function NextUpPreview({
  nextBlock,
  saturationReached,
}: NextUpPreviewProps) {
  if (!nextBlock && !saturationReached) return null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {nextBlock ? (
        <div className="next-up-bar" aria-label="Qué viene después">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
            <ArrowRight size={15} />
            Después
          </span>
          <span className="next-up-title">
            {nextBlock.title} · {formatTimeShort(nextBlock.startIso)}
          </span>
        </div>
      ) : null}

      {saturationReached ? (
        <div
          style={{
            textAlign: 'center',
            fontSize: '0.78rem',
            color: 'var(--text-muted)',
            padding: '0 8px',
          }}
        >
          Protegimos tu límite del 80%: lo secundario sobrante pasó en silencio a mañana.
        </div>
      ) : null}
    </div>
  );
}
