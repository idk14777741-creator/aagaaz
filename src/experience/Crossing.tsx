import { useCallback, useEffect, useRef, useState } from 'react';
import gsap from 'gsap';
import { THEMES, THEME_ORDER, type ThemeId } from '../../shared/event-config';
import { useConfig } from '../lib/config';
import { useReducedMotion } from '../lib/motion';
import { Atmosphere } from '../components/Atmosphere';
import { SceneChrome } from '../components/Chrome';

/* ────────────────────────────────────────────────────────────────
   Scene 02 — The crossing.

   Two environments arrive at one boundary. On a wide screen they share the
   viewport, split at a seam that leans toward whichever world the pointer
   favours; a torii stands in the seam as the gate between them. On a phone the
   same two worlds become a swipe deck — one at a time, never a squeezed split.
   Both paths lead to the same registration.

   The seam is deliberately restrained: it moves inside 46–54 % of the stage,
   with a dead zone at the centre so small pointer movements do not jitter, and
   the gate drifts by at most ~14 px. It reads as architecture, not a draggable
   divider.
   ──────────────────────────────────────────────────────────────── */

const DESKTOP_QUERY = '(min-width: 900px)';
const HEADLINE = 'Every beginning has a direction.';

/** Half-width of the seam's travel: 0.04 → 46 % … 54 %. */
const SEAM_RANGE = 0.04;
/** Pointer positions within this fraction of centre snap to the centre. */
const DEAD_ZONE = 0.06;
/** Gate drift, in px, across the full travel. */
const GATE_TRAVEL = 14;

