import QRCode from 'qrcode';
import { EVENT, THEMES, type ThemeId } from '../../../shared/event-config';

/**
 * Dedicated invitation artwork.
 *
 * This is a fixed-format poster (1080 × 1528, A-series ratio) drawn from
 * scratch at any pixel scale — never a screenshot of the site. Preview and
 * downloads call the same renderer, so the artwork a student keeps is exactly
 * what they saw.
 *
 * Composition is deliberately editorial: full-bleed photography, one
 * typographic column, a seal, and a perforated ticket stub that carries the QR.
 * No information cards, no menu rows.
 */

export interface InvitationData {
  name: string;
  theme: ThemeId;
  ticketCode: string;
  ticketUrl: string;
}

const POSTER_W = 1080;
const POSTER_H = 1528;

const FONT = {
  display: '"Bodoni Moda", "Didot", "Times New Roman", serif',
  ui: '"Inter", -apple-system, system-ui, sans-serif',
  cond: '"Barlow Condensed", "Arial Narrow", sans-serif',
  jp: '"Noto Serif JP", "Hiragino Mincho ProN", serif',
  mono: 'ui-monospace, "SF Mono", Menlo, monospace',
};

const font = (size: number, family: string, weight = 400) => `${weight} ${size}px ${family}`;

const MARGIN = 72;
const QR_SIZE = 258;
const QR_X = POSTER_W - MARGIN - QR_SIZE;
/** 4 modules of quiet zone all round — the scanner's required margin. */
const QR_MARGIN_MODULES = 4;

interface TextOptions {
  font: string;
  color: string;
  tracking?: number;
  align?: 'left' | 'right' | 'center';
  alpha?: number;
}

/* ── fonts & images ─────────────────────────────────────────── */

let fontsReady: Promise<void> | null = null;

function ensureFonts(): Promise<void> {
  if (fontsReady) return fontsReady;
  fontsReady = (async () => {
    if (typeof document === 'undefined' || !document.fonts) return;
    const specs = [
      font(40, FONT.display, 400),
      font(40, FONT.display, 500),
      font(40, FONT.display, 600),
      font(16, FONT.ui, 300),
      font(16, FONT.ui, 400),
      font(16, FONT.ui, 500),
      font(40, FONT.cond, 400),
      font(40, FONT.cond, 500),
      font(40, FONT.cond, 600),
      font(28, FONT.jp, 400),
    ];
    try {
      await Promise.all(specs.map((spec) => document.fonts.load(spec, 'AAGAAZ 始まり 招待 0123456789')));
      await document.fonts.ready;
    } catch {
      /* Fall back to system faces rather than failing the artwork. */
    }
  })();
  return fontsReady;
}

const imageCache = new Map<string, Promise<HTMLImageElement | null>>();

function loadImage(src: string): Promise<HTMLImageElement | null> {
  const cached = imageCache.get(src);
  if (cached) return cached;
  const pending = new Promise<HTMLImageElement | null>((resolve) => {
    const image = new Image();
    image.decoding = 'async';
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = src;
  });
  imageCache.set(src, pending);
  return pending;
}

/* ── primitives ─────────────────────────────────────────────── */

function measure(ctx: CanvasRenderingContext2D, text: string, tracking: number): number {
  let width = 0;
  for (const char of text) width += ctx.measureText(char).width + tracking;
  return Math.max(0, width - tracking);
}

function drawTracked(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  options: TextOptions,
): number {
  ctx.save();
  ctx.font = options.font;
  ctx.fillStyle = options.color;
  ctx.globalAlpha = options.alpha ?? 1;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  const tracking = options.tracking ?? 0;
  const width = measure(ctx, text, tracking);
  let cursor = x;
  if (options.align === 'right') cursor = x - width;
  else if (options.align === 'center') cursor = x - width / 2;
  for (const char of text) {
    ctx.fillText(char, cursor, y);
    cursor += ctx.measureText(char).width + tracking;
  }
  ctx.restore();
  return width;
}

