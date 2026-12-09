import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { publicRoutes } from './routes/public';
import { adminRoutes } from './routes/admin';
import { serveBuiltApp, spaFallback } from './static';
import { AppError } from './repo';

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' data: https://fonts.gstatic.com",
  "img-src 'self' data: blob:",
  "connect-src 'self'",
  "worker-src 'self' blob:",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join('; ');

/**
 * The Hono application, separated from the server bootstrap so the automated
 * tests can exercise real routes through `app.request()` without binding a
 * port or touching the configured database.
 */
export function createApp(): Hono {
  const app = new Hono();

  app.use('*', async (c, next) => {
    await next();
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
    c.header('X-Frame-Options', 'DENY');
    c.header('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');
    c.header('Cross-Origin-Opener-Policy', 'same-origin');
    if (!c.req.path.startsWith('/api/')) c.header('Content-Security-Policy', CSP);
    if (c.req.path.startsWith('/api/admin/')) c.header('Cache-Control', 'no-store');
  });

  app.route('/api', publicRoutes);
  app.route('/api/admin', adminRoutes);

  app.use('*', serveBuiltApp);
  app.get('*', spaFallback);
  app.notFound((c) =>
    c.json({ error: { code: 'not_found', message: 'No such endpoint.' } }, 404),
  );

  app.onError((error, c) => {
    if (error instanceof AppError) {
      return c.json(
        {
          error: {
            code: error.code,
            message: error.message,
            ...(error.field ? { field: error.field } : {}),
          },
        },
        error.status as ContentfulStatusCode,
      );
    }
    if (error instanceof HTTPException) return error.getResponse();
    console.error('[aagaaz] unhandled error:', error);
    return c.json(
      {
        error: {
          code: 'internal_error',
          message: 'Something went wrong on our side. Please try again in a moment.',
        },
      },
      500,
    );
  });

  return app;
}
