'use strict';
// Real seat. Web search and web fetch only, via the product research mode.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { REPO } = require('./config.cjs');

async function runSeat(spec) {
  const { getAdapter } = require(path.join(REPO, 'dist', 'adapters', 'registry.js'));
  const adapter = getAdapter(spec.provider);
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'oc-vet-split-'));
  const started = Date.now();
  try {
    const text = await adapter.runPrompt(spec.prompt, {
      cwd,
      model: spec.model,
      systemPrompt: spec.system,
      timeoutSeconds: spec.timeoutSeconds || 900,
      permissionMode: 'research',
      trace: spec.traceDir ? { dir: spec.traceDir, name: spec.role } : undefined
    });
    return { text, seconds: (Date.now() - started) / 1000, stub: false };
  } finally {
    try { fs.rmSync(cwd, { recursive: true, force: true }); } catch { /* the temp dir is empty */ }
  }
}

module.exports = { runSeat };
