// Local dev server: builds once, serves dist/ on http://127.0.0.1:5173 and rebuilds when src/ changes.
// No dependencies. Reload the browser after a rebuild.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {build} from './build.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const PORT = Number(process.env.PORT) || 5173;
const TYPES = {'.html':'text/html; charset=utf-8', '.js':'text/javascript', '.css':'text/css', '.json':'application/json', '.svg':'image/svg+xml', '.png':'image/png'};

const rebuild = () => {
  try { build({check:true}); console.log(new Date().toLocaleTimeString(), 'rebuilt'); }
  catch (e){ console.error(new Date().toLocaleTimeString(), 'build failed:', e.message); }
};
rebuild();

let timer = null;
fs.watch(path.join(ROOT, 'src'), {recursive:true}, () => { clearTimeout(timer); timer = setTimeout(rebuild, 120); });

http.createServer((req, res) => {
  const url = decodeURIComponent((req.url || '/').split('?')[0]);
  const file = path.normalize(path.join(DIST, url === '/' ? 'index.html' : url));
  if (!file.startsWith(DIST)){ res.writeHead(403); res.end('Forbidden'); return; }
  fs.readFile(file, (err, data) => {
    if (err){ res.writeHead(404); res.end('Not found'); return; }
    res.writeHead(200, {'Content-Type':TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control':'no-store'});
    res.end(data);
  });
}).listen(PORT, '127.0.0.1', () => console.log(`Watchfloor dev server: http://127.0.0.1:${PORT}`));
