import { Command } from 'commander';
import { spawn } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { getTemplatesDir } from '../config.js';
import { PipelineManager } from '../engine/pipeline.js';
import { SessionManager } from '../engine/session.js';
import { resolveGates, DEFAULT_GATE_TIMEOUT_SECONDS } from '../engine/gates.js';
import { OfficeServer } from '../office/server.js';
import { projectStateDir } from '../utils/paths.js';
import { logger } from '../utils/logger.js';
import { CliContext, action, copyDir } from './shared.js';
import { FULL_SEATS, PROVIDER_CLIS, PROVIDER_FIXES, ProviderId, SOLO_SEATS, SeatsPlan, describePlan, detectProviders, planSeats, renderConfig } from '../setup.js';
import { findConfigFile } from '../config.js';
import { formatChecks, lineupLines, preflight, readyProviders } from '../review/preflight.js';
import { openRouterApiKey, resolveVia } from '../openrouter/key.js';
import { OPENROUTER_RESEARCHERS } from '../openrouter/seats.js';
import { confirmSeats, formatConfirmFailure, formatSeatTable, seatSpecsForRepo, stampResolvedModels } from '../seats/confirm.js';
import { providerLabel } from '../engine/seats.js';

export type DoctorFix = { kind: 'install' | 'login' | 'model' | 'quota' | 'unknown'; command: string | null };

/** The one command that fixes a failed seat check, from the provider and the error text. */
export function doctorFix(provider: string, err: { message?: string; stderr?: string; stdout?: string; notInstalled?: boolean }): DoctorFix {
  const fixes = PROVIDER_FIXES[provider as ProviderId];
  if (!fixes) return { kind: 'unknown', command: null };
  if (err.notInstalled) return { kind: 'install', command: fixes.install };
  const text = `${err.message || ''}\n${err.stderr || ''}\n${err.stdout || ''}`;
  if (/\b429\b|quota|rate.?limit|resource.?exhausted|usage limit|limit reached/i.test(text)) return { kind: 'quota', command: 'wait for the usage limit to reset (`council review` runs without this seat until then)' };
  if (/not logged in|log ?in|unauthori[sz]ed|authenticat|\b401\b|\b403\b|sign in|credential|api key|subscription|expired/i.test(text)) return { kind: 'login', command: fixes.login };
  if (/model|\b404\b|not found|unknown|invalid|unsupported|not available/i.test(text)) return { kind: 'model', command: fixes.models };
  return { kind: 'unknown', command: null };
}

