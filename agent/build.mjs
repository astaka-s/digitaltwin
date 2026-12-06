// Bundles the agent (its own code and the @platform packages) into dist/main.mjs,
// and writes dist/package.json listing the npm packages it needs at run time,
// pinned to the versions this repository was tested with.
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(fs.readFileSync(path.join(here, 'package.json'), 'utf8'));
const connectors = JSON.parse(fs.readFileSync(path.join(here, '../packages/connectors/package.json'), 'utf8'));
const runtimeDeps = { ...connectors.dependencies, ...pkg.dependencies };
const external = Object.keys(runtimeDeps).filter((d) => !d.startsWith('@platform/'));

fs.rmSync(path.join(here, 'dist'), { recursive: true, force: true });
await build({
  entryPoints: [path.join(here, 'src/main.ts')],
  outfile: path.join(here, 'dist/main.mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  external,
  // The workspace packages by path, so the build needs no npm install of the monorepo.
  alias: Object.fromEntries(['contracts', 'runtime', 'connectors'].map((p) => [`@platform/${p}`, path.join(here, `../packages/${p}/src/index.ts`)])),
  sourcemap: true,
  legalComments: 'none',
  logLevel: 'info',
});

const lock = JSON.parse(fs.readFileSync(path.join(here, '../package-lock.json'), 'utf8'));
const installed = (name) => lock.packages?.[`node_modules/${name}`]?.version ?? runtimeDeps[name];
fs.writeFileSync(
  path.join(here, 'dist/package.json'),
  JSON.stringify({ name: 'twin-site-agent', version: pkg.version, private: true, type: 'module', main: 'main.mjs', dependencies: Object.fromEntries(external.map((d) => [d, installed(d)])) }, null, 2),
);
console.log('agent: dist/main.mjs and dist/package.json');
