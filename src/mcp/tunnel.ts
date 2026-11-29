// A Cloudflare quick tunnel to the local MCP server: a public https URL with no Cloudflare account.
// The URL changes each time it starts and works only while this process and the Mac are running.
import { ChildProcess, spawn } from 'child_process';

const URL_PATTERN = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/;

export interface Tunnel { url: string; child: ChildProcess }

/** Starts `cloudflared tunnel --url http://127.0.0.1:<port>` and resolves with the public URL it prints. */
export function startQuickTunnel(port: number, timeoutMs = 60000): Promise<Tunnel> {
  const bin = process.env.COUNCIL_CLOUDFLARED || 'cloudflared';
  return new Promise((resolve, reject) => {
    const child = spawn(bin, ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${port}`], { stdio: ['ignore', 'pipe', 'pipe'] });
    let seen = '';
    let done = false;
    const finish = (err?: Error, url?: string) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (err) { child.kill(); reject(err); } else resolve({ url: url!, child });
    };
    const timer = setTimeout(() => finish(new Error(`cloudflared printed no tunnel URL within ${Math.round(timeoutMs / 1000)} s.\n${seen.slice(-1500)}`)), timeoutMs);
    const read = (chunk: Buffer) => {
      seen += chunk.toString('utf8');
      const m = seen.match(URL_PATTERN);
      if (m) finish(undefined, m[0]);
    };
    child.stdout!.on('data', read);
    child.stderr!.on('data', read);
    child.once('error', (err: any) => finish(err?.code === 'ENOENT'
      ? new Error('cloudflared is not installed. On a Mac: brew install cloudflared')
      : err));
    child.once('exit', code => finish(new Error(`cloudflared exited (code ${code}) before it gave a URL.\n${seen.slice(-1500)}`)));
  });
}