function drawVertical(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  options: TextOptions,
): void {
  ctx.save();
  ctx.font = options.font;
  ctx.fillStyle = options.color;
  ctx.globalAlpha = options.alpha ?? 1;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  let cursor = y;
  const size = Number.parseFloat(options.font.match(/(\d+(?:\.\d+)?)px/)?.[1] ?? '20');
  for (const char of text) {
    ctx.fillText(char, x, cursor);
    cursor += size + (options.tracking ?? 0);
  }
  ctx.restore();
}

function line(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  color: string,
  alpha = 1,
  width = 1,
): void {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
  ctx.restore();
}

function dashedLine(
  ctx: CanvasRenderingContext2D,
  x: number,
  y1: number,
  y2: number,
  color: string,
  alpha = 0.3,
): void {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  ctx.setLineDash([5, 7]);
  ctx.beginPath();
  ctx.moveTo(x, y1);
  ctx.lineTo(x, y2);
  ctx.stroke();
  ctx.restore();
}

function coverImage(
  ctx: CanvasRenderingContext2D,
  image: HTMLImageElement,
  w: number,
  h: number,
  focusY = 0.5,
): void {
  const scale = Math.max(w / image.width, h / image.height);
  const dw = image.width * scale;
  const dh = image.height * scale;
  ctx.drawImage(image, (w - dw) / 2, (h - dh) * focusY, dw, dh);
}

function verticalGradient(
  ctx: CanvasRenderingContext2D,
  y0: number,
  y1: number,
  stops: [number, string][],
  x = 0,
  w = POSTER_W,
): void {
  const gradient = ctx.createLinearGradient(0, y0, 0, y1);
  stops.forEach(([offset, color]) => gradient.addColorStop(offset, color));
  ctx.fillStyle = gradient;
  ctx.fillRect(x, y0, w, y1 - y0);
}

function vignette(ctx: CanvasRenderingContext2D, strength = 0.6): void {
  const gradient = ctx.createRadialGradient(
    POSTER_W / 2,
    POSTER_H * 0.42,
    POSTER_H * 0.08,
    POSTER_W / 2,
    POSTER_H * 0.5,
    POSTER_H * 0.82,
  );
  gradient.addColorStop(0, 'rgba(0,0,0,0)');
  gradient.addColorStop(1, `rgba(0,0,0,${strength})`);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, POSTER_W, POSTER_H);
}

let grainTile: HTMLCanvasElement | null = null;

function grainCanvas(): HTMLCanvasElement {
  if (grainTile) return grainTile;
  const canvas = document.createElement('canvas');
  canvas.width = 180;
  canvas.height = 180;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const data = ctx.createImageData(180, 180);
    for (let i = 0; i < data.data.length; i += 4) {
      const value = 118 + Math.floor(Math.random() * 74);
      data.data[i] = value;
      data.data[i + 1] = value;
      data.data[i + 2] = value;
      data.data[i + 3] = 255;
    }
    ctx.putImageData(data, 0, 0);
  }
  grainTile = canvas;
  return canvas;
}

function applyGrain(ctx: CanvasRenderingContext2D, alpha = 0.09): void {
  const pattern = ctx.createPattern(grainCanvas(), 'repeat');
  if (!pattern) return;
  ctx.save();
  ctx.globalCompositeOperation = 'overlay';
  ctx.globalAlpha = alpha;
  ctx.fillStyle = pattern;
  ctx.fillRect(0, 0, POSTER_W, POSTER_H);
  ctx.restore();
}

function fallbackGround(ctx: CanvasRenderingContext2D, from: string, to: string): void {
  const gradient = ctx.createLinearGradient(0, 0, POSTER_W * 0.4, POSTER_H);
  gradient.addColorStop(0, from);
  gradient.addColorStop(1, to);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, POSTER_W, POSTER_H);
}