function useDesktop() {
  const [desktop, setDesktop] = useState(() =>
    typeof window === 'undefined' ? true : window.matchMedia(DESKTOP_QUERY).matches,
  );

  useEffect(() => {
    const media = window.matchMedia(DESKTOP_QUERY);
    const onChange = () => setDesktop(media.matches);
    onChange();
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);

  return desktop;
}

/** The AAGAAZ gate, drawn as a front elevation and standing in the seam. */
function Torii() {
  return (
    <svg
      className="crossing__gate"
      viewBox="0 0 320 264"
      preserveAspectRatio="xMidYMax meet"
      aria-hidden="true"
      focusable="false"
    >
      <g>
        <path d="M2 24 C 84 36, 236 36, 318 24 L 314 46 C 236 56, 84 56, 6 46 Z" />
        <path d="M26 54 H294 V68 H26 Z" />
        <path d="M150 68 H170 V120 H150 Z" />
        <path d="M44 120 H276 V134 H44 Z" />
        <path d="M100 68 H120 L115 248 H86 Z" />
        <path d="M200 68 H220 L234 248 H205 Z" />
        <path d="M80 248 H123 V262 H80 Z" />
        <path d="M197 248 H240 V262 H197 Z" />
      </g>
    </svg>
  );
}

interface CrossingProps {
  onSelect: (theme: ThemeId) => void;
  onFind: () => void;
  onBack: () => void;
}

export function Crossing({ onSelect, onFind, onBack }: CrossingProps) {
  const config = useConfig();
  const desktop = useDesktop();
  const reduced = useReducedMotion();
  const available = THEME_ORDER.filter((id) => config.themeAvailability[id]);

  if (available.length === 0) {
    return (
      <section className="crossing crossing--closed" aria-labelledby="crossing-title">
        <SceneChrome onFind={onFind} />
        <div className="crossing__shut">
          <span className="kicker">Scene 02 — The crossing</span>
          <h1 id="crossing-title">Both paths are closed.</h1>
          <p>
            The organizers have paused world selection for now. If you already registered, your
            invitation is still waiting for you.
          </p>
          <button type="button" className="link" onClick={onBack}>
            ← Back to the opening
          </button>
        </div>
      </section>
    );
  }

  // A single open world (or a phone) uses one environment at a time.
  if (!desktop || available.length < 2) {
    return (
      <Deck items={available} onSelect={onSelect} onFind={onFind} reduced={reduced} wide={desktop} />
    );
  }

  return <Split items={available} onSelect={onSelect} onFind={onFind} onBack={onBack} reduced={reduced} />;
}

/* ── Wide screens · two worlds, one seam ────────────────────── */

function Split({
  items,
  onSelect,
  onFind,
  onBack,
  reduced,
}: {
  items: ThemeId[];
  onSelect: (theme: ThemeId) => void;
  onFind: () => void;
  onBack: () => void;
  reduced: boolean;
}) {
  const stageRef = useRef<HTMLDivElement>(null);
  const focus = useRef(0.5);
  const target = useRef(0.5);
  const frame = useRef<number | null>(null);
  const timeline = useRef<gsap.core.Timeline | null>(null);
  const arrival = useRef<gsap.core.Timeline | null>(null);
  const busy = useRef(false);

  /** Writes the whole light state: seam position, emphasis, gate drift, zoom. */
  const paint = useCallback((value: number) => {
    const stage = stageRef.current;
    if (!stage) return;
    // −1 … 1 across the allowed travel.
    const progress = Math.max(-1, Math.min(1, (value - 0.5) / SEAM_RANGE));
    const sak = 1 - 0.3 * Math.max(0, progress);
    const mid = 1 - 0.3 * Math.max(0, -progress);
    stage.style.setProperty('--cut', `${(value * 100).toFixed(4)}%`);
    stage.style.setProperty('--sak', sak.toFixed(4));
    stage.style.setProperty('--mid', mid.toFixed(4));
    stage.style.setProperty('--lum-sak', (0.8 + 0.2 * sak).toFixed(4));
    stage.style.setProperty('--lum-mid', (0.8 + 0.2 * mid).toFixed(4));
    stage.style.setProperty('--zoom-sak', (1.045 + (1 - progress) * 0.012).toFixed(4));
    stage.style.setProperty('--zoom-mid', (1.045 + (1 + progress) * 0.012).toFixed(4));
    stage.style.setProperty('--gate-shift', `${(progress * GATE_TRAVEL).toFixed(2)}px`);
    stage.style.setProperty('--gate-tilt', `${(progress * 0.9).toFixed(3)}deg`);
  }, []);

  const start = useCallback(() => {
    if (frame.current !== null || busy.current) return;
    const tick = () => {
      const diff = target.current - focus.current;
      if (Math.abs(diff) < 0.00015) {
        focus.current = target.current;
        paint(focus.current);
        frame.current = null;
        return;
      }
      focus.current += diff * 0.1;
      paint(focus.current);
      frame.current = requestAnimationFrame(tick);
    };
    frame.current = requestAnimationFrame(tick);
  }, [paint]);

  /** Maps a raw 0–1 pointer position into the safe seam range. */
  const aim = useCallback(
    (raw: number) => {
      if (reduced || busy.current) return;
      const offset = Math.max(-0.5, Math.min(0.5, raw - 0.5));
      if (Math.abs(offset) <= DEAD_ZONE) {
        target.current = 0.5;
      } else {
        const sign = Math.sign(offset);
        const normalised = (Math.abs(offset) - DEAD_ZONE) / (0.5 - DEAD_ZONE);
        target.current = 0.5 + sign * Math.min(1, normalised) * SEAM_RANGE;
      }
      start();
    },
    [reduced, start],
  );

  useEffect(() => {
    const stage = stageRef.current;
    if (reduced || !stage) return;
    const context = gsap.context(() => {
      const enter = gsap.timeline();
      arrival.current = enter;
      enter
        .from('.crossing__layer', { opacity: 0, duration: 1.4, ease: 'power2.out', stagger: 0.14 }, 0)
        .from(
          ['.crossing__haze', '.crossing__mist', '.crossing__seam', '.crossing__halo'],
          { opacity: 0, duration: 1.2, ease: 'power2.out', stagger: 0.06 },
          0.1,
        )
        .from('.crossing__gate', { opacity: 0, duration: 1.6, ease: 'power2.out' }, 0.2)
        .from('.crossing__headline', { opacity: 0, y: 18, duration: 1.1, ease: 'power2.out' }, 0.3)
        .from(
          '.side__inner > *',
          { opacity: 0, y: 14, duration: 0.8, stagger: 0.05, ease: 'power2.out' },
          0.5,
        );
    }, stage);
    return () => context.revert();
  }, [reduced]);

  useEffect(() => {
    const resetOnLeave = () => {
      if (busy.current) return;
      target.current = 0.5;
      start();
    };
    const root = document.documentElement;
    root.addEventListener('pointerleave', resetOnLeave);
    window.addEventListener('blur', resetOnLeave);
    return () => {
      root.removeEventListener('pointerleave', resetOnLeave);
      window.removeEventListener('blur', resetOnLeave);
    };
  }, [start]);

  useEffect(
    () => () => {
      if (frame.current !== null) cancelAnimationFrame(frame.current);
      frame.current = null;
      timeline.current?.kill();
      timeline.current = null;
      arrival.current = null;
    },
    [],
  );

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (reduced || busy.current || event.pointerType === 'touch') return;
    const stage = stageRef.current;
    if (!stage) return;
    const rect = stage.getBoundingClientRect();
    if (rect.width === 0) return;
    const y = event.clientY - rect.top;
    // The chrome and the footer sit inside the stage, so hovering them is
    // treated as leaving the composition: the seam returns to centre instead
    // of being dragged by a pointer that is not really in the crossing.
    if (y < 64 || y > rect.height - 56) {
      aim(0.5);
      return;
    }
    aim((event.clientX - rect.left) / rect.width);
  };

  const reset = () => {
    if (busy.current) return;
    aim(0.5);
  };

  const select = (id: ThemeId) => {
    if (busy.current) return;
    busy.current = true;
    // Stop pointer interpolation before the departure tween takes over, so a
    // stray move can never fight the selection animation.
    target.current = focus.current;
    if (frame.current !== null) {
      cancelAnimationFrame(frame.current);
      frame.current = null;
    }
    // Land the arrival first so the exit starts from a complete composition.
    arrival.current?.progress(1);

    const stage = stageRef.current;
    if (!stage || reduced) {
      onSelect(id);
      return;
    }

    const other: ThemeId = id === 'sakura' ? 'midnight' : 'sakura';
    gsap.context(() => {
      const tl = gsap.timeline({ onComplete: () => onSelect(id) });
      timeline.current = tl;
      tl.to(stage, { '--cut': id === 'sakura' ? '100%' : '0%', duration: 1.15, ease: 'power3.inOut' }, 0)
        .to(
          stage,
          {
            '--sak': id === 'sakura' ? 1 : 0.2,
            '--mid': id === 'sakura' ? 0.2 : 1,
            '--lum-sak': id === 'sakura' ? 1.06 : 0.62,
            '--lum-mid': id === 'sakura' ? 0.62 : 1.06,
            '--gate-shift': '0px',
            '--gate-tilt': '0deg',
            duration: 0.7,
          },
          0,
        )
        .to(`.crossing__layer[data-side="${id}"] img`, { scale: 1.17, duration: 1.35, ease: 'power2.in' }, 0)
        .to(`.crossing__side[data-side="${other}"]`, { opacity: 0, duration: 0.45 }, 0)
        .to('.crossing__headline, .crossing__haze, .crossing__hint', {
          opacity: 0,
          duration: 0.55,
          ease: 'power2.in',
        }, 0)
        .to('.crossing__mist', { opacity: 0, duration: 0.8 }, 0)
        .to('.crossing__seam', { opacity: 0, duration: 0.7 }, 0.05)
        .to('.crossing__gate', { opacity: 0, duration: 0.8 }, 0)
        .to('.crossing__top, .crossing__floor, .crossing__foot', { opacity: 0, duration: 0.85 }, 0.15)
        .to(`.crossing__side[data-side="${id}"] .side__inner`, {
          y: -24,
          opacity: 0,
          duration: 0.55,
          ease: 'power2.in',
        }, 0.3);
    }, stage);
  };

  return (
    <section
      className="crossing"
      ref={stageRef}
      aria-labelledby="crossing-title"
      onPointerMove={onPointerMove}
      onPointerLeave={reset}
      onPointerCancel={reset}
    >
      <h1 id="crossing-title" className="sr-only">
        {HEADLINE} Choose First Light — Sakura, Kyoto — or After Hours — Midnight Run, Tokyo.
      </h1>

      <div className="crossing__worlds" aria-hidden="true">
        {items.includes('midnight') && (
          <div className="crossing__layer" data-side="midnight">
            <div className="crossing__drift">
              <img src={THEMES.midnight.art.wide} alt="" width={1392} height={752} decoding="async" />
            </div>
          </div>
        )}
        {items.includes('sakura') && (
          <div className="crossing__layer" data-side="sakura">
            <div className="crossing__drift">
              <img src={THEMES.sakura.art.wide} alt="" width={1392} height={752} decoding="async" />
            </div>
          </div>
        )}
      </div>

      <div className="crossing__atmos" aria-hidden="true">
        {items.includes('sakura') && <Atmosphere world="sakura" />}
      </div>

      <div className="crossing__halo" aria-hidden="true" />
      <div className="crossing__mist" aria-hidden="true" />

      <div className="crossing__haze crossing__haze--dawn" aria-hidden="true" />
      <div className="crossing__haze crossing__haze--night" aria-hidden="true" />

      <div className="crossing__headline" aria-hidden="true">
        <p className="headline__layer headline__layer--ink">
          Every beginning
          <br />
          has a direction.
        </p>
        <p className="headline__layer headline__layer--ivory">
          Every beginning
          <br />
          has a direction.
        </p>
      </div>

      <div className="crossing__seam" aria-hidden="true" />
      <Torii />

      <div className="crossing__top" aria-hidden="true" />
      <div className="crossing__floor" aria-hidden="true" />

      <SceneChrome onFind={onFind} />

      {items.map((id) => {
        const world = THEMES[id];
        return (
          <button
            key={id}
            type="button"
            className="crossing__side"
            data-side={id}
            onClick={() => select(id)}
            onFocus={() => aim(id === 'sakura' ? 0 : 1)}
            onBlur={reset}
            aria-label={`${world.label} — ${world.name}, ${world.place}. ${world.tagline} ${world.cta}.`}
          >
            <span className="side__inner">
              <span className="side__eyebrow">
                <span className="side__rule" aria-hidden="true" />
                <span className="kicker">
                  {world.index} — {world.label}
                </span>
              </span>
              <span className="side__name">{world.name}</span>
              <span className="side__place">{world.place}</span>
              <span className="side__tagline">{world.tagline}</span>
              <span className="side__cta">
                {world.cta}
                <span className="side__arrow" aria-hidden="true">
                  →
                </span>
              </span>
            </span>
          </button>
        );
      })}

      <span className="crossing__hint" aria-hidden="true">
        Move across the crossing
      </span>

      <div className="crossing__foot">
        <button type="button" className="link" onClick={onBack}>
          ← The opening
        </button>
        <span className="kicker">Both paths lead to the same invitation</span>
      </div>
    </section>
  );
}

