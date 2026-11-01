// Loads the Lean (Lasm) chunk that `npm run build` emitted into
// .output/chrome-mv3 (see load-artifact.mjs) and calls its exports from Node.
//   npm run build && node lean/test/artifact-smoke.mjs
import assert from 'node:assert/strict';
import { loadLeanArtifact } from './load-artifact.mjs';

const { lean, chunk, loadMs } = await loadLeanArtifact();

assert.equal(lean.clamp(-5, 0, 10), 0);
assert.equal(lean.clamp(15, 0, 10), 10);
assert.equal(lean.clamp(0.25, -1, 1), 0.25);
assert.equal(lean.hammingDistance('0101', '0110'), 2);
assert.equal(lean.hammingDistance('1111', '1111'), 0);
assert.equal(lean.hammingDistance('', ''), Infinity);
assert.equal(lean.hammingDistance('01', '011'), Infinity);
assert.equal(lean.hammingDistance(1, '1'), Infinity);
console.log(`lean-core artifact ok (${chunk}, loaded in ${loadMs.toFixed(1)} ms)`);
