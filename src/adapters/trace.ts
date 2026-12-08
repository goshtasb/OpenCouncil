import * as fs from 'fs';
import * as path from 'path';
import execa from 'execa';

/** Where a seat writes `seat-<name>.raw.txt` and `seat-<name>.meta.json`. */
export interface SeatTraceTarget {
  dir: string;
  name: string;
}

const TEXT_KEYS = ['text', 'result', 'response', 'output', 'message'];

/** First 200 characters of a prompt, so a raw log never keeps the whole idea. */
export function redactPrompt(prompt: string): string {
  const flat = String(prompt || '').replace(/\s+/g, ' ').trim();
  return flat.length > 200 ? `${flat.slice(0, 200)}…` : flat;
}

/** Replaces a prompt that was passed as an argv element with its first 200 characters. */
export function redactArgv(argv: string[], prompt: string): string[] {
  if (!prompt) return argv.slice();
  const head = redactPrompt(prompt);
  return argv.map(arg => {
    if (arg === prompt) return head;
    if (prompt.length > 40 && arg.includes(prompt)) return arg.split(prompt).join(head);
    return arg;
  });
}

export interface SeatAttemptRecord {
  argv: string[];
  promptHead: string;
  exitCode: number | null;
  durationMs: number;
  error?: string;
}

/**
 * Appends one attempt to the seat's raw log and meta file. Called on success and on failure,
 * including a retry, so an empty or unparseable reply can be read afterwards.
 */
export function recordSeatCall(target: SeatTraceTarget | undefined, attempt: {
  argv: string[];
  prompt: string;
  stdout: string;
  stderr: string;
  exitCode: number | null;
  durationMs: number;
  error?: string;
}): void {
  if (!target?.dir || !target.name) return;
  const safe = target.name.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'seat';
  fs.mkdirSync(target.dir, { recursive: true });
  const rawPath = path.join(target.dir, `seat-${safe}.raw.txt`);
  const metaPath = path.join(target.dir, `seat-${safe}.meta.json`);
  let meta: { name: string; attempts: SeatAttemptRecord[] } = { name: safe, attempts: [] };
  try {
    const parsed = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
    if (parsed && Array.isArray(parsed.attempts)) meta = parsed;
  } catch { /* first attempt */ }
  const n = meta.attempts.length + 1;
  const argv = redactArgv(attempt.argv, attempt.prompt);
  const header = `===== attempt ${n} exit=${attempt.exitCode === null ? 'none' : attempt.exitCode} durationMs=${attempt.durationMs} =====`;
  const body = [
    header,
    '--- argv ---',
    argv.map(arg => arg.includes('\n') || arg.includes(' ') ? JSON.stringify(arg) : arg).join(' '),
    '--- stdout ---',
    attempt.stdout,
    '--- stderr ---',
    attempt.stderr,
    attempt.error ? `--- error ---\n${attempt.error}` : '',
    ''
  ].filter((line, i, all) => !(line === '' && i === all.length - 1 && all[i - 1] === '')).join('\n');
  fs.appendFileSync(rawPath, `${body}\n`);
  const row: SeatAttemptRecord = {
    argv,
    promptHead: redactPrompt(attempt.prompt),
    exitCode: attempt.exitCode,
    durationMs: attempt.durationMs
  };
  if (attempt.error) row.error = attempt.error.slice(0, 500);
  meta.name = safe;
  meta.attempts.push(row);
  fs.writeFileSync(metaPath, `${JSON.stringify(meta, null, 2)}\n`);
}

/** A trace that cannot be written must not replace the seat's answer or its real error. */
export function safeRecordSeatCall(target: SeatTraceTarget | undefined, attempt: {
  argv: string[];
  prompt: string;
  stdout: string;
  stderr: string;
  exitCode: number | null;
  durationMs: number;
  error?: string;
}): void {
  try {
    recordSeatCall(target, attempt);
  } catch (err: any) {
    console.error(`[HARNESS] could not write the seat trace: ${err?.message || err}`);
  }
}

/** Runs a CLI and records stdout, stderr, argv, exit code and duration before returning or throwing. */
export async function captureExec(bin: string, args: string[], options: {
  cwd?: string;
  timeout?: number;
  input?: string;
  trace?: SeatTraceTarget;
  prompt?: string;
}): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  const started = Date.now();
  let stdout = '';
  let stderr = '';
  let exitCode: number | null = null;
  let error: string | undefined;
  try {
    const result = await execa(bin, args, {
      cwd: options.cwd,
      timeout: options.timeout,
      input: options.input
    });
    stdout = result.stdout || '';
    stderr = result.stderr || '';
    exitCode = typeof result.exitCode === 'number' ? result.exitCode : 0;
    return { stdout, stderr, exitCode };
  } catch (err: any) {
    stdout = String(err?.stdout || '');
    stderr = String(err?.stderr || '');
    exitCode = typeof err?.exitCode === 'number' ? err.exitCode : null;
    error = String(err?.shortMessage || err?.message || err);
    throw err;
  } finally {
    safeRecordSeatCall(options.trace, {
      argv: [bin, ...args],
      prompt: options.prompt || options.input || '',
      stdout,
      stderr,
      exitCode,
      durationMs: Date.now() - started,
      error
    });
  }
}

/**
 * The assistant text inside a `--output-format json` envelope (`text`, `result`, `response`,
 * `output`, or `message`). A body that is not that envelope is returned unchanged.
 */
export function assistantText(stdout: string): string {
  const raw = String(stdout ?? '');
  const trimmed = raw.trim();
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return raw;
  try {
    const obj = JSON.parse(trimmed);
    if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
      for (const key of TEXT_KEYS) {
        const value = (obj as Record<string, unknown>)[key];
        if (typeof value === 'string' && value.trim()) return value;
      }
    }
  } catch { /* plain text that happens to start with a brace */ }
  return raw;
}

/** `stopReason` or `stop_reason` on a JSON envelope, or '' when the body is not one. */
export function stopReasonOf(stdout: string): string {
  try {
    const obj = JSON.parse(String(stdout || '').trim());
    if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
      const stop = (obj as Record<string, unknown>).stopReason ?? (obj as Record<string, unknown>).stop_reason;
      return typeof stop === 'string' ? stop : '';
    }
  } catch { /* not json */ }
  return '';
}
