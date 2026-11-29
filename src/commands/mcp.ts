import { Command } from 'commander';
import { execFileSync } from 'child_process';
import chalk from 'chalk';
import { logger } from '../utils/logger.js';
import { DEFAULT_POLISH_CRITICS, DEFAULT_POLISH_MERGER, seatName } from '../polish/polish.js';
import { CouncilMcp, MCP_DEFAULT_PORT, MCP_DEFAULT_RUNS_PER_DAY, loadOrCreateKey, startMcpServer } from '../mcp/server.js';
import { startQuickTunnel } from '../mcp/tunnel.js';
import { checkSeats, formatSeatChecks, runSeats } from '../mcp/seat-check.js';
import { parseSeat, parseSeats } from './polish.js';
import { action } from './shared.js';

/** The line to type into Grok Bot (or any agent that adds remote MCP servers from chat). */
export function agentSetupLine(endpoint: string, key: string): string {
  return `Add a custom MCP server called council at ${endpoint} using streamable HTTP, replacing any council server you already have. Send the header Authorization with the value "Bearer ${key}". `
    + 'Its tools are ask_council and get_council_result. When an idea, plan or pitch needs a second opinion, call ask_council with the idea, then call get_council_result with the job_id every minute or two until it is done. '
    + 'Each run uses 4 to 7 model calls and there are only a few a day, so use it only when a critique would change a decision.';
}

function copyToClipboard(textToCopy: string): boolean {
  if (process.platform !== 'darwin') return false;
  try { execFileSync('pbcopy', { input: textToCopy }); return true; } catch { return false; }
}

export function registerMcpCommands(program: Command): void {
  program
    .command('mcp')
    .description('Serve `council polish` as an MCP server (streamable HTTP, key required) so a remote agent such as Grok Bot can ask the council. Adds nothing to and changes nothing in the other commands.')
    .option('--port <n>', `Local port, bound to 127.0.0.1 only (default ${MCP_DEFAULT_PORT})`)
    .option('--runs-per-day <n>', `Most council runs a day, kept across restarts (default ${MCP_DEFAULT_RUNS_PER_DAY})`)
    .option('--critics <list>', `Comma-separated critics, each provider[=model] (default ${DEFAULT_POLISH_CRITICS.map(s => s.provider).join(',')})`)
    .option('--merger <seat>', `Who merges, provider[=model] (default ${DEFAULT_POLISH_MERGER.provider})`)
    .option('--check', 'Only run the seat check (one tiny call per seat) and exit: 0 when every seat passes, 1 otherwise')
    .option('--skip-check', 'Start without the seat check; only for a start right after a passing --check')
    .option('--tunnel', 'Also open a Cloudflare quick tunnel (needs cloudflared, no account) and print the public URL and the Grok Bot setup line')
    .action(action(async (options: { port?: string; runsPerDay?: string; critics?: string; merger?: string; tunnel?: boolean; check?: boolean; skipCheck?: boolean }) => {
      const port = options.port ? Number(options.port) : MCP_DEFAULT_PORT;
      const runsPerDay = options.runsPerDay ? Number(options.runsPerDay) : MCP_DEFAULT_RUNS_PER_DAY;
      if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`--port must be a port number, not "${options.port}".`);
      if (!Number.isInteger(runsPerDay) || runsPerDay < 0) throw new Error(`--runs-per-day must be a whole number, not "${options.runsPerDay}".`);
      const critics = options.critics ? parseSeats(options.critics) : DEFAULT_POLISH_CRITICS;
      const merger = options.merger ? parseSeat(options.merger) : DEFAULT_POLISH_MERGER;
      // Every seat must answer before anything is served: no run goes ahead with a seat missing.
      if (!options.skipCheck || options.check) {
        const seats = runSeats(critics, merger);
        logger.info(`Seat check: one tiny call to each of ${seats.map(seatName).join(', ')} (${seats.length} calls, not counted in the daily cap).`);
        const checks = await checkSeats(seats);
        formatSeatChecks(checks).forEach(l => console.log(l));
        const failed = checks.filter(c => !c.ok);
        if (failed.length) throw new Error(`${failed.map(c => c.name).join(', ')} failed the seat check, so the council server did not start and nothing else ran. Fix ${failed.length === 1 ? 'it' : 'them'} as above and run this again.`);
        logger.info('Every seat passed.');
        if (options.check) return;
      }

      const key = loadOrCreateKey();
      const mcp = new CouncilMcp({ key, critics, merger, runsPerDay, onLog: line => logger.info(line) });
      const server = await startMcpServer(mcp, port);
      logger.info(`Council MCP server on http://127.0.0.1:${port}/mcp. Critics: ${critics.map(seatName).join(', ')}. Merger: ${seatName(merger)}. ${mcp.runsToday()} of ${runsPerDay} runs used today.`);

      let stopTunnel = () => undefined as void;
      if (options.tunnel) {
        const tunnel = await startQuickTunnel(port).catch(err => { server.close(); throw err; });
        stopTunnel = () => { tunnel.child.kill(); };
        tunnel.child.once('exit', () => { logger.error('The tunnel stopped, so the council is no longer reachable. Run this again for a new URL.'); server.close(); process.exit(1); });
        const endpoint = `${tunnel.url}/mcp`;
        const line = agentSetupLine(endpoint, key);
        const copied = copyToClipboard(line);
        console.log('');
        console.log(chalk.bold('Council MCP URL: ') + endpoint);
        console.log(chalk.bold('Secret key:      ') + key);
        console.log('');
        console.log(chalk.bold('Tell Grok Bot:'));
        console.log(line);
        console.log('');
        console.log(copied ? 'That line is on your clipboard. Paste it into Grok Bot.' : 'Copy that line into Grok Bot.');
        console.log('This URL works only while this window stays open and the Mac is awake; it changes each time you start this. Ctrl-C stops it.');
      }
      const stop = () => { stopTunnel(); server.close(); process.exit(0); };
      process.once('SIGINT', stop);
      process.once('SIGTERM', stop);
    }));
}
