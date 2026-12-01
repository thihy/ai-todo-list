import { githubManifest } from './manifest.js';

// This package exposes main-process AI capabilities only; no editor payload
// is loaded because the manifest contributes no renderer entries.
export default { manifest: githubManifest };
