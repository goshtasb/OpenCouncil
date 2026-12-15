#!/usr/bin/env node

// Idea commands are plain Node. The code council shells out through a POSIX sh
// for gates, git, and project commands, so those stay on WSL when the host is Windows.
const POSIX_ONLY = new Set([
  'init', 'backlog', 'gates', 'status', 'office',
  'build', 'open', 'deliberate', 'draft', 'ask', 'tiebreak', 'architect-review',
  'signoff', 'finalize', 'prd', 'approve', 'handoff', 'run', 'replay', 'review'
]);

function userArgs() {
  // `node bin/council.js vet` keeps this file at argv[1].
  // `node -e <script> -- vet` (the platform test) strips -e and --, so argv[1] is the command.
  const direct = require.main === module;
  return direct ? process.argv.slice(2) : process.argv.slice(1);
}

function commandName(args) {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--') continue;
    if (arg === '--help' || arg === '-h' || arg === '--version' || arg === '-V') return '';
    if (arg.startsWith('-')) {
      if (!arg.includes('=') && args[i + 1] && !args[i + 1].startsWith('-')) i++;
      continue;
    }
    return arg;
  }
  return '';
}

function asksForHelp(args) {
  return args.some(arg => arg === '--help' || arg === '-h' || arg === '--version' || arg === '-V');
}

const args = userArgs();
const command = commandName(args);
if (process.platform === 'win32' && POSIX_ONLY.has(command) && !asksForHelp(args)) {
  console.error(
    `\`council ${command}\` needs a POSIX shell. On Windows, run it inside WSL.\n` +
    'These commands run in Windows itself: council vet, council polish, council doctor, and council setup.'
  );
  process.exit(1);
}

import('../dist/cli.js').catch((err) => {
  console.error('Failed to run Open Council:', err);
  process.exit(1);
});
