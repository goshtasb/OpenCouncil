'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { SYSTEM } = require('./prompts.cjs');

const REPO = path.join(__dirname, '..', '..', '..');

function dist(rel) {
  return require(path.join(REPO, 'dist', rel));
}

function adapterFor(provider) {
  const { withTransientRetry } = dist('adapters/base.js');
  if (provider === 'claude-code') {
    const { ClaudeCodeAdapter } = dist('adapters/claude-code.js');
    return withTransientRetry(new ClaudeCodeAdapter());
  }
  if (provider === 'grok-cli') {
    const { GrokCliAdapter } = dist('adapters/grok-cli.js');
    return withTransientRetry(new GrokCliAdapter());
  }
  if (provider === 'antigravity') {
    const { AcpAdapter } = dist('adapters/acp.js');
    const { acpModelConfig } = dist('adapters/antigravity.js');
    // Refuse every tool ask. Antigravity cannot prove tools are off; an empty cwd and a
    // refuse-all policy are the harness's control. The prompt also forbids lookup.
    return withTransientRetry(new AcpAdapter({
      name: 'antigravity',
      command: 'agy',
      args: ['acp'],
      configFor: (advertised, options) => acpModelConfig(options.model, advertised),
      permissionPolicy: () => false
    }));
  }
  throw new Error(`no adapter for ${provider}`);
}

function unwrap(provider, stdout) {
  const raw = String(stdout || '');
  const trimmed = raw.trim();
  if (provider !== 'claude-code' || !trimmed.startsWith('{')) return { text: raw, usage: null };
  try {
    const obj = JSON.parse(trimmed);
    if (obj && typeof obj === 'object' && (typeof obj.result === 'string' || typeof obj.text === 'string')) {
      if (obj.is_error) throw new Error(String(obj.result || obj.error || 'claude returned is_error').slice(0, 400));
      const text = typeof obj.result === 'string' && obj.result.trim() ? obj.result : obj.text;
      return {
        text: String(text || ''),
        usage: {
          total_cost_usd: typeof obj.total_cost_usd === 'number' ? obj.total_cost_usd : null,
          model: typeof obj.model === 'string' ? obj.model : ''
        }
      };
    }
  } catch (err) {
    if (/is_error|claude returned/.test(String(err.message))) throw err;
  }
  return { text: raw, usage: null };
}

/**
 * One no-tool call. Writes prompt.md before the call and answer.md plus meta.json after it.
 * The adapter also writes seat-<name>.raw.txt, including a failed attempt.
 */
async function runCall({ provider, model, prompt, dir, name, timeoutSeconds }) {
  fs.mkdirSync(dir, { recursive: true });
  const promptPath = path.join(dir, 'prompt.md');
  fs.writeFileSync(promptPath, prompt);
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'spec-ambiguity-'));
  const started = Date.now();
  const adapter = adapterFor(provider);
  try {
    const stdout = await adapter.runPrompt(prompt, {
      cwd,
      model,
      systemPrompt: SYSTEM,
      timeoutSeconds: timeoutSeconds || Number(process.env.MODEL_TIMEOUT || 900),
      trace: { dir, name },
      appendArgs: provider === 'claude-code' ? ['--output-format', 'json'] : undefined
    });
    const unwrapped = unwrap(provider, stdout);
    fs.writeFileSync(path.join(dir, 'answer.md'), unwrapped.text);
    const meta = {
      provider,
      model,
      name,
      duration_ms: Date.now() - started,
      usage: unwrapped.usage
    };
    fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify(meta, null, 2) + '\n');
    return { text: unwrapped.text, meta };
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
}

module.exports = { runCall, unwrap, adapterFor };
