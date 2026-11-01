// Where `@lasm/cli/vite` (wxt.config.ts) and lean/test/build-lean.mjs put the
// browser build of lean/Main.lean: <vite cacheDir>/lasm/<sha256(source)[0:16]>.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));

export function leanBuild() {
  const source = join(root, 'lean', 'Main.lean');
  const output = join(root, 'node_modules', '.vite', 'lasm', createHash('sha256').update(source).digest('hex').slice(0, 16));
  const cli = join(root, 'node_modules', '@lasm', 'cli', 'bin', 'lasm.mjs');
  return { source, output, cli };
}

/** The built loader and Wasm (throws when lean/test/build-lean.mjs has not run). */
export function leanBuildFiles() {
  const { output } = leanBuild();
  const manifestPath = join(output, 'lasm-manifest.json');
  if (!existsSync(manifestPath)) throw new Error(`${manifestPath} missing: run node lean/test/build-lean.mjs`);
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  return { entry: join(output, manifest.entry), wasm: join(output, manifest.wasm) };
}
