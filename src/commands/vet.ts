import { Command } from 'commander';
import * as fs from 'fs';
import chalk from 'chalk';
import { getAdapter } from '../adapters/registry.js';
import { DEFAULT_MODELS, ProviderId } from '../setup.js';
import { logger } from '../utils/logger.js';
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
    .option('-o, --out <dir>', 'Write vet.md, each research brief, and vet.json here (default ~/.council/vet/<id>/)')
    .action(action(async (words: string[], options: { file?: string; researchers?: string; merger?: string; out?: string }) => {
      let idea = words.join(' ').trim();
      if (!idea && options.file) idea = fs.readFileSync(options.file, 'utf8');
      if (!idea) idea = await readStdin();
      const wanted = options.researchers ? options.researchers.split(',').filter(s => s.trim()).map(parseSeat) : DEFAULT_VET_RESEARCHERS;
      const merger = options.merger ? parseSeat(options.merger) : DEFAULT_VET_MERGER;
      const researchers: VetSeat[] = [];
      for (const seat of wanted) {
        if (await getAdapter(seat.provider).isAvailable()) researchers.push(seat);
        else logger.warn(`${seatName(seat)} is not installed, so it sits this one out.`);
      }
      if (!researchers.length) throw new Error('None of the researchers\' CLIs is installed. `council doctor` says how to install and sign in to each.');
      if (!(await getAdapter(merger.provider).isAvailable())) throw new Error(`${seatName(merger)} merges the reports, and its CLI is not installed.`);
      logger.info(`Researchers: ${researchers.map(seatName).join(', ')}. Merger: ${seatName(merger)}. ${plannedCalls(researchers.length)} model calls, with web search and no local file reads.`);
      const result = await runVet(idea, { researchers, merger, outDir: options.out, onProgress: line => logger.info(line) });
      console.log('');
      console.log(chalk.bold(`Done in ${result.seconds} s, ${result.calls} calls. Verdict: ${result.report.verdict.decision}.`));
      result.gaps.forEach(g => logger.warn(g));
      console.log('');
      console.log(fs.readFileSync(result.mdPath, 'utf8').trim());
      console.log('');
      console.log(`Full write-up: ${result.mdPath}`);
    }));
}
