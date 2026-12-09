import { useEffect, useRef } from 'react';
import type { ThemeId } from '../../shared/event-config';
import { useReducedMotion } from '../lib/motion';

interface Particle {
  x: number;
  y: number;
  size: number;
  speed: number;
  drift: number;
  rotation: number;
  spin: number;
  alpha: number;
  phase: number;
}

function makeParticle(world: ThemeId, w: number, h: number, seeded = false): Particle {
  const sakura = world === 'sakura';
  return {
    x: Math.random() * w,
    y: seeded ? Math.random() * h : -20 - Math.random() * h * 0.4,
    size: sakura ? 2.5 + Math.random() * 5 : 1 + Math.random() * 2.4,
    speed: sakura ? 9 + Math.random() * 20 : 90 + Math.random() * 140,
    drift: (Math.random() - 0.5) * (sakura ? 26 : 6),
    rotation: Math.random() * Math.PI * 2,
    spin: (Math.random() - 0.5) * 1.4,
    alpha: sakura ? 0.22 + Math.random() * 0.34 : 0.1 + Math.random() * 0.28,
    phase: Math.random() * Math.PI * 2,
  };
}

/**
 * Environmental motion: falling petals in Kyoto, night light streaking past on
 * the mountain road. Sparse by design, capped at 2× DPR, paused when hidden,
 * and stilled entirely for reduced-motion users.
 */
export function Atmosphere({ world, fixed = false }: { world: ThemeId; fixed?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const reduced = useReducedMotion();

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    let width = 0;
    let height = 0;
    let frame = 0;
    let particles: Particle[] = [];
    let last = performance.now();
    let running = true;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      width = Math.max(1, rect.width);
      height = Math.max(1, rect.height);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const count = world === 'sakura' ? (width < 640 ? 20 : 42) : width < 640 ? 16 : 34;
      particles = Array.from({ length: count }, () => makeParticle(world, width, height, true));
    };

    const draw = (dt: number) => {
      ctx.clearRect(0, 0, width, height);
      for (const particle of particles) {
        particle.y += particle.speed * dt;
        particle.x += (particle.drift + Math.sin(particle.phase + particle.y / 90) * 12) * dt;
        particle.rotation += particle.spin * dt;

        if (particle.y > height + 30 || particle.x < -40 || particle.x > width + 40) {
          Object.assign(particle, makeParticle(world, width, height));
        }

        if (world === 'sakura') {
          ctx.save();
          ctx.translate(particle.x, particle.y);
          ctx.rotate(particle.rotation);
          ctx.globalAlpha = particle.alpha;
          ctx.fillStyle = '#f0dcd6';
          ctx.beginPath();
          ctx.ellipse(0, 0, particle.size, particle.size * 0.55, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        } else {
          ctx.save();
          ctx.globalAlpha = particle.alpha;
          const gradient = ctx.createLinearGradient(particle.x, particle.y, particle.x, particle.y + particle.size * 12);
          gradient.addColorStop(0, 'rgba(180, 210, 255, 0)');
          gradient.addColorStop(0.5, 'rgba(198, 222, 255, 0.9)');
          gradient.addColorStop(1, 'rgba(217, 43, 43, 0)');
          ctx.strokeStyle = gradient;
          ctx.lineWidth = particle.size * 0.6;
          ctx.beginPath();
          ctx.moveTo(particle.x, particle.y);
          ctx.lineTo(particle.x + particle.drift * 0.2, particle.y + particle.size * 12);
          ctx.stroke();
          ctx.restore();
        }
      }
    };

    const loop = (now: number) => {
      if (!running) return;
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      draw(dt);
      frame = requestAnimationFrame(loop);
    };

    resize();
    if (reduced) {
      draw(0);
    } else {
      frame = requestAnimationFrame(loop);
    }

    const onVisibility = () => {
      running = document.visibilityState === 'visible' && !reduced;
      if (running) {
        last = performance.now();
        frame = requestAnimationFrame(loop);
      } else {
        cancelAnimationFrame(frame);
      }
    };

    const observer = new ResizeObserver(() => {
      resize();
      if (reduced) draw(0);
    });
    observer.observe(canvas);
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      running = false;
      cancelAnimationFrame(frame);
      observer.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [world, reduced]);

  return <canvas ref={ref} className={`atmosphere ${fixed ? 'atmosphere--fixed' : ''}`} aria-hidden="true" />;
}