/** A deterministic field of petals — artwork, not noise. */
function petals(ctx: CanvasRenderingContext2D, color: string, alpha: number): void {
  let seed = 4711;
  const random = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  ctx.save();
  ctx.fillStyle = color;
  for (let index = 0; index < 46; index += 1) {
    const x = random() * POSTER_W;
    const y = random() * POSTER_H * 0.72;
    const size = 2 + random() * 5;
    ctx.globalAlpha = alpha * (0.35 + random() * 0.65);
    ctx.beginPath();
    ctx.ellipse(x, y, size, size * 0.52, random() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

/** Vermilion seal with a single character, hand-stamped feel. */
function seal(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  color: string,
  char: string,
): void {
  ctx.save();
  ctx.globalAlpha = 0.94;
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  // Slightly irregular edge so it reads as a stamp, not a UI box.
  ctx.beginPath();
  ctx.moveTo(x + 1, y + 2);
  ctx.lineTo(x + size - 2, y);
  ctx.lineTo(x + size, y + size - 2);
  ctx.lineTo(x + 2, y + size);
  ctx.closePath();
  ctx.fill();
  ctx.globalCompositeOperation = 'destination-out';
  ctx.font = font(Math.round(size * 0.52), FONT.jp, 400);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(char, x + size / 2, y + size / 2 + 1);
  ctx.restore();
}

/* ── typography fitting ─────────────────────────────────────── */

function wrapLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  tracking: number,
): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (measure(ctx, candidate, tracking) <= maxWidth) {
      current = candidate;
      continue;
    }
    if (current) {
      lines.push(current);
      current = '';
    }
    if (measure(ctx, word, tracking) <= maxWidth) {
      current = word;
      continue;
    }
    let chunk = '';
    for (const char of word) {
      if (chunk && measure(ctx, chunk + char, tracking) > maxWidth) {
        lines.push(chunk);
        chunk = char;
      } else {
        chunk += char;
      }
    }
    current = chunk;
  }
  if (current) lines.push(current);
  return lines.length > 0 ? lines : [text];
}

function truncate(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  tracking: number,
): string {
  if (measure(ctx, text, tracking) <= maxWidth) return text;
  let out = text;
  while (out.length > 1 && measure(ctx, `${out}…`, tracking) > maxWidth) {
    out = out.slice(0, -1);
  }
  return `${out.trimEnd()}…`;
}

interface NameLayout {
  lines: string[];
  size: number;
  tracking: number;
  lineHeight: number;
}

function layoutName(
  ctx: CanvasRenderingContext2D,
  name: string,
  options: {
    family: string;
    weight: number;
    sizes: number[];
    maxWidth: number;
    maxLines: number;
    tracking: number;
    uppercase?: boolean;
  },
): NameLayout {
  const text = (options.uppercase ? name.toUpperCase() : name).trim() || 'GUEST';
  for (const size of options.sizes) {
    ctx.font = font(size, options.family, options.weight);
    const tracking = size * options.tracking;
    const lines = wrapLines(ctx, text, options.maxWidth, tracking);
    if (
      lines.length <= options.maxLines &&
      lines.every((value) => measure(ctx, value, tracking) <= options.maxWidth)
    ) {
      return { lines, size, tracking, lineHeight: size * 1.03 };
    }
  }
  const size = options.sizes[options.sizes.length - 1];
  ctx.font = font(size, options.family, options.weight);
  const tracking = size * options.tracking;
  const lines = wrapLines(ctx, text, options.maxWidth, tracking).slice(0, options.maxLines);
  const last = lines[lines.length - 1] ?? text;
  lines[lines.length - 1] = truncate(ctx, last, options.maxWidth, tracking);
  return { lines, size, tracking, lineHeight: size * 1.03 };
}

/* ── QR ─────────────────────────────────────────────────────── */

async function qrCanvas(url: string, px: number, light: string): Promise<HTMLCanvasElement | null> {
  try {
    const canvas = document.createElement('canvas');
    await QRCode.toCanvas(canvas, url, {
      errorCorrectionLevel: 'M',
      margin: QR_MARGIN_MODULES,
      width: px,
      color: { dark: '#0b0a09', light },
    });
    return canvas;
  } catch {
    return null;
  }
}

