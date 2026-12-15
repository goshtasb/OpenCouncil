import { execFileSync, spawnSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as readline from 'readline';
import { pathToFileURL } from 'url';
import { Command } from 'commander';
import { PROVIDER_FIXES } from '../setup.js';
import { councilHome } from '../utils/paths.js';
import { action } from './shared.js';

type Via = 'cli' | 'openrouter';

interface SetupOptions {
  via?: string;
  yes?: boolean;
  /** Commander turns `--no-test` into test: false. Default is to run the short check. */
  test?: boolean;
}

const CLI_APPS: { id: 'claude-code' | 'antigravity' | 'grok-cli'; bin: string; who: string }[] = [
  { id: 'claude-code', bin: 'claude', who: 'Claude' },
  { id: 'antigravity', bin: 'agy', who: 'Gemini' },
  { id: 'grok-cli', bin: 'grok', who: 'Grok' }
];

function say(line = ''): void {
  console.log(line);
}

function ask(question: string): Promise<string> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise(resolve => {
    rl.question(question, answer => {
      rl.close();
      resolve(String(answer || '').trim());
    });
  });
}

function hasBin(name: string): boolean {
  const tool = process.platform === 'win32' ? 'where.exe' : 'which';
  try {
    execFileSync(tool, [name], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

export function settingsFile(): string {
  return path.join(councilHome(), 'settings.json');
}

export function openRouterKeyFile(): string {
  return path.join(councilHome(), 'openrouter.key');
}

/** Writes the mode the wizard chose. Other keys in the file are kept. The API key is not written here. */
export function writeVia(via: Via): void {
  const file = settingsFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  let current: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) current = parsed;
  } catch { /* a new file */ }
  current.via = via;
  fs.writeFileSync(file, `${JSON.stringify(current, null, 2)}\n`, { mode: 0o600 });
}

/** Saves the key where one-key mode reads it. The key is not printed. */
export function saveOpenRouterKey(key: string): void {
  const trimmed = key.trim();
  if (!trimmed || /\s/.test(trimmed)) throw new Error('The OpenRouter key was empty or had a space. It was not saved.');
  const file = openRouterKeyFile();
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, `${trimmed}\n`, { mode: 0o600 });
  try { fs.chmodSync(file, 0o600); } catch { /* Windows does not use Unix modes */ }
}

function installHint(id: 'claude-code' | 'antigravity' | 'grok-cli'): string {
  if (process.platform === 'win32') {
    if (id === 'claude-code') return 'Install Claude Code from https://claude.ai/download. The Mac and Linux curl installer is not the Windows one.';
    if (id === 'grok-cli') return 'Install Grok from https://x.ai/cli. The Mac and Linux curl installer is not the Windows one.';
    return 'Install Antigravity (Gemini) from https://antigravity.google/cli. The Mac and Linux curl installer is not the Windows one.';
  }
  return PROVIDER_FIXES[id].install;
}

async function chooseVia(flag: string | undefined, yes: boolean): Promise<Via> {
  const raw = String(flag || '').trim().toLowerCase();
  if (raw === 'cli' || raw === 'openrouter') return raw;
  if (raw) throw new Error('--via must be cli or openrouter.');
  if (yes || !process.stdin.isTTY) {
    say('Using the three apps (Claude, Gemini, and Grok). That is the default.');
    say('For one OpenRouter key instead, run: council setup --via openrouter');
    return 'cli';
  }
  say('Open Council asks Claude, Gemini, and Grok about an idea, then one of them writes a single verdict: go, no-go, or conditional.');
  say('');
  say('How should those three run?');
  say('  1) Three apps you sign in to: Claude, Gemini (agy), and Grok. This is the usual way.');
  say('  2) One OpenRouter key. You pay OpenRouter, and it runs all three. This is newer, and it is not yet known to match the three-app results.');
  const answer = (await ask('Type 1 or 2: ')).replace(/\.$/, '');
  if (answer === '2' || answer.toLowerCase() === 'openrouter') return 'openrouter';
  if (answer === '1' || answer.toLowerCase() === 'cli' || answer === '') return 'cli';
  throw new Error('Type 1 or 2. Nothing was saved.');
}

async function setupCli(yes: boolean): Promise<void> {
  say('Three apps: Claude (claude), Gemini (agy), and Grok (grok).');
  say('Each one has to be installed and signed in. Open Council does not host them.');
  for (const app of CLI_APPS) {
    if (hasBin(app.bin)) {
      say(`${app.who} is installed (${app.bin}).`);
      continue;
    }
    const hint = installHint(app.id);
    say('');
    say(`${app.who} is not installed. It is one of the three apps.`);
    say(hint);
    const runIt = !yes && process.stdin.isTTY && process.platform !== 'win32'
      && (await ask(`Run that install command for ${app.who} now? Type yes, or press Enter to skip: `)).toLowerCase() === 'yes';
    if (!runIt) {
      say(yes ? 'That command was not run. --yes only prints it.' : 'Skipped. You can run the command yourself, then run council setup again.');
      continue;
    }
    say(`Running the ${app.who} installer...`);
    const result = spawnSync('sh', ['-c', PROVIDER_FIXES[app.id].install], { stdio: 'inherit' });
    if (result.status !== 0) say(`${app.who} did not finish installing. The command exited ${result.status}. You can run it yourself.`);
    else if (!hasBin(app.bin)) say(`${app.who}'s installer finished, but ${app.bin} is still not on PATH. Open a new terminal and run council setup again.`);
    else say(`${app.who} is installed.`);
  }
  say('');
  say('Sign-in, if you have not already:');
  for (const app of CLI_APPS) say(`  ${app.who}: ${PROVIDER_FIXES[app.id].login}`);
}

