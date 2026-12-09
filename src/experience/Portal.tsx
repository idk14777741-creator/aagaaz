import { useEffect, useMemo, useRef } from 'react';
import gsap from 'gsap';
import { useReducedMotion } from '../lib/motion';

interface Props {
  onDone: () => void;
}

/** Deterministic decorative lattice — a QR-inspired artwork, not a real code. */
function buildLattice(size = 17, seed = 19) {
  const cells: { x: number; y: number }[] = [];
  let state = seed;
  const random = () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 2147483648;
  };
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const inFinder =
        (x < 6 && y < 6) || (x >= size - 6 && y < 6) || (x < 6 && y >= size - 6);
      if (inFinder) continue;
      if (random() > 0.48) cells.push({ x, y });
    }
  }
  return { size, cells };
}

function Finder({ x, y }: { x: number; y: number }) {
  return (
    <g>
      <rect x={x + 0.1} y={y + 0.1} width={4.6} height={4.6} fill="none" stroke="currentColor" strokeWidth={0.75} />
      <rect x={x + 1.25} y={y + 1.25} width={2.3} height={2.3} fill="currentColor" />
    </g>
  );
}

/**
 * SCENE A — the QR portal.
 * Shown only for visitors arriving from the physical poster (?via=qr).
 */
export function Portal({ onDone }: Props) {
  const { size, cells } = useMemo(() => buildLattice(), []);
  const stageRef = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();
  const doneRef = useRef(false);

  const finish = () => {
    if (doneRef.current) return;
    doneRef.current = true;
    onDone();
  };

  useEffect(() => {
    if (reduced) return;
    const stage = stageRef.current;
    if (!stage) return;
    const timeline = gsap.timeline({ delay: 2.1 });
    timeline
      .to(stage, {
        scale: 2.4,
        opacity: 0,
        filter: 'blur(8px)',
        duration: 1.3,
        ease: 'power3.in',
      })
      .add(finish);
    return () => {
      timeline.kill();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reduced]);

  return (
    <div className="portal" data-world="gateway">
      <div className="portal__bg" aria-hidden="true" />
      <div className="portal__scrim" aria-hidden="true" />

      <div className="portal__stage" ref={stageRef}>
        <div className="portal__qr">
          <div className="portal__halo" aria-hidden="true" />
          <span className="portal__corner portal__corner--tl" aria-hidden="true" />
          <span className="portal__corner portal__corner--tr" aria-hidden="true" />
          <span className="portal__corner portal__corner--bl" aria-hidden="true" />
          <span className="portal__corner portal__corner--br" aria-hidden="true" />
          <svg
            className="portal__lattice"
            viewBox={`0 0 ${size} ${size}`}
            aria-hidden="true"
            shapeRendering="crispEdges"
          >
            <Finder x={0.1} y={0.1} />
            <Finder x={size - 5} y={0.1} />
            <Finder x={0.1} y={size - 5} />
            {cells.map((cell) => (
              <rect key={`${cell.x}-${cell.y}`} x={cell.x + 0.1} y={cell.y + 0.1} width={0.8} height={0.8} />
            ))}
          </svg>
          <div className="portal__scan" aria-hidden="true" />
        </div>

        <div className="portal__copy">
          <span className="portal__line">Poster recognised</span>
          <span className="portal__word">AAGAAZ</span>
          <span className="portal__line">Entering · 始まり</span>
        </div>
      </div>

      <div className="portal__skip">
        <button type="button" className="btn btn--ghost" onClick={finish}>
          Enter now
        </button>
      </div>
    </div>
  );
}
