import { useEffect, useRef, useState } from 'react';
import { renderPreview, type InvitationData } from '../lib/invitation/render';

interface Props {
  data: InvitationData;
  className?: string;
}

/**
 * Displays the real invitation artwork (the same renderer used for downloads)
 * so the preview can never drift from the file a student keeps.
 */
export function InvitationCanvas({ data, className }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setStatus('loading');
    const canvas = canvasRef.current;
    if (!canvas) return;

    renderPreview(data, canvas, 1.6)
      .then(() => {
        if (!cancelled) setStatus('ready');
      })
      .catch(() => {
        if (!cancelled) setStatus('error');
      });

    return () => {
      cancelled = true;
    };
  }, [data, attempt]);

  return (
    <div className={`invite ${className ?? ''}`.trim()}>
      <canvas
        ref={canvasRef}
        className="invite__canvas"
        role="img"
        aria-label={`AAGAAZ invitation artwork for ${data.name}, ${data.theme === 'midnight' ? 'Midnight Run' : 'Sakura'}`}
      />
      {status === 'loading' && (
        <div className="invite__overlay" aria-live="polite">
          <span>Composing your invitation</span>
          <span className="spinner" />
        </div>
      )}
      {status === 'error' && (
        <div className="invite__overlay" aria-live="assertive">
          <span>The artwork could not be drawn on this device.</span>
          <button type="button" className="btn btn--sm" onClick={() => setAttempt((n) => n + 1)}>
            Try again
          </button>
        </div>
      )}
    </div>
  );
}
