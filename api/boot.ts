import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { audioRoutes } from './routes/audio';

const app = new Hono();
const staticRoot = process.env.AUTOCRATE_STATIC_ROOT || './dist/public';
app.get('/api/health', c => c.json({ ok: true }));
app.route('/api/audio', audioRoutes);
app.all('/api/*', c => c.json({ error: 'Not Found' }, 404));
app.use('*', serveStatic({ root: staticRoot }));
app.get('*', serveStatic({ path: `${staticRoot}/index.html` }));
app.onError((error, c) => {
  console.error(error);
  return c.json({ error: 'Internal server error' }, 500);
});

const port = 3000;
serve({ fetch: app.fetch, port, hostname: process.env.AUTOCRATE_HOST || '127.0.0.1' }, info => {
  console.log(`AUTO_CRATE DIGGER listening on http://127.0.0.1:${info.port}`);
});
