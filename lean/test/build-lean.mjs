// Builds lean/Main.lean for the browser exactly as the `@lasm/cli/vite`
// plugin does in `npm run build` (`lasm build --target browser --bundler`,
// same output directory node_modules/.vite/lasm/<hash>), so the Node tests
// run the Lean loader + Wasm that the extension ships. Lasm reuses its cached
// build when nothing changed. Prints nothing on success.
//   node lean/test/build-lean.mjs
import { spawnSync } from 'node:child_process';
import { leanBuild } from './lean-build-path.mjs';

const { source, output, cli } = leanBuild();
const result = spawnSync(process.execPath, [cli, 'build', source, '--target', 'browser', '--bundler', '--output', output], {
  cwd: new URL('..', import.meta.url),
  encoding: 'utf8',
  env: { ...process.env, CI: process.env.CI ?? '', BROWSER: 'none' },
});
if (result.status !== 0) {
  process.stderr.write(result.stdout + result.stderr);
  process.exit(result.status ?? 1);
}
