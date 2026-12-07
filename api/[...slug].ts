import { createExpressApp } from '../server.js';

let appPromise: Promise<any> | null = null;

export default async function handler(req: any, res: any) {
  try {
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