export function registerProjectCommands(program: Command, ctx: CliContext): void {
  program
    .command('init')
    .description('Initialize .council/ in the current repository, choosing a provider for each seat from the CLIs installed')
    .option('--solo', 'Put every seat on Claude Code (`latest`, which resolves to the newest Opus; Chief Architect with no tools)')
    .option('--full', 'Write the default three-CLI config (Antigravity, Claude Code, Grok) without detecting what is installed')
    .option('--quick', 'Quick profile: at most 4 rounds, tie-break from round 3, six-point review, shorter documents')
    .option('--force', 'Rewrite an existing .council/config.yml; personas, contracts and standards are left as they are')
    .action(action(async (options: { solo?: boolean; full?: boolean; quick?: boolean; force?: boolean }) => {
      const targetDir = path.join(ctx.repoRoot, '.council');
      const configFile = path.join(targetDir, 'config.yml');
      const exists = fs.existsSync(targetDir);
      if (exists && !options.force) {
        logger.warn('.council configuration already exists. Re-run with --force to rewrite config.yml for the CLIs installed now.');
        return;
      }
      const templates = getTemplatesDir();
      let plan: SeatsPlan;
      let detected: string[] = [];
      if (options.solo) {
        plan = { mode: 'solo', seats: { ...SOLO_SEATS }, notes: ['Solo mode requested: every seat runs on Claude Code.'] };
      } else if (options.full) {
        plan = { mode: 'full', seats: { ...FULL_SEATS }, notes: ['Full three-CLI config requested: Antigravity, Claude Code and Grok.'] };
      } else {
        const found = await detectProviders();
        detected = Array.from(found).map(id => `${id} (${PROVIDER_CLIS[id]})`);
        plan = planSeats(found);
      }
      const config = renderConfig(fs.readFileSync(path.join(templates, '.council', 'config.yml'), 'utf8'), plan, { profile: options.quick ? 'quick' : 'full', detected });

      if (!exists) {
        copyDir(path.join(templates, '.council'), targetDir);
        copyDir(path.join(templates, 'personas'), path.join(targetDir, 'personas'));
        copyDir(path.join(templates, 'references'), path.join(targetDir, 'references'));
        copyDir(path.join(templates, 'standards'), path.join(targetDir, 'standards'));
      }
      fs.writeFileSync(configFile, config, 'utf8');

      logger.success(exists ? 'Rewrote .council/config.yml.' : 'Initialized .council/ with configuration, constitution, personas, contracts, and engineering standards.');
      logger.info(`Seats (${plan.mode} mode${options.quick ? ', quick profile' : ''}):`);
      for (const line of describePlan(plan)) console.log(`  ${line}`);
      for (const note of plan.notes) logger.info(note);
      if (plan.mode === 'none') logger.warn('Install at least Claude Code, then run `council init --force`.');
      logger.info(`Harness state (backlog, sessions, worktrees) is stored in ${projectStateDir(ctx.repoRoot)}`);
      logger.info('Next: council doctor');
    }));

  program
    .command('doctor')
    .description('Confirm each seat\'s CLI version and exact model, print the seat table, and stop. No review, vet, polish or build is started. In a project it checks the configured seats; elsewhere it checks the seats a review would use')
    .option('--no-live', 'Only check that the CLIs are installed (no model calls). This does not confirm models, and a council command will not start on it')
    .option('--via <mode>', 'cli checks the CLIs. openrouter checks the one-key Claude, Gemini, and Grok models.')
    .action(action(async (options: { live: boolean; via?: string }) => {
      const via = resolveVia(options.via);
      if (via === 'openrouter') {
        if (!options.live) {
          if (!openRouterApiKey()) {
            logger.error('OpenRouter needs an API key. Set OPENROUTER_API_KEY, or run `council setup` and choose one-key mode.');
            process.exitCode = 1;
            return;
          }
          logger.info('An OpenRouter key is set. Models were not confirmed. A vet will not start until `council doctor --via openrouter` confirms Claude, Gemini, and Grok.');
          return;
        }
        const specs = OPENROUTER_RESEARCHERS.map(seat => ({ name: seat.model === 'family:claude' ? 'Claude' : seat.model === 'family:gemini' ? 'Gemini' : 'Grok', provider: seat.provider, model: seat.model }));
        const rows = await confirmSeats(specs);
        console.log(formatSeatTable(rows));
        if (rows.some(row => row.status !== 'confirmed')) {
          logger.error(formatConfirmFailure(rows));
          process.exitCode = 1;
          return;
        }
        logger.success('OpenRouter confirmed Claude, Gemini, and Grok. Nothing else was run. The three-CLI mode is still the default.');
        return;
      }
      if (!options.live) {
        logger.info('Installed only. Models were not confirmed. A council command will not start until `council doctor` confirms each seat.');
        const checks = await preflight({ ping: false });
        formatChecks(checks).forEach(line => console.log(line));
        if (!readyProviders(checks).length) process.exitCode = 1;
        return;
      }
      const specs = await seatSpecsForRepo(ctx.repoRoot);
      const configFile = findConfigFile(ctx.repoRoot);
      console.log(configFile
        ? `Seats read from ${configFile}`
        : 'No .council/config.yml or .councilmen/config.yml in this checkout. Seats are the ones the installed CLIs can hold. ~/.council is harness state, not seat config.');
      const rows = await confirmSeats(specs);
      console.log(formatSeatTable(rows));
      if (!findConfigFile(ctx.repoRoot)) {
        // A failed seat stays failed. Replanning from the seats that confirmed would hand it to another provider.
        if (rows.every(row => row.status === 'confirmed')) {
          const plan = planSeats(new Set(rows.map(row => row.provider)));
          stampResolvedModels(plan.seats, rows);
          lineupLines(plan, undefined, false).forEach((line, i) => (i === 0 ? logger.success(`A review here would seat ${line}`) : logger.warn(line)));
        }
        for (const id of ['claude-code', 'antigravity', 'grok-cli'] as ProviderId[]) {
          if (rows.some(row => row.provider === id)) continue;
          console.log(`  ${providerLabel(id)} is not seated. Fix: ${PROVIDER_FIXES[id].install}  then  ${PROVIDER_FIXES[id].login}`);
        }
      }
      if (rows.some(row => row.status !== 'confirmed')) {
        logger.error(formatConfirmFailure(rows, configFile));
        process.exitCode = 1;
        return;
      }
      logger.success('Every seated model was confirmed. Nothing else was run.');
    }));

  const backlog = program.command('backlog').description('Manage the agile council backlog (WIP limit from config)');

  backlog
    .command('add <title>')
    .description('Add a new item to the backlog')
    .option('-p, --priority <number>', 'Priority (1 = highest, 9 = lowest)', '5')
    .option('-k, --kind <type>', 'Kind (feature, bug, refactor)', 'feature')
    .option('-b, --body <text>', 'Detailed description of the item')
    .action(action((title: string, options: { priority: string; kind: string; body?: string }) => {
      const priority = parseInt(options.priority, 10);
      if (!Number.isInteger(priority) || priority < 1 || priority > 9) throw new Error('Priority must be an integer from 1 to 9.');
      if (!['feature', 'bug', 'refactor'].includes(options.kind)) throw new Error('Kind must be one of: feature, bug, refactor.');
      const item = new PipelineManager().addItem(title, priority, options.body || '', options.kind);
      logger.success(`Added item ${item.id}: "${item.title}" [Priority ${item.priority}]`);
    }));

  backlog
    .command('list')
    .description('List all backlog items')
    .option('--json', 'Print the items as a JSON array (id, title, status, priority, session)')
    .action(action((options: { json?: boolean }) => {
      const items = new PipelineManager().listItems();
      if (options.json) {
        const rows = items.map(({ id, title, status, priority, session }) => ({ id, title, status, priority, session: session ?? null }));
        console.log(JSON.stringify(rows, null, 2));
        return;
      }
      if (items.length === 0) {
        console.log('Backlog is empty.');
        return;
      }
      console.log('\nID   STATUS             PRIORITY  TITLE');
      console.log('------------------------------------------------------------');
      for (const item of items) {
        console.log(`${item.id.padEnd(4)} ${item.status.padEnd(18)} ${`p${item.priority}`.padEnd(9)} ${item.title}${item.session ? `  (${item.session})` : ''}`);
      }
      console.log('');
    }));

  program
    .command('status [session]')
    .description('Show session status (or list sessions)')
    .option('--json', 'Print the session list as a JSON array (session, status)')
    .action(action((sessionId?: string, options?: { json?: boolean }) => {
      const sessions = new SessionManager();
      if (!sessionId) {
        const ids = sessions.listSessions();
        if (options?.json) {
          const rows = ids.map((id) => ({ session: id, status: sessions.getStatus(id).status }));
          console.log(JSON.stringify(rows, null, 2));
          return;
        }
        if (ids.length === 0) console.log('No sessions.');
        for (const id of ids) console.log(`${id.padEnd(48)} ${sessions.getStatus(id).status}`);
        return;
      }
      const status = sessions.getStatus(sessionId);
      console.log(JSON.stringify({ session: sessionId, rounds: sessions.getRoundsDone(sessionId), ...status }, null, 2));
    }));

  program
    .command('gates')
    .description('preview verification gates')
    .action(action(() => {
      const gates = resolveGates(ctx.config);
      if (gates.length === 0) {
        console.log('No verification gates are configured. Nothing is verified before a pull request is opened.');
        return;
      }
      for (const gate of gates) {
        const timeoutSeconds = gate.timeout_seconds ?? DEFAULT_GATE_TIMEOUT_SECONDS;
        console.log([
          gate.name,
          gate.required !== false ? 'required' : 'advisory',
          `${timeoutSeconds}s`,
          gate.standard || 'project gate',
          gate.command
        ].join('  '));
      }
    }));

  program
    .command('office')
    .description('Launch the live retro pixel-art office web dashboard (localhost only)')
    .option('-p, --port <number>', 'Port to listen on (default: office.port from config)')
    .action(action(async (options: { port?: string }) => {
      const port = options.port ? parseInt(options.port, 10) : ctx.config.office.port;
      const actualPort = await new OfficeServer(ctx.config).start(port);
      if (ctx.config.office.auto_open) {
        const url = `http://localhost:${actualPort}`;
        const opener = process.platform === 'darwin' ? ['open', [url]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : ['xdg-open', [url]];
        spawn(opener[0] as string, opener[1] as string[], { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
      }
      console.log('Press Ctrl+C to stop office server.');
    }));
}
