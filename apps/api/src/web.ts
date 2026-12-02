/* The web page, served by the API when WEB_DIR is set (ADR-0008), so the page, the API and
   sign-in share one origin. The Content-Security-Policy allows the page's own inline script
   and stylesheet by hash, never with 'unsafe-inline'; only style="" attributes are allowed
   inline (they cannot run code). Same function as apps/web/scripts/csp.mjs; a test keeps
   the two equal. */
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const hash = (s: string) => `'sha256-${createHash('sha256').update(s, 'utf8').digest('base64')}'`;

export function pageCsp(html: string) {
  const scripts = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map(m => hash(m[1]!));
  const styles = [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map(m => hash(m[1]!));
  return [
    "default-src 'none'",
    `script-src ${[...scripts, 'https://cdnjs.cloudflare.com', 'https://cdn.jsdelivr.net'].join(' ')}`,
    `style-src ${[...styles, 'https://fonts.googleapis.com'].join(' ')}`,
    "style-src-attr 'unsafe-inline'",
    'font-src https://fonts.gstatic.com',
    "img-src 'self' data: blob:",
    "connect-src 'self'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "object-src 'none'",
  ].join('; ');
}

export interface WebPage {html: Buffer; csp: string}
// Reads the built page once at start-up; fails loudly if it is missing
export function loadWebPage(dir: string): WebPage {
  const file = path.join(dir, 'index.html');
  if (!fs.existsSync(file)) throw new Error(`WEB_DIR: no index.html in that folder. Build it with: pnpm --filter @watchfloor/web run build:api`);
  const html = fs.readFileSync(file);
  if (!html.includes('/api/v1/me')) throw new Error('WEB_DIR: that index.html is not the API-mode build. Build it with: pnpm --filter @watchfloor/web run build:api');
  return {html, csp: pageCsp(html.toString('utf8'))};
}
