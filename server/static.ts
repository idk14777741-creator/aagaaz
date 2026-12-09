import fs from 'node:fs/promises';
import path from 'node:path';
import type { Context, MiddlewareHandler } from 'hono';

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
};

const DIST = path.resolve(process.cwd(), 'dist');

async function resolveFile(pathname: string): Promise<string | null> {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (decoded.includes('\0')) return null;
  const relative = decoded.replace(/^\/+/, '');
  const target = path.resolve(DIST, relative);
  if (!target.startsWith(DIST + path.sep)) return null;
  try {
    const stat = await fs.stat(target);
    if (!stat.isFile()) return null;
    return target;
  } catch {
    return null;
  }
}

/** Serves the built SPA. Never shadows /api. */
export const serveBuiltApp: MiddlewareHandler = async (c, next) => {
  if (c.req.method !== 'GET' && c.req.method !== 'HEAD') return next();
  const pathname = new URL(c.req.url).pathname;
  if (pathname.startsWith('/api/')) return next();

  const file = await resolveFile(pathname);
  if (!file) return next();

  const ext = path.extname(file).toLowerCase();
  const immutable = pathname.startsWith('/assets/');
  c.header('Content-Type', MIME[ext] ?? 'application/octet-stream');
  c.header(
    'Cache-Control',
    immutable ? 'public, max-age=31536000, immutable' : 'public, max-age=3600',
  );
  const body = await fs.readFile(file);
  return c.body(body as unknown as ArrayBuffer, 200);
};

async function readIndexHtml(): Promise<string | null> {
  try {
    return await fs.readFile(path.join(DIST, 'index.html'), 'utf8');
  } catch {
    return null;
  }
}

export async function spaFallback(c: Context) {
  // Unknown API paths must stay JSON 404s, never the SPA shell.
  if (c.req.path.startsWith('/api/')) return c.notFound();
  const html = await readIndexHtml();
  if (!html) {
    return c.text(
      'AAGAAZ API is running. The web client has not been built yet — run "npm run build", or use "npm run dev" for the development server.',
      200,
    );
  }
  c.header('Content-Type', 'text/html; charset=utf-8');
  c.header('Cache-Control', 'no-cache');
  return c.html(html);
}
