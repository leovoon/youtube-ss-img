// `npm run proofs`: builds the LineStack Lake library (every theorem in
// LineStack/Proofs) with Lasm's bundled Lean 4.35.0, then runs Axioms.lean,
// which fails on `sorry` or any non-standard axiom.
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { provisionLean } from '@lasm/cli/src/managed-lean.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const { lake } = await provisionLean(join(root, 'LineStack.lean'), {
  modules: 'extended',
  progress: ({ stage }) => stage && console.error(`[lean] ${stage}`),
});
const env = { ...process.env };
for (const key of Object.keys(env)) if (/^(?:LEAN_|LAKE_|ELAN_)/.test(key)) delete env[key];
env.PATH = [dirname(lake), env.PATH].join(process.platform === 'win32' ? ';' : ':');
const run = (args) => execFileSync(lake, args, { cwd: root, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
process.stdout.write(run(['build', 'LineStack']));
const report = run(['env', 'lean', 'Axioms.lean']);
process.stdout.write(report);
if (/sorry/i.test(report)) throw new Error('a proof uses sorry');
