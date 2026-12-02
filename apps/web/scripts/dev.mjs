// Local dev server: builds once, serves dist/ on http://127.0.0.1:5173 and rebuilds when src/ changes.
// No dependencies. Reload the browser after a rebuild.
//   node scripts/dev.mjs         the page runs on its own sample data (as published)
//   node scripts/dev.mjs --api   the page signs in and loads incidents and alerts from the API; requests to
//                                /api/ and /auth/ are forwarded to the API on 127.0.0.1:API_PORT (8787)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {build} from './build.mjs';
import {PROXIED, forwards, FORWARD_HEADERS} from './proxy-rules.mjs';
import {pageCsp} from './csp.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const API_MODE = process.argv.includes('--api');
// API mode builds into its own folder so `pnpm check` (which writes dist/) cannot swap the page under it.
// DIST_NAME (a plain folder name under dist/) gives another one, e.g. for the browser tests next to a running dev server.
const DIST_NAME = /^[\w-]{1,40}$/.test(process.env.DIST_NAME || '') ? process.env.DIST_NAME : null;
const DIST = path.join(ROOT, 'dist', ...(DIST_NAME ? [DIST_NAME] : API_MODE ? ['api-mode'] : []));
const PORT = Number(process.env.PORT) || 5173;
const API_PORT = Number(process.env.API_PORT) || 8787;
const TYPES = {'.html':'text/html; charset=utf-8', '.js':'text/javascript', '.css':'text/css', '.json':'application/json', '.svg':'image/svg+xml', '.png':'image/png'};

const rebuild = () => {
  try { build({check:true, dataMode:API_MODE ? 'api' : 'browser', outDir:DIST}); console.log(new Date().toLocaleTimeString(), 'rebuilt'); }
  catch (e){ console.error(new Date().toLocaleTimeString(), 'build failed:', e.message); }
};
rebuild();

let timer = null;
fs.watch(path.join(ROOT, 'src'), {recursive:true}, () => { clearTimeout(timer); timer = setTimeout(rebuild, 120); });

// Same origin for the page, the API and sign-in, so the browser needs no CORS and the session
// cookie belongs to this origin. Reads pass; the writes allowed are listed in proxy-rules.mjs.
const FORWARD = FORWARD_HEADERS;
function proxyApi(req, res){
  if (!forwards(req.method, req.url)){ res.writeHead(405, {'Content-Type':'application/json'}); res.end('{"error":{"code":"bad_request","message":"The dev proxy does not forward this request (see scripts/proxy-rules.mjs)."}}'); return; }
  const headers = Object.fromEntries(FORWARD.filter(h => req.headers[h] !== undefined).map(h => [h, req.headers[h]]));
  const up = http.request({host:'127.0.0.1', port:API_PORT, path:req.url, method:req.method, headers}, r => {
    res.writeHead(r.statusCode || 502, r.headers); r.pipe(res);
  });
  up.on('error', () => {
    // A stream already under way (live updates) when the API stops: just end it; the page reconnects
    if (res.headersSent){ res.destroy(); return; }
    res.writeHead(502, {'Content-Type':'application/json'}); res.end('{"error":{"code":"internal","message":"The API is not running on 127.0.0.1:' + API_PORT + '."}}'); });
  req.pipe(up);
}

http.createServer((req, res) => {
  if (API_MODE && PROXIED.test(req.url || '')) return proxyApi(req, res);
  const url = decodeURIComponent((req.url || '/').split('?')[0]);
  const file = path.normalize(path.join(DIST, url === '/' ? 'index.html' : url));
  if (!file.startsWith(DIST)){ res.writeHead(403); res.end('Forbidden'); return; }
  fs.readFile(file, (err, data) => {
    if (err){ res.writeHead(404); res.end('Not found'); return; }
    // API mode: the same Content-Security-Policy the API sends with the page when hosted (ADR-0008)
    const csp = API_MODE && path.extname(file) === '.html' ? {'Content-Security-Policy':pageCsp(data.toString('utf8'))} : {};
    res.writeHead(200, {'Content-Type':TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control':'no-store', ...csp});
    res.end(data);
  });
}).listen(PORT, '127.0.0.1', () => console.log(`Watchfloor dev server: http://127.0.0.1:${PORT}${API_MODE ? ` (API mode, forwarding /api/ to 127.0.0.1:${API_PORT})` : ''}`));