/**
 * The QR sits on its own quiet plate. The plate is deliberately larger than
 * the code so the printed/scanned result keeps a full light margin, and it is
 * drawn at 2× the display size so a phone photographing another phone still
 * resolves the modules.
 */
async function drawQrPlate(
  ctx: CanvasRenderingContext2D,
  options: { x: number; y: number; size: number; url: string; paper: string; ink: string },
): Promise<void> {
  const { x, y, size } = options;
  ctx.save();
  ctx.fillStyle = options.paper;
  ctx.fillRect(x, y, size, size);
  const qr = await qrCanvas(options.url, Math.round(size * 2), options.paper);
  if (qr) {
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(qr, x, y, size, size);
    ctx.imageSmoothingEnabled = true;
  } else {
    ctx.strokeStyle = 'rgba(11,10,9,0.5)';
    ctx.lineWidth = 1;
    for (let i = 0; i < size; i += 8) {
      ctx.beginPath();
      ctx.moveTo(x + i, y);
      ctx.lineTo(x, y + i);
      ctx.stroke();
    }
    ctx.fillStyle = 'rgba(11,10,9,0.75)';
    ctx.font = font(9, FONT.ui, 400);
    ctx.textAlign = 'center';
    ctx.fillText('QR UNAVAILABLE', x + size / 2, y + size / 2);
  }
  ctx.strokeStyle = options.ink;
  ctx.globalAlpha = 0.18;
  ctx.lineWidth = 1;
  ctx.strokeRect(x + 0.5, y + 0.5, size - 1, size - 1);
  ctx.restore();
}

/* ── THEME 01 · SAKURA ──────────────────────────────────────── */

