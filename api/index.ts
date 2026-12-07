import { createExpressApp } from '../server.js';

let appPromise: Promise<any> | null = null;

function restoreApiRequestUrl(req: any) {
  try {
    const rawUrl = String(req?.url || '/api');
    const parsed = new URL(rawUrl, 'http://localhost');
    const subPath = parsed.searchParams.get('__path');
    if (subPath !== null) {
      parsed.searchParams.delete('__path');
      const qs = parsed.searchParams.toString();
      const cleanSub = subPath.replace(/^\/+/, '');
      req.url = `/api${cleanSub ? '/' + cleanSub : ''}${qs ? '?' + qs : ''}`;
    } else if (parsed.pathname === '/api/index') {
      const qs = parsed.searchParams.toString();
      req.url = `/api${qs ? '?' + qs : ''}`;
    }
  } catch {}
}

export default async function handler(req: any, res: any) {
  try {
    restoreApiRequestUrl(req);
    if (!appPromise) {
      appPromise = createExpressApp({
        enableWebSockets: false,
        serveStatic: false,
      }).then((created) => created.app);
    }
    const app = await appPromise;
    return app(req, res);
  } catch (err: any) {
    console.error('[Vercel API Error]:', err);
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json');
    res.end(
      JSON.stringify({
        success: false,
        error: err?.message || 'Vercel API initialization failed',
      })
    );
  }
}
