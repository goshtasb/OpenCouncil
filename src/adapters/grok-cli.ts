import execa from 'execa';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { AgentAdapter, AgentRunOptions, requireOutput } from './base.js';
import { assistantText, captureExec, stopReasonOf } from './trace.js';

/**
 * Web search and web fetch only. `--disable-web-search` is not set: that flag would remove the search this mode exists to do.
 * `--permission-mode plan` asks before every web fetch, and a headless run cancels that turn
 * (`permission required: Fetch: ... was not run`). `bypassPermissions` is grok's always-approve mode.
 * The tool list is only those two, and Bash, Edit, and Write stay denied, so a write or a command cannot run.
 * 40 turns leaves room for the search and the final JSON. 16 was used up by search calls.
 */
export const GROK_RESEARCH_ARGS = [
  '--tools', 'web_search,web_fetch',
  '--permission-mode', 'bypassPermissions',
  '--allow', 'WebFetch',
  '--deny', 'Bash',
  '--deny', 'Edit',
  '--deny', 'Write',
  '--max-turns', '40',
  '--no-subagents',
  '--no-memory'
];

/** A headless stop that is not a missing verdict: a permission refusal, or `stopReason: cancelled`. */
export function grokHeadlessStop(stop: string, stderr: string): string | null {
  const line = String(stderr || '').split(/\r?\n/).map(s => s.replace(/\s+/g, ' ').trim()).find(s => /permission required/i.test(s));
  if (line) {
    const short = line.replace(/https?:\/\/\S+/g, url => url.length > 40 ? `${url.slice(0, 40)}…` : url);
    return `grok-cli stopped: ${short.slice(0, 160)}`;
  }
  if (/^cancelled$/i.test(String(stop || '').trim())) {
    return 'grok-cli stopped because the turn was cancelled. A headless run cannot ask for approval.';
  }
  return null;
}

export class GrokCliAdapter implements AgentAdapter {
  readonly name = 'grok-cli';
  // `--tools none --deny '*'` verified: reads are blocked. (`--tools ''` alone does NOT disable them.)
  readonly canDisableTools = true;

  private findBinary(): string {
    const custom = process.env.GROK_BIN;
    if (custom && fs.existsSync(custom)) return custom;
    const homeGrok = path.join(os.homedir(), '.grok', 'bin', 'grok');
    if (fs.existsSync(homeGrok)) return homeGrok;
    return 'grok';
  }

  async isAvailable(): Promise<boolean> {
    try {
      const bin = this.findBinary();
      await execa(bin, ['--version']);
      return true;
    } catch {
      return false;
    }
  }

  async runPrompt(prompt: string, options: AgentRunOptions): Promise<string> {
    const bin = this.findBinary();
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'opencouncil-grok-'));
    const promptFile = path.join(tempDir, 'prompt.md');
    fs.writeFileSync(promptFile, prompt, 'utf8');

    const args: string[] = [
      '--prompt-file', promptFile,
      // JSON keeps `text`/`result` and a stop reason even when the turn cap ends the call.
      // Plain output prints nothing until a final message, so a capped research turn was unreadable.
      '--output-format', 'json'
    ];

    if (options.permissionMode === 'research') {
      args.push(...GROK_RESEARCH_ARGS);
    } else if (options.permissionMode === 'auto') {
      args.push('--disable-web-search', '--no-subagents', '--no-memory', '--always-approve');
    } else if (options.permissionMode === 'exec') {
      args.push('--disable-web-search', '--no-subagents', '--no-memory', '--permission-mode', 'acceptEdits');
    } else if (options.permissionMode === 'plan') {
      args.push('--disable-web-search', '--no-subagents', '--no-memory', '--permission-mode', 'plan', '--max-turns', '40');
    } else {
      // No-tool seat (e.g. the Chief Architect). `--tools ''` does not disable tools in grok 0.2.x;
      // an unknown allow-list plus a deny-all rule does.
      args.push('--disable-web-search', '--no-subagents', '--no-memory', '--tools', 'none', '--deny', '*', '--max-turns', '10');
    }

    if (options.model) {
      args.unshift('-m', options.model);
    }
    if (options.systemPrompt) {
      args.push('--system-prompt-override', options.systemPrompt);
    }
    if (options.appendArgs) {
      args.push(...options.appendArgs);
    }

    try {
      const { stdout, stderr } = await captureExec(bin, args, {
        cwd: options.cwd,
        timeout: (options.timeoutSeconds || 480) * 1000,
        trace: options.trace,
        prompt
      });
      const text = assistantText(stdout);
      const stop = stopReasonOf(stdout);
      const stopped = grokHeadlessStop(stop, stderr);
      if (stopped) throw new Error(stopped);
      if (!text.trim() && /max.?turns|max_turns|max_tokens/i.test(stop)) {
        throw new Error(`grok-cli stopped at its turn limit (${stop})`);
      }
      return requireOutput(this.name, text);
    } finally {
      try {
        fs.rmSync(tempDir, { recursive: true, force: true });
      } catch {}
    }
  }
}