async function drawSakura(ctx: CanvasRenderingContext2D, data: InvitationData): Promise<void> {
  const W = POSTER_W;
  const H = POSTER_H;
  const paper = '#f4ece0';
  const ink = '#191211';
  const red = '#8c2b21';
  const paperTop = 1000;

  const image = await loadImage(THEMES.sakura.art.poster);
  if (image) coverImage(ctx, image, W, H, 0.36);
  else fallbackGround(ctx, '#3a2620', '#0d0908');

  // Warm, slightly bleached photographic treatment.
  ctx.save();
  ctx.globalCompositeOperation = 'multiply';
  const wash = ctx.createLinearGradient(0, 0, W, paperTop);
  wash.addColorStop(0, 'rgba(255, 240, 222, 0.9)');
  wash.addColorStop(1, 'rgba(214, 178, 160, 0.9)');
  ctx.fillStyle = wash;
  ctx.fillRect(0, 0, W, paperTop);
  ctx.restore();
  petals(ctx, '#f6e2da', 0.5);

  verticalGradient(ctx, 0, 420, [
    [0, 'rgba(14, 8, 6, 0.88)'],
    [0.45, 'rgba(14, 8, 6, 0.42)'],
    [1, 'rgba(14, 8, 6, 0)'],
  ]);
  verticalGradient(ctx, 760, 1080, [
    [0, 'rgba(20, 12, 10, 0)'],
    [1, 'rgba(20, 12, 10, 0.5)'],
  ]);
  vignette(ctx, 0.4);

  // Masthead
  drawTracked(ctx, 'AAGAAZ', MARGIN, 96, {
    font: font(19, FONT.display, 500),
    color: paper,
    tracking: 10,
  });
  drawTracked(ctx, 'MMXXVI', W - MARGIN, 96, {
    font: font(9, FONT.ui, 400),
    color: paper,
    tracking: 4.6,
    align: 'right',
    alpha: 0.85,
  });
  line(ctx, MARGIN, 120, W - MARGIN, 120, paper, 0.24);

  drawVertical(ctx, EVENT.jp, W - MARGIN - 6, 168, {
    font: font(24, FONT.jp, 400),
    color: paper,
    tracking: 12,
    alpha: 0.9,
  });
  drawTracked(ctx, 'THE BEGINNING', MARGIN, 176, {
    font: font(10.5, FONT.ui, 500),
    color: paper,
    tracking: 5,
    alpha: 0.88,
  });

  // The paper field: the invitation proper.
  ctx.fillStyle = paper;
  ctx.fillRect(0, paperTop, W, H - paperTop);
  // A torn-feel edge: a thin ink rule and a soft shadow above it.
  const edge = ctx.createLinearGradient(0, paperTop - 24, 0, paperTop + 4);
  edge.addColorStop(0, 'rgba(10, 7, 6, 0)');
  edge.addColorStop(1, 'rgba(10, 7, 6, 0.45)');
  ctx.fillStyle = edge;
  ctx.fillRect(0, paperTop - 24, W, 28);
  line(ctx, 0, paperTop, W, paperTop, ink, 0.5, 1);

  // Vertical ticket stub separator.
  dashedLine(ctx, 716, paperTop + 34, H - 44, ink, 0.24);

  // Identity column
  seal(ctx, MARGIN, paperTop + 52, 46, red, '招');
  drawTracked(ctx, 'THIS INVITATION BELONGS TO', MARGIN + 62, paperTop + 84, {
    font: font(10.5, FONT.ui, 500),
    color: ink,
    tracking: 3.6,
    alpha: 0.72,
  });

  const layout = layoutName(ctx, data.name, {
    family: FONT.display,
    weight: 400,
    sizes: [64, 60, 56, 52, 48, 44, 40, 36],
    maxWidth: 590,
    maxLines: 2,
    tracking: 0.005,
  });
  // Fixed anchors: a two-line name must never push the event details into the
  // dress code. One line simply leaves more air under the name.
  const firstBaseline = paperTop + 124;
  layout.lines.forEach((value, index) => {
    drawTracked(ctx, value, MARGIN, firstBaseline + index * layout.lineHeight, {
      font: font(layout.size, FONT.display, 400),
      color: ink,
      tracking: layout.tracking,
    });
  });

  // Compact programme preview — four lines, no timings or slots.
  drawTracked(ctx, 'PROGRAMME', MARGIN, 1208, {
    font: font(9, FONT.ui, 500),
    color: red,
    tracking: 3.8,
    alpha: 0.8,
  });
  EVENT.programme.forEach((item, index) => {
    const text = item.detail ? `${item.title} — ${item.detail}` : item.title;
    drawTracked(ctx, `${String(index + 1).padStart(2, '0')}  ${text}`, MARGIN, 1230 + index * 20, {
      font: font(9.5, FONT.ui, 400),
      color: ink,
      tracking: 0.45,
      alpha: 0.82,
    });
  });

  line(ctx, MARGIN, 1318, MARGIN + 168, 1318, red, 0.55, 2);

  drawTracked(ctx, EVENT.dateShort.replace(/\./g, ' · '), MARGIN, 1360, {
    font: font(34, FONT.display, 500),
    color: ink,
    tracking: 4.6,
  });
  if (EVENT.time) {
    drawTracked(ctx, EVENT.time, 676, 1360, {
      font: font(20, FONT.cond, 500),
      color: ink,
      tracking: 2.6,
      align: 'right',
      alpha: 0.85,
    });
  }

  drawTracked(ctx, EVENT.venue.hall.toUpperCase(), MARGIN, 1392, {
    font: font(13, FONT.ui, 500),
    color: ink,
    tracking: 2.2,
    alpha: 0.9,
  });
  drawTracked(ctx, `${EVENT.venue.place.toUpperCase()} · ${EVENT.venue.city.toUpperCase()}`, MARGIN, 1414, {
    font: font(13, FONT.ui, 400),
    color: ink,
    tracking: 2.2,
    alpha: 0.8,
  });

  // Dress code closes the identity column.
  drawTracked(ctx, 'DRESS CODE', MARGIN, 1442, {
    font: font(9.5, FONT.ui, 500),
    color: ink,
    tracking: 3.6,
    alpha: 0.7,
  });
  drawTracked(
    ctx,
    EVENT.dressCode
      .map((item) => `${item.label.toUpperCase()} — ${item.value.toUpperCase()}`)
      .join('   ·   '),
    MARGIN,
    1466,
    {
      font: font(13, FONT.ui, 400),
      color: ink,
      tracking: 1.6,
      alpha: 0.92,
    },
  );

  // Ticket stub: QR and pass code only.
  drawTracked(ctx, 'SCAN AT THE GATE', W - MARGIN, paperTop + 42, {
    font: font(10, FONT.ui, 500),
    color: ink,
    tracking: 3.2,
    alpha: 0.7,
    align: 'right',
  });
  await drawQrPlate(ctx, {
    x: QR_X,
    y: paperTop + 58,
    size: QR_SIZE,
    url: data.ticketUrl,
    paper: '#fffdf8',
    ink,
  });
  drawTracked(ctx, data.ticketCode, W - MARGIN, paperTop + 58 + QR_SIZE + 34, {
    font: font(15, FONT.mono, 400),
    color: ink,
    tracking: 2,
    alpha: 0.85,
    align: 'right',
  });
  drawTracked(ctx, THEMES.sakura.name + ' · ' + THEMES.sakura.place, W - MARGIN, paperTop + 58 + QR_SIZE + 60, {
    font: font(10.5, FONT.ui, 500),
    color: red,
    tracking: 3,
    alpha: 0.95,
    align: 'right',
  });

  // Footer
  line(ctx, MARGIN, 1488, W - MARGIN, 1488, ink, 0.16);
  drawTracked(ctx, 'AAGAAZ · THE BEGINNING', MARGIN, 1510, {
    font: font(9.5, FONT.ui, 500),
    color: ink,
    tracking: 3.2,
    alpha: 0.62,
  });
  drawTracked(ctx, 'ONE ADMISSION · ONE PERSON', W - MARGIN, 1510, {
    font: font(10, FONT.ui, 500),
    color: ink,
    tracking: 3.2,
    alpha: 0.62,
    align: 'right',
  });

  applyGrain(ctx, 0.07);
}

