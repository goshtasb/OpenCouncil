import { Command } from 'commander';
import * as fs from 'fs';
import chalk from 'chalk';
import { getAdapter } from '../adapters/registry.js';
import { DEFAULT_MODELS, ProviderId } from '../setup.js';
import { logger } from '../utils/logger.js';
import { confirmedSeats, confirmSeats, formatConfirmFailure, formatSeatTable } from '../seats/confirm.js';
import { formatCost } from '../openrouter/cost.js';
import { resolveVia } from '../openrouter/key.js';
import { OPENROUTER_MERGER, OPENROUTER_RESEARCHERS } from '../openrouter/seats.js';
import { DEFAULT_VET_MERGER, DEFAULT_VET_RESEARCHERS, VetSeat, plannedCalls, runVet, seatName } from '../vet/vet.js';
import { action, readStdin } from './shared.js';

function parseSeat(spec: string): VetSeat {
  const [provider, model] = spec.trim().split('=').map(s => s.trim());
  if (!provider) throw new Error(`"${spec}" is not a seat. Use a provider such as claude-code, antigravity or grok-cli, optionally with =model.`);
  getAdapter(provider);
  return { provider, model: model || DEFAULT_MODELS[provider as ProviderId] };
}

export function registerVetCommands(program: Command): void {
  program
    .command('vet [idea...]')
    .description('Research an idea and write Idea breakdown, Strong parts, Weak parts, Research, and one go / no-go / conditional verdict, in that order. Each seat may search the web and may not read local files or write. This is not `council approve`, which releases a document a human already signed.')
    .option('-f, --file <path>', 'Read the idea from this file (or pipe it on stdin)')
    .option('--researchers <list>', `Comma-separated seats, each provider[=model] (default ${DEFAULT_VET_RESEARCHERS.map(s => s.provider).join(',')})`)
    .option('--merger <seat>', `Who merges, provider[=model] (default ${DEFAULT_VET_MERGER.provider}=${DEFAULT_VET_MERGER.model})`)
    .option('--preflight', 'Confirm each seat\'s CLI version and exact model, then stop. No idea is researched.')
    .option('--allow-missing-seats', 'Merge anyway when a seat gives no usable report or fails the model check. vet.md says so. A seat that runs still has to pass the model check. Off by default.')
    .option('-o, --out <dir>', 'Write vet.md, each research brief, vet.json, and each seat\'s raw output here (default ~/.council/vet/<id>/)')
    .option('--timeout <seconds>', 'Seconds for each seat call (default 900). Research seats run together, then the merge.')
    .option('--via <mode>', 'cli (default) uses the three CLIs. openrouter uses one OPENROUTER_API_KEY for Claude, Gemini, and Grok.')
    .action(action(async (words: string[], options: { file?: string; researchers?: string; merger?: string; out?: string; preflight?: boolean; allowMissingSeats?: boolean; timeout?: string; via?: string }) => {
      const via = resolveVia(options.via);
      const wanted = options.researchers
        ? options.researchers.split(',').filter(s => s.trim()).map(parseSeat)
        : (via === 'openrouter' ? OPENROUTER_RESEARCHERS : DEFAULT_VET_RESEARCHERS);
      const merger = options.merger ? parseSeat(options.merger) : (via === 'openrouter' ? OPENROUTER_MERGER : DEFAULT_VET_MERGER);
      const specs = [...wanted.map(seat => ({ name: seatName(seat), provider: seat.provider, model: seat.model || '' })), { name: seatName(merger), provider: merger.provider, model: merger.model || '' }];
      const checks = await confirmSeats(specs);
      const table = formatSeatTable(checks);
      console.log(table);
      const failed = checks.filter(row => row.status !== 'confirmed');
      if (options.preflight) {
        if (failed.length) throw new Error(formatConfirmFailure(checks));
        logger.info('Model check passed. Every seat\'s model was confirmed. No idea was researched.');
        return;
      }
      const mergerFailed = checks.some(row => row.status !== 'confirmed' && row.provider === merger.provider && row.requestedModel === (merger.model || ''));
      if (failed.length && (!options.allowMissingSeats || mergerFailed)) throw new Error(formatConfirmFailure(checks));
      const researchers = confirmedSeats(wanted, checks);
      const readyMerger = confirmedSeats([merger], checks)[0] || merger;
      if (!researchers.length) throw new Error(formatConfirmFailure(checks));
      let idea = words.join(' ').trim();
      if (!idea && options.file) idea = fs.readFileSync(options.file, 'utf8');
      if (!idea) idea = await readStdin();
      logger.info(`Researchers: ${researchers.map(seatName).join(', ')}. Merger: ${seatName(readyMerger)}. ${plannedCalls(researchers.length)} model calls, with web search and no local file reads.`);
      const timeoutSeconds = options.timeout === undefined ? undefined : Number(options.timeout);
      if (timeoutSeconds !== undefined && (!Number.isFinite(timeoutSeconds) || timeoutSeconds <= 0)) {
        throw new Error(`--timeout must be a positive number of seconds, not "${options.timeout}".`);
      }
      const result = await runVet(idea, {
        researchers, merger: readyMerger, outDir: options.out, allowMissingSeats: options.allowMissingSeats === true,
        dropped: failed.map(row => `${row.seat}: ${row.reason}`),
        seatTable: table,
        timeoutSeconds,
        onProgress: line => logger.info(line)
      });
      console.log('');
      console.log(chalk.bold(`Done in ${result.seconds} s, ${result.calls} calls. Verdict: ${result.report.verdict.decision}.`));
      if (result.cost) console.log(formatCost(result.cost));
      result.gaps.forEach(g => logger.warn(g));
      console.log('');
      console.log(fs.readFileSync(result.mdPath, 'utf8').trim());
      console.log('');
      console.log(`Full write-up: ${result.mdPath}`);
    }));
}
