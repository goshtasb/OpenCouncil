'use strict';
// One line per run. Odd repetitions lead with the council, even ones with the single arm,
// so a rate limit or a slow hour does not land on the same arm every time.

function schedule(tasks, council, single, arms) {
  const set = new Set(arms);
  const reps = Math.max(set.has('council') ? council : 0, set.has('single') ? single : 0);
  const lines = [];
  for (let n = 1; n <= reps; n++) {
    for (const task of tasks) {
      const order = n % 2 === 1 ? ['council', 'single'] : ['single', 'council'];
      for (const arm of order) {
        if (!set.has(arm)) continue;
        if (arm === 'council' && n > council) continue;
        if (arm === 'single' && n > single) continue;
        lines.push(`${task} ${arm} ${n}`);
      }
    }
  }
  return lines;
}

module.exports = { schedule };

if (require.main === module) {
  const [taskList, council, single, armList] = process.argv.slice(2);
  const lines = schedule(taskList.split(/\s+/), Number(council), Number(single), armList.split(/\s+/));
  if (lines.length) process.stdout.write(lines.join('\n') + '\n');
}
