'use strict';
// One Opus arm. `single` is one research call. `opus3` is three research calls and one merge.
// Same prompt, same web-only permission mode, and the same JSON schema as `council vet`.
const fs = require('fs');
const path = require('path');

const repo = path.join(__dirname, '..', '..', '..');
const { ClaudeCodeAdapter } = require(path.join(repo, 'dist', 'adapters', 'claude-code.js'));
const { researchPrompt, synthesisPrompt } = require(path.join(repo, 'dist', 'vet', 'prompts.js'));
const { parseVetReport } = require(path.join(repo, 'dist', 'vet', 'schema.js'));

async function main() {
  const [mode, ideaFile, model, outDir] = process.argv.slice(2);
  const idea = fs.readFileSync(ideaFile, 'utf8');
  const adapter = new ClaudeCodeAdapter();
  const timeoutSeconds = Number(process.env.MODEL_TIMEOUT || 900);
  const run = prompt => adapter.runPrompt(prompt, { cwd: outDir, model, permissionMode: 'research', timeoutSeconds });
  let text;
  if (mode === 'opus3') {
    const answers = [];
    for (let i = 0; i < 3; i++) answers.push(await run(researchPrompt(idea)));
    text = await run(synthesisPrompt(idea, answers.map((t, i) => ({ label: String.fromCharCode(65 + i), text: t }))));
  } else {
    text = await run(researchPrompt(idea));
  }
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'answer.md'), text);
  const report = parseVetReport(text);
  if (!report) process.exit(2);
  fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(report, null, 2) + '\n');
}

main().catch(err => {
  console.error(err && err.message ? err.message : err);
  process.exit(1);
});