async function setupOpenRouter(yes: boolean): Promise<void> {
  say('One OpenRouter key will run Claude, Gemini, and Grok.');
  say('The three-app way stays the default for anyone who does not choose this.');
  say('One-key mode is not yet known to match the three-app results.');
  const fromEnv = String(process.env.OPENROUTER_API_KEY || '').trim();
  let key = fromEnv;
  if (!key && process.stdin.isTTY && !yes) {
    say('Get a key from https://openrouter.ai/keys and paste it here. It is saved on this computer and is not printed back.');
    key = await ask('OpenRouter key: ');
  }
  if (!key) {
    throw new Error('One-key mode needs an OpenRouter key. Set OPENROUTER_API_KEY and run council setup --via openrouter again. Nothing was saved.');
  }
  saveOpenRouterKey(key);
  say(`Saved the key in ${openRouterKeyFile()}. It is not printed here.`);
}

async function shortCheck(via: Via): Promise<number> {
  say('');
  say('Short check: one word to each model, to confirm which model answers. This is not a verdict and it does not research an idea.');
  if (via === 'cli') {
    const bin = path.join(__dirname, '..', '..', 'bin', 'council.js');
    const result = spawnSync(process.execPath, [bin, 'doctor'], { stdio: 'inherit', env: process.env });
    if (result.status !== 0) {
      say('The model check did not pass. Your choice is saved. Fix the line above, then run council doctor.');
      return result.status || 1;
    }
    return 0;
  }
  const seatsFile = path.join(__dirname, '..', 'openrouter', 'seats.js');
  const confirmFile = path.join(__dirname, '..', 'seats', 'confirm.js');
  if (!fs.existsSync(seatsFile)) {
    say('One-key mode is saved. This copy of council cannot check OpenRouter models yet.');
    say('When it can, run: council doctor --via openrouter');
    say('Then: council vet "your idea"');
    return 0;
  }
  const seats = await import(pathToFileURL(seatsFile).href);
  const confirm = await import(pathToFileURL(confirmFile).href);
  const researchers = seats.OPENROUTER_RESEARCHERS as { provider: string; model: string }[];
  const specs = researchers.map(seat => ({
    name: seat.model === 'family:claude' ? 'Claude' : seat.model === 'family:gemini' ? 'Gemini' : 'Grok',
    provider: seat.provider,
    model: seat.model
  }));
  const rows = await confirm.confirmSeats(specs);
  console.log(confirm.formatSeatTable(rows));
  if (rows.some((row: { status: string }) => row.status !== 'confirmed')) {
    say(confirm.formatConfirmFailure(rows));
    say('The model check did not pass. Your key is saved. Fix the line above, then run council doctor --via openrouter.');
    return 1;
  }
  say('OpenRouter confirmed Claude, Gemini, and Grok.');
  return 0;
}

export async function runSetup(options: SetupOptions): Promise<number> {
  const nodeMajor = Number(process.versions.node.split('.')[0]);
  say(`Node.js is ${process.version}. Open Council needs 18 or newer.`);
  if (nodeMajor < 18) throw new Error('Install Node.js 18 or newer, then run council setup again.');
  const via = await chooseVia(options.via, options.yes === true);
  if (via === 'cli') await setupCli(options.yes === true);
  else await setupOpenRouter(options.yes === true);
  writeVia(via);
  say('');
  say(via === 'openrouter'
    ? 'Saved one-key mode in ' + settingsFile() + '.'
    : 'Saved the three-app mode in ' + settingsFile() + '.');
  if (options.test === false) {
    say('Skipped the model check (--no-test).');
  } else {
    const code = await shortCheck(via);
    if (code !== 0) return code;
  }
  say('');
  say('Next, vet an idea. This searches the web and uses your plan. Setup did not do it:');
  say('  council vet "your idea, in a sentence or two"');
  return 0;
}

export function registerSetupCommand(program: Command): void {
  program
    .command('setup')
    .description('Plain-language setup. Choose the three apps or one OpenRouter key, then run a short model check')
    .option('--via <mode>', 'cli (three apps) or openrouter (one key). Asked in a terminal when omitted')
    .option('--yes', 'Print the steps and save the choice. Does not download the three apps')
    .option('--no-test', 'Skip the one-word model check. A full idea vet is never run from setup')
    .action(action(async (options: SetupOptions) => {
      const code = await runSetup(options);
      if (code) process.exitCode = code;
    }));
}
