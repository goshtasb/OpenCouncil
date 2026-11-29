import execa from 'execa';
import { AgentAdapter, AgentRunOptions, requireOutput } from './base.js';

// Verified 2026-10-14 (claude 2.1.280): with `--tools ''` the model cannot read a canary file, but it may
// answer "I'll read the file now" and stop. Telling it up front that it has no tools removes that failure.
const NO_TOOLS_NOTE = 'You have no tools in this session: no file access, no shell, no web. Judge only the text in the prompt and answer in full; never say you will look something up.';

const PERMISSION_MODES: Record<NonNullable<AgentRunOptions['permissionMode']>, string> = {
  plan: 'plan',
  exec: 'acceptEdits',
  auto: 'bypassPermissions'
};

export class ClaudeCodeAdapter implements AgentAdapter {
  readonly name = 'claude-code';
  // `--tools ''` verified: the model reports it has no file access.
  readonly canDisableTools = true;

  async isAvailable(): Promise<boolean> {
    try {
      await execa('claude', ['--version']);
      return true;
    } catch {
      return false;
    }
  }

  async runPrompt(prompt: string, options: AgentRunOptions): Promise<string> {
    const args: string[] = ['-p'];
    if (options.permissionMode) {
      args.push('--permission-mode', PERMISSION_MODES[options.permissionMode]);
    } else {
      // No-tool seat (e.g. the Chief Architect judges only the text it is given).
      args.push('--permission-mode', 'plan', '--tools', '');
    }
    if (options.permissionMode !== 'auto') {
      args.push('--strict-mcp-config');
    }
    if (options.model) {
      args.push('--model', options.model);
    }
    const systemPrompt = options.permissionMode ? options.systemPrompt : [NO_TOOLS_NOTE, options.systemPrompt].filter(Boolean).join('\n\n');
    if (systemPrompt) {
      args.push('--append-system-prompt', systemPrompt);
    }
    if (options.appendArgs) {
      args.push(...options.appendArgs);
    }

    const run = (a: string[]) => execa('claude', a, { cwd: options.cwd, input: prompt, timeout: (options.timeoutSeconds || 900) * 1000 });
    // Only a call that already failed is retried, and at most twice, so a working CLI runs exactly as before.
    let current = args;
    for (let attempt = 0; ; attempt++) {
      try {
        const { stdout } = await run(current);
        return requireOutput(this.name, stdout);
      } catch (err: any) {
        const next = attempt < 2 ? fallbackArgs(current, err) : null;
        if (!next) throw err;
        console.log(`[HARNESS] claude-code: ${next.reason}; retrying once.`);
        current = next.args;
      }
    }
  }
}

/** Built-in tools to deny on a Claude Code too old for `--tools ''`. */
const BUILT_IN_TOOLS = 'Bash,BashOutput,Edit,Glob,Grep,KillShell,LS,MultiEdit,NotebookEdit,NotebookRead,Read,Task,TodoWrite,WebFetch,WebSearch,Write';

/** What claude printed: stderr, then stdout only when it is a short line from the CLI itself rather than model text. */
function cliText(err: any): string {
  const out = String(err?.stdout || '').trim();
  return `${String(err?.stderr || '')}\n${out.split('\n').length <= 3 ? out : ''}`;
}

/**
 * The arguments to retry with after a failure that a flag or the model caused, or null to give up.
 * - An older Claude Code without `--tools`: deny every built-in tool with `--disallowedTools` instead.
 * - An older Claude Code without `--strict-mcp-config`: drop it.
 * - A model the account cannot use (say opus on a plan without it): run on the account's default model.
 */
export function fallbackArgs(args: string[], err: any): { args: string[]; reason: string } | null {
  if (err?.timedOut) return null;
  const text = cliText(err);
  const unknown = text.match(/unknown option '?(--[a-z-]+)/i);
  if (unknown && unknown[1] === '--tools' && args.includes('--tools')) {
    const i = args.indexOf('--tools');
    return { args: [...args.slice(0, i), '--disallowedTools', BUILT_IN_TOOLS, ...args.slice(i + 2)], reason: 'this Claude Code has no --tools option, so every built-in tool is denied with --disallowedTools instead' };
  }
  if (unknown && unknown[1] === '--strict-mcp-config' && args.includes('--strict-mcp-config')) {
    return { args: args.filter(a => a !== '--strict-mcp-config'), reason: 'this Claude Code has no --strict-mcp-config option, so it is left out' };
  }
  const m = args.indexOf('--model');
  if (m >= 0 && /issue with the selected model|model.{0,40}(not found|not available|does not exist|may not exist|not supported|no access|don't have access|do not have access)|invalid model|unknown model|not_found_error/i.test(text)) {
    return { args: [...args.slice(0, m), ...args.slice(m + 2)], reason: `model ${args[m + 1]} was refused (${text.trim().split('\n').pop()!.slice(0, 160)}), so it runs on your account's default model` };
  }
  return null;
}
