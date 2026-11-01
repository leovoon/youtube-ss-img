// Lean-compiled LineStack functions (lean/, built by Lasm to WebAssembly via
// the `@lasm/cli/vite` plugin). Importing this module mounts one Lean instance
// on a detached element; its `main` (lean/Main.lean) publishes synchronous JS
// functions on `element.lineStack`. Module evaluation waits for that (top-level
// await), so every export is a plain synchronous function once imported.
// Needs a DOM (`document`), so it runs in extension pages, not in Node.
import lean from '../lean/Main.lean?lasm';

const host = document.createElement('div');
await lean.mount(host);
const exported = host.lineStack;

export const clamp = exported.clamp;
export const hammingDistance = exported.hammingDistance;
