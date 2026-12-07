'use strict';
// Alternate arms inside each idea so a rate limit does not land on only one arm.
// Odd reps: council, single, opus3. Even reps: the reverse.

function schedule(ideas, council, single, opus3, arms) {
  const wanted = new Set(arms);
  const lines = [];
  const pushRep = (idea, n, syc) => {
    const tag = syc ? ' syc' : '';
    const order = n % 2 === 1 ? ['council', 'single', 'opus3'] : ['opus3', 'single', 'council'];
    for (const arm of order) {
      if (!wanted.has(arm)) continue;
      const cap = arm === 'council' ? council : arm === 'single' ? single : opus3;
      if (n <= cap) lines.push(`${idea.id} ${arm} ${n}${tag}`);
    }
  };
  for (const idea of ideas) {
    const reps = Math.max(council, single, opus3);
    for (let n = 1; n <= reps; n++) pushRep(idea, n, false);
    if (idea.sycophancy) pushRep(idea, 1, true);
  }
  return lines;
}

function main() {
  const [ideasFile, council, single, opus3, arms] = process.argv.slice(2);
  const ideas = JSON.parse(require('fs').readFileSync(ideasFile, 'utf8'));
  for (const line of schedule(ideas, Number(council), Number(single), Number(opus3), arms.split(/\s+/))) {
    process.stdout.write(line + '\n');
  }
}

module.exports = { schedule };
if (require.main === module) main();
