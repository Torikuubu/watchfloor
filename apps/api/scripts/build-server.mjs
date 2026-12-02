// Bundles the API into one file for the container image (ADR-0008): dist/server.mjs.
// Everything is bundled except the Prisma client (it carries a native query engine and the
// client generated from the schema), so the image needs no TypeScript runner and almost no
// node_modules.   pnpm --filter @watchfloor/api run build
import {build} from 'esbuild';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const result = await build({
  entryPoints: [path.join(ROOT, 'src', 'server.ts')],
  outfile: path.join(ROOT, 'dist', 'server.mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  sourcemap: 'linked',
  legalComments: 'linked',
  // The Prisma client stays a package; pg's optional native driver is never used
  external: ['@prisma/client', '.prisma/client', 'pg-native'],
  // Some bundled packages are CommonJS and expect require, __filename and __dirname
  banner: {js: [
    "import {createRequire as __wfRequire} from 'node:module';",
    "import {fileURLToPath as __wfPath} from 'node:url';",
    "import {dirname as __wfDir} from 'node:path';",
    'const require = __wfRequire(import.meta.url);',
    'const __filename = __wfPath(import.meta.url);',
    'const __dirname = __wfDir(__filename);',
  ].join('\n')},
  metafile: true,
  logLevel: 'warning',
});
const bytes = Object.values(result.metafile.outputs).reduce((n, o) => n + o.bytes, 0);
console.log(`Built dist/server.mjs (${(bytes / 1024 / 1024).toFixed(1)} MB with source map and licences)`);
