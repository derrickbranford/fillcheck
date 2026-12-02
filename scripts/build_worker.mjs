// Bundle functions/api/cg/[[path]].js into a single _worker.js (Pages advanced mode) for direct-upload deploys.
import fs from 'fs';
const src = fs.readFileSync(new URL('../functions/api/cg/[[path]].js', import.meta.url), 'utf8').replace('export async function onRequestGet', 'async function cgProxy');
const out = `${src}
export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/cg/')) {
      if (request.method !== 'GET') return new Response('method not allowed', { status: 405 });
      const path = url.pathname.slice('/api/cg/'.length).split('/').filter(Boolean);
      try { return await cgProxy({ request, env, params: { path } }); }
      catch (e) { return new Response(JSON.stringify({ error: String(e.message || e) }), { status: 502, headers: { 'content-type': 'application/json' } }); }
    }
    return env.ASSETS.fetch(request);
  },
};
`;
fs.mkdirSync(new URL('../dist-worker/', import.meta.url), { recursive: true });
fs.writeFileSync(new URL('../dist-worker/_worker.js', import.meta.url), out);
console.log('wrote dist-worker/_worker.js', out.length);
