// `council mcp`: `council polish` as an MCP server, so a remote agent (such as Grok Bot) can ask the council.
//
// Streamable HTTP, answered as plain JSON (no Server-Sent Events, which a Cloudflare quick tunnel
// does not carry). A polish run takes minutes, longer than an agent waits on one tool call, so it is
// two tools: ask_council starts a run and returns a job id at once, get_council_result reads it.
// Every request needs the secret key. Runs are capped per day and run one at a time, because each
// one spends 4 to 7 calls on the owner's own subscriptions. Nothing here changes `council polish`.
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as http from 'http';
import * as path from 'path';
import { councilHome } from '../utils/paths.js';
import { MAX_IDEA_CHARS, PolishResult, PolishSeat, plannedCalls, runPolish } from '../polish/polish.js';

export const MCP_DEFAULT_PORT = 8787;
export const MCP_DEFAULT_RUNS_PER_DAY = 3;
const MAX_BODY_BYTES = 256 * 1024;
const SUPPORTED_PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const SERVER_VERSION = '0.1.0';

export interface McpServerOptions {
  key: string;
  critics?: PolishSeat[];
  merger?: PolishSeat;
  runsPerDay?: number;
  /** Where the daily count is kept so a restart does not reset it. Default ~/.council/mcp/usage.json */
  usageFile?: string;
  /** For tests: what runs a polish. Default runPolish. */
  polish?: typeof runPolish;
  /** For tests: today's date as YYYY-MM-DD, local time. */
  today?: () => string;
  onLog?: (line: string) => void;
}

interface Job {
  id: string;
  status: 'running' | 'done' | 'failed';
  started: number;
  calls: number;
  result?: PolishResult;
  error?: string;
}

export function mcpHome(): string {
  return path.join(councilHome(), 'mcp');
}

