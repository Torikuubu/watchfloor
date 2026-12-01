// Builds Watchfloor from src/ into dist/.
//
//   src/index.html    page template with <!-- build:styles --> and <!-- build:scripts --> markers
//   src/styles/*.css  concatenated in file-name order
//   src/js/*.js       concatenated in file-name order and wrapped in one IIFE,
//                     so the fragments share one private scope (no globals)
//
// Outputs:
//   dist/index.html     full standalone page (open it directly, or host it anywhere static)
//   dist/artifact.html  same page without the <html>/<head>/<body> wrapper, for claude.ai artifacts
//
// Usage: node scripts/build.mjs [--check]
//   --check also parses the bundled script and fails on a syntax error.

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {fileURLToPath} from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(ROOT, 'src');
const DIST = path.join(ROOT, 'dist');

const read = p => fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
const list = (dir, ext) => fs.readdirSync(dir).filter(f => f.endsWith(ext)).sort();
// String.replace treats "$$", "$&" etc. specially, and the JS uses $$(...), so splice by index instead.
const put = (text, marker, value) => {
  const at = text.indexOf(marker);
  if (at < 0) throw new Error(`Template marker ${marker} is missing from src/index.html`);
  return text.slice(0, at) + value + text.slice(at + marker.length);
};

export function build({check = false} = {}){
  const css = list(path.join(SRC, 'styles'), '.css').map(f => read(path.join(SRC, 'styles', f))).join('');
  const js = list(path.join(SRC, 'js'), '.js').map(f => read(path.join(SRC, 'js', f))).join('');
  const bundle = `(function(){\n${js}})();\n`;
  if (check) new vm.Script(bundle, {filename:'watchfloor-bundle.js'}); // throws on syntax errors

  let page = read(path.join(SRC, 'index.html'));
  page = put(page, '<!-- build:styles -->', `<style>\n${css}</style>`);
  page = put(page, '<!-- build:scripts -->', `<script>\n${bundle}</script>`);

  const artifact = page
    .replace(/^<!doctype html>\n<html[^>]*>\n<head>\n<meta name="viewport"[^\n]*\n/, '')
    .replace('</head>\n<body>\n', '')
    .replace(/<\/body>\n<\/html>\n?$/, '');

  fs.mkdirSync(DIST, {recursive:true});
  fs.writeFileSync(path.join(DIST, 'index.html'), page);
  fs.writeFileSync(path.join(DIST, 'artifact.html'), artifact);
  return {css, js, page, artifact};
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)){
  const t = Date.now();
  try {
    const out = build({check:process.argv.includes('--check')});
    console.log(`Built dist/index.html (${(out.page.length / 1024).toFixed(0)} KB) and dist/artifact.html in ${Date.now() - t} ms`);
  } catch (e){
    console.error('Build failed:', e.message);
    process.exit(1);
  }
}