/* ── Phones · the same two worlds, walked one at a time ─────── */

function Deck({
  items,
  onSelect,
  onFind,
  reduced,
  wide,
}: {
  items: ThemeId[];
  onSelect: (theme: ThemeId) => void;
  onFind: () => void;
  reduced: boolean;
  wide: boolean;
}) {
  const rootRef = useRef<HTMLElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const timeline = useRef<gsap.core.Timeline | null>(null);
  const busy = useRef(false);
  const swipeStart = useRef<{ x: number; scroll: number } | null>(null);
  const suppressUntil = useRef(0);
  const [index, setIndex] = useState(0);

  const goTo = useCallback(
    (next: number) => {
      const node = scroller.current;
      const clamped = Math.min(items.length - 1, Math.max(0, next));
      if (node) {
        node.scrollTo({
          left: clamped * node.clientWidth,
          behavior: reduced ? 'auto' : 'smooth',
        });
      }
      setIndex(clamped);
    },
    [items.length, reduced],
  );

  useEffect(() => {
    const node = scroller.current;
    if (!node) return;
    const onResize = () => {
      node.scrollTo({ left: index * node.clientWidth });
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [index]);

  useEffect(
    () => () => {
      timeline.current?.kill();
      timeline.current = null;
    },
    [],
  );

  const onScroll = () => {
    const node = scroller.current;
    if (!node) return;
    const next = Math.round(node.scrollLeft / Math.max(1, node.clientWidth));
    if (next !== index && next >= 0 && next < items.length) setIndex(next);
  };

  const enter = (id: ThemeId) => {
    if (busy.current) return;
    // A click that ends a swipe is not a selection.
    if (Date.now() < suppressUntil.current) return;
    busy.current = true;
    const root = rootRef.current;
    if (!root || reduced) {
      onSelect(id);
      return;
    }
    gsap.context(() => {
      const slide = root.querySelector(`.deck__slide[data-side="${id}"]`);
      const tl = gsap.timeline({ onComplete: () => onSelect(id) });
      timeline.current = tl;
      if (slide) {
        tl.to(slide.querySelector('.deck__media img'), {
          scale: 1.18,
          duration: 1.2,
          ease: 'power2.inOut',
        }, 0).to(slide.querySelector('.deck__copy'), {
          y: -22,
          opacity: 0,
          duration: 0.5,
          ease: 'power2.in',
        }, 0.15);
      }
      tl.to('.deck__headline, .deck__hud, .deck__top, .chrome', {
        opacity: 0,
        duration: 0.5,
        ease: 'power2.in',
      }, 0.05);
    }, root);
  };

  const other = items.length > 1 ? items[index === 0 ? 1 : 0] : null;

  return (
    <section
      ref={rootRef}
      className={`crossing crossing--deck ${wide ? 'crossing--wide' : ''}`}
      aria-labelledby="crossing-title"
      onKeyDown={(event) => {
        if (items.length < 2) return;
        if (event.key === 'ArrowRight') {
          event.preventDefault();
          goTo(index + 1);
        }
        if (event.key === 'ArrowLeft') {
          event.preventDefault();
          goTo(index - 1);
        }
      }}
    >
      <h1 id="crossing-title" className="sr-only">
        {HEADLINE} Choose your world.
      </h1>

      <div
        className="deck"
        ref={scroller}
        onScroll={onScroll}
        onPointerDown={(event) => {
          swipeStart.current = { x: event.clientX, scroll: scroller.current?.scrollLeft ?? 0 };
        }}
        onPointerUp={(event) => {
          const start = swipeStart.current;
          swipeStart.current = null;
          if (!start) return;
          const moved = Math.abs(event.clientX - start.x);
          if (moved > 10) suppressUntil.current = Date.now() + 300;
        }}
        onPointerCancel={() => {
          swipeStart.current = null;
        }}
      >
        {items.map((id, i) => {
          const world = THEMES[id];
          const active = index === i;
          return (
            <article
              key={id}
              className="deck__slide"
              data-side={id}
              data-active={active}
              aria-label={`${world.label} — ${world.name}, ${world.place}`}
              aria-hidden={!active}
            >
              <div className="deck__media">
                <img
                  src={world.art.poster}
                  alt=""
                  width={832}
                  height={1248}
                  loading={i === 0 ? 'eager' : 'lazy'}
                  decoding="async"
                />
              </div>
              <div className="deck__veil" aria-hidden="true" />
              {!reduced && active && <Atmosphere world={id} />}

              <div className="deck__headline" aria-hidden="true">
                Every beginning
                <br />
                has a direction.
              </div>

              <div className="deck__copy">
                <span className="kicker">
                  {world.index} — {world.label}
                </span>
                <h2 className="deck__name">{world.name}</h2>
                <span className="deck__place">{world.place}</span>
                <p className="deck__tagline">{world.tagline}</p>
                <button
                  type="button"
                  className="deck__enter"
                  onClick={() => enter(id)}
                  tabIndex={active ? 0 : -1}
                  aria-hidden={!active}
                >
                  {world.cta}
                  <span aria-hidden="true">→</span>
                </button>
              </div>
            </article>
          );
        })}
      </div>

      <div className="deck__top" aria-hidden="true" />

      <SceneChrome onFind={onFind} />

      <div className="deck__hud">
        <span className="deck__count" aria-hidden="true">
          <b>{String(index + 1).padStart(2, '0')}</b>
          <span> / {String(items.length).padStart(2, '0')}</span>
        </span>
        <span className="deck__bar" aria-hidden="true">
          <i style={{ width: `${((index + 1) / items.length) * 100}%` }} />
        </span>
        {other ? (
          <button
            type="button"
            className="deck__switch"
            onClick={() => goTo(index === 0 ? 1 : 0)}
            aria-label={`Switch to ${THEMES[other].label}`}
          >
            <span aria-hidden="true">{index === 0 ? '→' : '←'}</span>
            {THEMES[other].label}
          </button>
        ) : (
          <span className="deck__switch" aria-hidden="true" />
        )}
      </div>
    </section>
  );
}