/** The key file is made once with 32 random bytes and kept owner-only. */
export function loadOrCreateKey(file = path.join(mcpHome(), 'key')): string {
  if (fs.existsSync(file)) {
    const key = fs.readFileSync(file, 'utf8').trim();
    if (key.length >= 32) return key;
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const key = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(file, `${key}\n`, { mode: 0o600 });
  fs.chmodSync(file, 0o600);
  return key;
}

function localDate(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function keyMatches(given: string, key: string): boolean {
  const a = crypto.createHash('sha256').update(given).digest();
  const b = crypto.createHash('sha256').update(key).digest();
  return crypto.timingSafeEqual(a, b);
}

/** Accepts `Authorization: Bearer <key>` or `X-API-Key: <key>`. */
export function requestKey(req: http.IncomingMessage): string {
  const auth = String(req.headers['authorization'] || '');
  const bearer = auth.match(/^Bearer\s+(.+)$/i);
  if (bearer) return bearer[1].trim();
  return String(req.headers['x-api-key'] || '').trim();
}

const TOOLS = [
  {
    name: 'ask_council',
    title: 'Ask the council',
    description: `Send an idea, plan or pitch to the council: Claude, Gemini and Grok each critique it blind, then one of them merges the critiques into a polished version that keeps their disagreements. It takes several minutes, so this returns a job_id at once; call get_council_result with it every minute or two until the status is done. Each run spends 4 to 7 model calls on the owner's subscriptions and runs are capped per day, so ask only when a critique would change a decision. Up to ${MAX_IDEA_CHARS} characters; send the idea itself with the context a critic needs, not a document dump.`,
    inputSchema: {
      type: 'object',
      properties: {
        idea: { type: 'string', description: `The idea to polish, up to ${MAX_IDEA_CHARS} characters.` },
        rebuttal: { type: 'boolean', description: 'Also give each critic one reply to the merged version (3 more calls). Default true.' }
      },
      required: ['idea']
    }
  },
  {
    name: 'get_council_result',
    title: 'Get the council result',
    description: 'Read a council run started with ask_council. While it runs, the status is running; when it is done, this returns the polished idea, what changed, the disagreements, open questions and the rebuttals.',
    inputSchema: {
      type: 'object',
      properties: { job_id: { type: 'string', description: 'The job_id ask_council returned.' } },
      required: ['job_id']
    }
  }
];

type ToolResult = { content: { type: 'text'; text: string }[]; isError?: boolean; structuredContent?: Record<string, unknown> };
const text = (t: string, extra?: Record<string, unknown>, isError = false): ToolResult =>
  ({ content: [{ type: 'text', text: t }], ...(extra ? { structuredContent: extra } : {}), ...(isError ? { isError: true } : {}) });

export class CouncilMcp {
  private jobs = new Map<string, Job>();
  private readonly runsPerDay: number;
  private readonly usageFile: string;
  private readonly polish: typeof runPolish;
  private readonly today: () => string;
  private readonly log: (line: string) => void;

  constructor(private readonly options: McpServerOptions) {
    if (!options.key || options.key.length < 16) throw new Error('The MCP server needs a secret key of at least 16 characters.');
    this.runsPerDay = options.runsPerDay ?? MCP_DEFAULT_RUNS_PER_DAY;
    this.usageFile = options.usageFile || path.join(mcpHome(), 'usage.json');
    this.polish = options.polish || runPolish;
    this.today = options.today || (() => localDate());
    this.log = options.onLog || (() => undefined);
  }

  /** Runs started today, read from disk so a restart keeps the count. */
  runsToday(): number {
    try {
      const u = JSON.parse(fs.readFileSync(this.usageFile, 'utf8'));
      return u.date === this.today() ? Number(u.runs) || 0 : 0;
    } catch { return 0; }
  }

  private countRun(): void {
    fs.mkdirSync(path.dirname(this.usageFile), { recursive: true });
    fs.writeFileSync(this.usageFile, JSON.stringify({ date: this.today(), runs: this.runsToday() + 1 }), 'utf8');
  }

  private ask(args: any): ToolResult {
    const idea = typeof args?.idea === 'string' ? args.idea.trim() : '';
    if (!idea) return text('Send the idea to polish in "idea".', undefined, true);
    if (idea.length > MAX_IDEA_CHARS) return text(`The idea is ${idea.length} characters; the council takes up to ${MAX_IDEA_CHARS}. Cut it to the idea itself and send it again.`, undefined, true);
    const busy = [...this.jobs.values()].find(j => j.status === 'running');
    if (busy) return text(`The council is still on job ${busy.id}. Get that result with get_council_result first; it runs one idea at a time.`, { job_id: busy.id, status: 'running' }, true);
    const used = this.runsToday();
    if (used >= this.runsPerDay) return text(`The council's limit of ${this.runsPerDay} runs a day is used up. Try again tomorrow, or ask the owner.`, { runs_today: used, runs_per_day: this.runsPerDay }, true);

    const rebuttal = args?.rebuttal !== false;
    const critics = this.options.critics;
    const calls = plannedCalls(critics?.length || 3, rebuttal);
    const id = crypto.randomBytes(8).toString('hex');
    const job: Job = { id, status: 'running', started: Date.now(), calls };
    this.jobs.set(id, job);
    this.countRun();
    this.log(`Job ${id}: started, ${calls} model calls (${this.runsToday()} of ${this.runsPerDay} today).`);
    this.polish(idea, { critics, merger: this.options.merger, rebuttal, onProgress: line => this.log(`Job ${id}: ${line}`) })
      .then(result => { job.status = 'done'; job.result = result; this.log(`Job ${id}: done in ${result.seconds} s. ${result.mdPath}`); })
      .catch(err => { job.status = 'failed'; job.error = String(err?.message || err); this.log(`Job ${id}: failed. ${job.error.split('\n')[0]}`); });
    const left = this.runsPerDay - this.runsToday();
    return text(`The council is on it: job ${id}, ${calls} model calls, usually a few minutes. Call get_council_result with job_id "${id}" every minute or two. ${left} run${left === 1 ? '' : 's'} left today.`,
      { job_id: id, status: 'running', calls, runs_left_today: left });
  }

  private result(args: any): ToolResult {
    const id = typeof args?.job_id === 'string' ? args.job_id.trim() : '';
    const job = this.jobs.get(id);
    if (!job) return text(`No job ${id || '(none given)'} on this server. Jobs are kept until the server restarts; start a new one with ask_council.`, undefined, true);
    const seconds = Math.round((Date.now() - job.started) / 1000);
    if (job.status === 'running') return text(`Still running (${seconds} s so far). Check again in a minute or two.`, { job_id: id, status: 'running', seconds });
    if (job.status === 'failed') return text(`The council run failed: ${job.error}`, { job_id: id, status: 'failed', error: job.error }, true);
    const md = fs.readFileSync(job.result!.mdPath, 'utf8');
    // Everything but the raw idea, which the caller sent, and the critiques as written, which repeat the rest.
    const cut = md.indexOf('\n## The raw idea');
    const body = (cut >= 0 ? md.slice(0, cut) : md).trim();
    return text(body, { job_id: id, status: 'done', calls: job.result!.calls, seconds: job.result!.seconds, gaps: job.result!.gaps });
  }

  /** One JSON-RPC message in, one response out (undefined for a notification). */
  handle(msg: any): any {
    const id = msg?.id;
    const reply = (result: unknown) => ({ jsonrpc: '2.0', id, result });
    const fail = (code: number, message: string) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });
    if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return fail(-32600, 'Invalid request');
    if (id === undefined) return undefined; // notifications/initialized and the like
    switch (msg.method) {
      case 'initialize': {
        const asked = msg.params?.protocolVersion;
        return reply({
          protocolVersion: SUPPORTED_PROTOCOLS.includes(asked) ? asked : SUPPORTED_PROTOCOLS[0],
          capabilities: { tools: {} },
          serverInfo: { name: 'open-council', title: 'Open Council', version: SERVER_VERSION },
          instructions: 'Ask the council (Claude, Gemini and Grok) to critique and polish an idea. Start with ask_council, then poll get_council_result. Runs are capped per day; use them for ideas worth a second opinion.'
        });
      }
      case 'ping': return reply({});
      case 'tools/list': return reply({ tools: TOOLS });
      case 'tools/call': {
        const name = msg.params?.name;
        const args = msg.params?.arguments || {};
        if (name === 'ask_council') return reply(this.ask(args));
        if (name === 'get_council_result') return reply(this.result(args));
        return fail(-32602, `Unknown tool: ${name}`);
      }
      default: return fail(-32601, `Method not found: ${msg.method}`);
    }
  }

  /** The HTTP handler: POST /mcp only, with the key. */
  listener(): http.RequestListener {
    return (req, res) => {
      const send = (status: number, body?: unknown, headers: Record<string, string> = {}) => {
        res.writeHead(status, { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers });
        res.end(body === undefined ? undefined : JSON.stringify(body));
      };
      const url = (req.url || '').split('?')[0];
      if (url !== '/mcp') return send(404, { error: 'Not found. The MCP endpoint is /mcp.' });
      if (!keyMatches(requestKey(req), this.options.key)) {
        this.log(`Refused a request with no key or a wrong key.`);
        return send(401, { error: 'Unauthorized' }, { 'WWW-Authenticate': 'Bearer' });
      }
      if (req.method === 'DELETE') return send(204);
      if (req.method !== 'POST') return send(405, { error: 'Use POST.' }, { Allow: 'POST' });
      let size = 0;
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => {
        size += c.length;
        if (size > MAX_BODY_BYTES) { send(413, { error: 'Request too large.' }); req.destroy(); return; }
        chunks.push(c);
      });
      req.on('end', () => {
        if (res.writableEnded) return;
        let msg: any;
        try { msg = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { return send(400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); }
        if (Array.isArray(msg)) return send(400, { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Batches are not supported.' } });
        const out = this.handle(msg);
        if (out === undefined) return send(202);
        send(200, out);
      });
    };
  }
}

/** Starts the server on 127.0.0.1 only; the tunnel is the one way in from outside. */
export function startMcpServer(mcp: CouncilMcp, port = MCP_DEFAULT_PORT): Promise<http.Server> {
  return new Promise((resolve, reject) => {
    const server = http.createServer(mcp.listener());
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}