/* ── THEME 02 · MIDNIGHT RUN ────────────────────────────────── */

async function drawMidnight(ctx: CanvasRenderingContext2D, data: InvitationData): Promise<void> {
  const W = POSTER_W;
  const H = POSTER_H;
  const paper = '#eef3fa';
  const red = '#d92b2b';

  const image = await loadImage(THEMES.midnight.art.poster);
  if (image) coverImage(ctx, image, W, H, 0.32);
  else fallbackGround(ctx, '#0a1420', '#04070c');

  verticalGradient(ctx, 0, H * 0.62, [
    [0, 'rgba(3, 6, 11, 0.92)'],
    [0.5, 'rgba(3, 6, 11, 0.5)'],
    [1, 'rgba(3, 6, 11, 0)'],
  ]);
  verticalGradient(ctx, H * 0.52, H, [
    [0, 'rgba(4, 7, 12, 0)'],
    [0.5, 'rgba(4, 7, 12, 0.62)'],
    [1, 'rgba(3, 5, 9, 0.98)'],
  ]);
  const left = ctx.createLinearGradient(0, 0, W * 0.76, 0);
  left.addColorStop(0, 'rgba(3, 6, 11, 0.8)');
  left.addColorStop(0.6, 'rgba(3, 6, 11, 0.28)');
  left.addColorStop(1, 'rgba(3, 6, 11, 0)');
  ctx.fillStyle = left;
  ctx.fillRect(0, 0, W * 0.76, H);

  // Headlight bloom low-left, and long horizontal speed streaks.
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  const bloom = ctx.createRadialGradient(W * 0.16, H * 0.74, 10, W * 0.16, H * 0.74, W * 0.62);
  bloom.addColorStop(0, 'rgba(255, 232, 200, 0.16)');
  bloom.addColorStop(0.45, 'rgba(120, 168, 255, 0.07)');
  bloom.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = bloom;
  ctx.fillRect(0, 0, W, H);

  let seed = 9173;
  const random = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  for (let index = 0; index < 9; index += 1) {
    const y = H * (0.34 + random() * 0.4);
    const x = random() * W * 0.7;
    const length = 120 + random() * 420;
    const streak = ctx.createLinearGradient(x, y, x + length, y);
    streak.addColorStop(0, 'rgba(180, 214, 255, 0)');
    streak.addColorStop(0.7, `rgba(196, 224, 255, ${0.05 + random() * 0.08})`);
    streak.addColorStop(1, 'rgba(217, 43, 43, 0)');
    ctx.fillStyle = streak;
    ctx.fillRect(x, y, length, 1 + random() * 1.6);
  }
  ctx.restore();

  vignette(ctx, 0.72);

  // Masthead
  drawTracked(ctx, 'AAGAAZ', MARGIN, 98, {
    font: font(20, FONT.cond, 600),
    color: paper,
    tracking: 12,
  });
  drawTracked(ctx, EVENT.dateShort, W - MARGIN, 98, {
    font: font(12, FONT.cond, 400),
    color: paper,
    tracking: 4.4,
    align: 'right',
    alpha: 0.62,
  });
  ctx.fillStyle = red;
  ctx.fillRect(MARGIN, 114, 116, 2);
  ctx.fillStyle = 'rgba(238,243,250,0.16)';
  ctx.fillRect(MARGIN + 116, 114, W - MARGIN * 2 - 116, 1);

  drawVertical(ctx, EVENT.jp, W - MARGIN - 6, 168, {
    font: font(24, FONT.jp, 400),
    color: paper,
    tracking: 12,
    alpha: 0.55,
  });

  drawTracked(ctx, 'THE BEGINNING', MARGIN + 2, 214, {
    font: font(12, FONT.cond, 500),
    color: paper,
    tracking: 8,
    alpha: 0.8,
  });

  // Name — the largest element on the poster.
  const layout = layoutName(ctx, data.name, {
    family: FONT.cond,
    weight: 500,
    sizes: [104, 96, 88, 80, 72, 64, 56, 48, 42],
    maxWidth: 620,
    maxLines: 2,
    tracking: 0.012,
    uppercase: true,
  });
  const firstBaseline = 336;
  layout.lines.forEach((value, index) => {
    drawTracked(ctx, value, MARGIN, firstBaseline + index * layout.lineHeight, {
      font: font(layout.size, FONT.cond, 500),
      color: paper,
      tracking: layout.tracking,
    });
  });

  let cursor = firstBaseline + (layout.lines.length - 1) * layout.lineHeight + 42;
  ctx.fillStyle = red;
  ctx.fillRect(MARGIN, cursor, 150, 2);
  cursor += 62;

  drawTracked(ctx, EVENT.dateShort, MARGIN, cursor, {
    font: font(46, FONT.cond, 500),
    color: paper,
    tracking: 3,
  });
  if (EVENT.time) {
    drawTracked(ctx, EVENT.time, MARGIN + 246, cursor, {
      font: font(26, FONT.cond, 500),
      color: paper,
      tracking: 2.8,
      alpha: 0.72,
    });
  }
  cursor += 40;

  drawTracked(ctx, EVENT.venue.hall.toUpperCase(), MARGIN, cursor, {
    font: font(16, FONT.cond, 500),
    color: paper,
    tracking: 2.8,
    alpha: 0.9,
  });
  cursor += 26;
  drawTracked(ctx, `${EVENT.venue.place.toUpperCase()} · ${EVENT.venue.city.toUpperCase()}`, MARGIN, cursor, {
    font: font(16, FONT.cond, 400),
    color: paper,
    tracking: 2.8,
    alpha: 0.72,
  });

  // Compact programme preview in the open middle of the composition.
  drawTracked(ctx, 'PROGRAMME', MARGIN, 634, {
    font: font(10, FONT.ui, 500),
    color: red,
    tracking: 4,
    alpha: 0.9,
  });
  EVENT.programme.forEach((item, index) => {
    const text = item.detail ? `${item.title} — ${item.detail}` : item.title;
    drawTracked(ctx, `${String(index + 1).padStart(2, '0')}  ${text}`, MARGIN, 668 + index * 25, {
      font: font(11.5, FONT.ui, 400),
      color: paper,
      tracking: 0.5,
      alpha: 0.8,
    });
  });

  // Perforation for the ticket stub.
  dashedLine(ctx, 716, 1080, H - 54, paper, 0.22);

  // Dress block
  drawTracked(ctx, 'DRESS CODE', MARGIN, 1310, {
    font: font(10.5, FONT.ui, 500),
    color: paper,
    tracking: 4,
    alpha: 0.62,
  });
  drawTracked(
    ctx,
    EVENT.dressCode
      .map((item) => `${item.label.toUpperCase()} — ${item.value.toUpperCase()}`)
      .join('   ·   '),
    MARGIN,
    1342,
    {
      font: font(15, FONT.cond, 400),
      color: paper,
      tracking: 2.2,
      alpha: 0.92,
    },
  );

  // Ticket stub
  drawTracked(ctx, 'SCAN AT THE GATE', W - MARGIN, 1074, {
    font: font(10, FONT.ui, 500),
    color: paper,
    tracking: 3.2,
    alpha: 0.68,
    align: 'right',
  });
  await drawQrPlate(ctx, {
    x: QR_X,
    y: 1090,
    size: 246,
    url: data.ticketUrl,
    paper: '#f2f5fa',
    ink: '#0b0a09',
  });
  drawTracked(ctx, data.ticketCode, W - MARGIN, 1090 + 246 + 38, {
    font: font(15, FONT.mono, 400),
    color: paper,
    tracking: 2,
    alpha: 0.85,
    align: 'right',
  });
  drawTracked(ctx, `${THEMES.midnight.name} · ${THEMES.midnight.place}`, W - MARGIN, 1090 + 246 + 66, {
    font: font(10.5, FONT.cond, 500),
    color: red,
    tracking: 3.2,
    alpha: 0.95,
    align: 'right',
  });

  line(ctx, MARGIN, 1448, W - MARGIN, 1448, paper, 0.14);
  drawTracked(ctx, `${EVENT.venue.place.toUpperCase()} · ${EVENT.venue.city.toUpperCase()}`, MARGIN, 1484, {
    font: font(10, FONT.cond, 400),
    color: paper,
    tracking: 3.2,
    alpha: 0.55,
  });
  drawTracked(ctx, 'ONE ADMISSION · ONE PERSON', W - MARGIN, 1484, {
    font: font(10, FONT.cond, 400),
    color: paper,
    tracking: 3.2,
    alpha: 0.55,
    align: 'right',
  });

  applyGrain(ctx, 0.1);
}

/* ── entry point ────────────────────────────────────────────── */

export async function renderInvitation(
  data: InvitationData,
  scale = 2,
): Promise<HTMLCanvasElement> {
  await ensureFonts();
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(POSTER_W * scale);
  canvas.height = Math.round(POSTER_H * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('This browser cannot render the invitation artwork.');
  ctx.scale(scale, scale);
  ctx.textBaseline = 'alphabetic';

  if (data.theme === 'midnight') await drawMidnight(ctx, data);
  else await drawSakura(ctx, data);

  return canvas;
}

export async function renderPreview(
  data: InvitationData,
  target: HTMLCanvasElement,
  scale = 1.6,
): Promise<void> {
  const source = await renderInvitation(data, scale);
  target.width = source.width;
  target.height = source.height;
  const ctx = target.getContext('2d');
  if (!ctx) throw new Error('This browser cannot display the invitation artwork.');
  ctx.clearRect(0, 0, target.width, target.height);
  ctx.drawImage(source, 0, 0);
}
