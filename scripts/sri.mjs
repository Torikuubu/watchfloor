// Prints Subresource Integrity hashes for every external <script src> in src/index.html,
// and fails if a hash in the template no longer matches what the CDN serves.
//
// Usage: node scripts/sri.mjs        (needs network access)

import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = fs.readFileSync(path.join(ROOT, 'src', 'index.html'), 'utf8');
const tags = [...html.matchAll(/<script\s+src="(https:[^"]+)"([^>]*)>/g)];
let bad = 0;
for (const [, url, rest] of tags){
  const res = await fetch(url);
  if (!res.ok){ console.error(`${url}: HTTP ${res.status}`); bad++; continue; }
  const hash = 'sha384-' + crypto.createHash('sha384').update(Buffer.from(await res.arrayBuffer())).digest('base64');
  const have = (rest.match(/integrity="([^"]+)"/) || [])[1];
  const ok = have === hash;
  if (!ok) bad++;
  console.log(`${ok ? 'OK  ' : 'DIFF'} ${url}\n     ${hash}${ok ? '' : `\n     template has: ${have || '(none)'}`}`);
}
process.exit(bad ? 1 : 0);
