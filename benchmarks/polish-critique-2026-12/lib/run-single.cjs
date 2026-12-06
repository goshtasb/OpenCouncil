#!/usr/bin/env node
'use strict';
// One critic, the same prompt and the same no-tool Claude adapter `council polish` uses.
// Only the model differs: this is the single arm, not a second prompt.
const fs = require('fs');
const os = require('os');
const path = require('path');

const repo = path.join(__dirname, '..', '..', '..');
const { critiquePrompt, POLISH_SYSTEM_PROMPT } = require(path.join(repo, 'dist', 'polish', 'prompts.js'));
const { ClaudeCodeAdapter } = require(path.join(repo, 'dist', 'adapters', 'claude-code.js'));

const [specPath, model, dest] = process.argv.slice(2);
if (!specPath || !model || !dest) {
  console.error('Usage: node run-single.cjs <spec.md> <model> <answer.md>');
  process.exit(1);
}

(async () => {
  const spec = fs.readFileSync(specPath, 'utf8');
  const prompt = critiquePrompt(spec);
  fs.writeFileSync(path.join(path.dirname(dest), 'prompt.md'), prompt, 'utf8');
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'polish-single-'));
  try {
    const text = await new ClaudeCodeAdapter().runPrompt(prompt, {
      cwd,
      model,
      systemPrompt: POLISH_SYSTEM_PROMPT,
      timeoutSeconds: Number(process.env.SINGLE_TIMEOUT || 600)
    });
    fs.writeFileSync(dest, text, 'utf8');
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
})().catch(err => {
  console.error(err && err.stack ? err.stack : err);
  process.exit(1);
});
