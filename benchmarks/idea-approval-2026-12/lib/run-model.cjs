'use strict';
// One Opus arm. `single` is one research call. `opus3` is three research calls and one merge.
// Same prompt, same web-only permission mode, and the same JSON schema as `council vet`.
const fs = require('fs');
const path = require('path');

const repo = path.join(__dirname, '..', '..', '..');
const { ClaudeCodeAdapter } = require(path.join(repo, 'dist', 'adapters', 'claude-code.js'));
const { researchPrompt, synthesisPrompt } = require(path.join(repo, 'dist', 'vet', 'prompts.js'));
const { parseVetReport } = require(path.join(repo, 'dist', 'vet', 'schema.js'));
const { applyGoCriteria } = require(path.join(repo, 'dist', 'vet', 'go-criteria.js'));

async function main() {
  const [mode, ideaFile, model, outDir] = process.argv.slice(2);
  const idea = fs.readFileSync(ideaFile, 'utf8');
  const adapter = new ClaudeCodeAdapter();
  const timeoutSeconds = Number(process.env.MODEL_TIMEOUT || 900);
  fs.mkdirSync(outDir, { recursive: true });
  const run = (prompt, name) => adapter.runPrompt(prompt, {
    cwd: outDir, model, permissionMode: 'research', timeoutSeconds,
    trace: { dir: outDir, name }
  });
  let text;
  if (mode === 'opus3') {
    const answers = [];
    for (let i = 0; i < 3; i++) answers.push(await run(researchPrompt(idea), `opus3-${i + 1}`));
    text = await run(synthesisPrompt(idea, answers.map((t, i) => ({ label: String.fromCharCode(65 + i), text: t }))), 'opus3-merge');
  } else {
    text = await run(researchPrompt(idea), 'single');
  }
  fs.writeFileSync(path.join(outDir, 'answer.md'), text);
  const parsed = parseVetReport(text);
  if (!parsed) process.exit(2);
  const report = applyGoCriteria(parsed);
  fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(report, null, 2) + '\n');
}

main().catch(err => {
  console.error(err && err.message ? err.message : err);
  process.exit(1);
});
