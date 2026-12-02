// The Content-Security-Policy for the built page (ADR-0008). Scripts and the stylesheet are
// allowed by hash, never with 'unsafe-inline'. The only exception is style="" attributes,
// which the page uses for layout and colours; they cannot run code.
// apps/api/src/web.ts has the same function for the page the API serves; a test keeps them equal.
import crypto from 'node:crypto';

const hash = s => `'sha256-${crypto.createHash('sha256').update(s, 'utf8').digest('base64')}'`;

export function pageCsp(html){
  const scripts = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map(m => hash(m[1]));
  const styles = [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map(m => hash(m[1]));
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
