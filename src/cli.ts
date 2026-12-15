import * as fs from 'fs';
import * as path from 'path';
import { Command } from 'commander';
import { loadConfig } from './config.js';
import { CouncilConfig } from './types.js';
import { resolveRepoRoot } from './utils/paths.js';
import { CliContext } from './commands/shared.js';
import { registerProjectCommands } from './commands/project.js';
import { registerCouncilCommands } from './commands/council.js';
import { registerExecutionCommands } from './commands/execution.js';
import { registerReplayCommands } from './commands/replay.js';
import { registerReviewCommands } from './commands/review.js';
import { registerPolishCommands } from './commands/polish.js';
import { registerVetCommands } from './commands/vet.js';
import { registerSetupCommand } from './commands/setup.js';
import { registerBuildCommands } from './commands/build.js';

const repoRoot = resolveRepoRoot();

// The configuration is read on first use — which is always inside a command's action()
// wrapper — so a malformed .council/config.yml surfaces as one clean error line
// instead of a load-time stack trace. Memoized: one load per process, one source of truth.
let loadedConfig: CouncilConfig | undefined;
const context: CliContext = {
  repoRoot,
  get config(): CouncilConfig {
    if (!loadedConfig) loadedConfig = loadConfig(repoRoot);
    return loadedConfig;
  }
};

const program = new Command();
program
  .name('council')
  .description('Open Council — Autonomous Multi-Agent Deliberation & Execution Council')
  .version(JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8')).version);

registerProjectCommands(program, context);
registerCouncilCommands(program, context);
registerExecutionCommands(program, context);
registerReplayCommands(program, context);
registerReviewCommands(program, context);
registerPolishCommands(program);
registerVetCommands(program);
registerSetupCommand(program);
registerBuildCommands(program, context);

program.parseAsync(process.argv);
