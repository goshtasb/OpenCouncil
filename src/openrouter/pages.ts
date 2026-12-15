import * as dns from 'dns';
import * as net from 'net';

const PRIVATE_HOST = /^(localhost|.*\.localhost|metadata\.google\.internal)$/i;

function blockedHost(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (PRIVATE_HOST.test(host) || host === '::1' || host === '::' || host === '0.0.0.0') return true;
  if (host.includes(':')) {
    if (host.startsWith('::ffff:')) return blockedHost(host.slice('::ffff:'.length));
    if (host.startsWith('fe8') || host.startsWith('fe9') || host.startsWith('fea') || host.startsWith('feb')) return true;
    if (host.startsWith('fc') || host.startsWith('fd')) return true;
    return false;
  }
  const match = host.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (!match) return false;
  const parts = [match[1], match[2], match[3], match[4]].map(Number);
  if (parts[0] === 10 || parts[0] === 127 || parts[0] === 0) return true;
  if (parts[0] === 169 && parts[1] === 254) return true;
  if (parts[0] === 192 && parts[1] === 168) return true;
  if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
  return false;
}

/** True for a private, local, or unresolvable host. A name that points at a private address is blocked. */
async function unsafeHost(hostname: string): Promise<boolean> {
  if (blockedHost(hostname)) return true;
  if (net.isIP(hostname)) return false;
  try {
    const looked = await Promise.race([
      dns.promises.lookup(hostname, { all: true, verbatim: true }),
      new Promise<never>((_resolve, reject) => setTimeout(() => reject(new Error('dns')), 5000))
    ]);
    return looked.some(item => blockedHost(item.address));
  } catch {
    return true;
  }
}

function cutBlock(raw: string, tag: string): string {
  const lower = raw.toLowerCase();
  const open = `<${tag}`;
  const close = `</${tag}`;
  let out = '';
  let i = 0;
  while (i < raw.length) {
    const start = lower.indexOf(open, i);
    if (start < 0) return out + raw.slice(i);
    const next = lower[start + open.length];
    if (next && next !== '>' && next !== '/' && !/\s/.test(next)) {
      out += raw.slice(i, start + 1);
      i = start + 1;
      continue;
    }
    const end = lower.indexOf(close, start + open.length);
    const gt = end < 0 ? -1 : raw.indexOf('>', end);
    if (gt < 0) return out + raw.slice(i);
    out += `${raw.slice(i, start)} `;
    i = gt + 1;
  }
  return out;
}

function dropTags(raw: string): string {
  let out = '';
  let i = 0;
  while (i < raw.length) {
    const start = raw.indexOf('<', i);
    if (start < 0) return out + raw.slice(i);
    const end = raw.indexOf('>', start + 1);
    if (end < 0) return out + raw.slice(i);
    out += `${raw.slice(i, start)} `;
    i = end + 1;
  }
  return out;
}

/** Visible text. Script and style bodies are removed, including a closing tag with a space. */
export function htmlText(raw: string): string {
  return dropTags(cutBlock(cutBlock(raw, 'script'), 'style'));
}

/** Opens an http(s) page the model cited. Private hosts are refused. */
export async function openCitedPage(url: string): Promise<{ status: number; text: string }> {
  let current = url;
  try {
    for (let hop = 0; hop < 3; hop++) {
      const parsed = new URL(current);
      if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || await unsafeHost(parsed.hostname)) {
        return { status: 0, text: '' };
      }
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 15000);
      const response = await fetch(current, {
        redirect: 'manual',
        signal: controller.signal,
        headers: { 'User-Agent': 'OpenCouncil/1.0' }
      });
      clearTimeout(timer);
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (!location) return { status: response.status, text: '' };
        current = new URL(location, current).href;
        continue;
      }
      const bytes = await response.arrayBuffer();
      const slice = bytes.byteLength > 500000 ? bytes.slice(0, 500000) : bytes;
      return { status: response.status, text: htmlText(new TextDecoder().decode(slice)) };
    }
  } catch {
    return { status: 0, text: '' };
  }
  return { status: 0, text: '' };
}
