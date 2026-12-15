// Chat completions against OpenRouter. The API key is a header and is not written into errors or traces.

import { TokenPrice } from './families.js';
import { fetchedUrls } from './evidence.js';

export const OPENROUTER_API = 'https://openrouter.ai/api/v1';

export const RESEARCH_TOOLS = [
  { type: 'openrouter:web_search', parameters: { max_results: 5, max_total_results: 12 } },
  { type: 'openrouter:web_fetch', parameters: { max_uses: 8, max_content_tokens: 8000 } }
];

/** Appended only for OpenRouter research calls. It does not change go / no-go / conditional. */
export const OPENROUTER_TOOL_NOTE = 'You have web search and web fetch. Fetch a page before you name a company, a failure, or a source URL. If you cannot fetch it, leave it out. Do not invent a company or a URL.';

export interface CompleteArgs {
  apiKey: string;
  model: string;
  system?: string;
  prompt: string;
  research: boolean;
  effort?: 'high';
  maxTokens?: number;
  timeoutMs: number;
  pricing?: TokenPrice | null;
  fetchImpl?: typeof fetch;
  baseUrl?: string;
}

export interface CompleteResult {
  text: string;
  servedModel: string;
  fetched: string[];
  costActual: number | null;
  costEstimated: number | null;
  raw: unknown;
}

export function redactSecrets(text: string, apiKey?: string): string {
  let out = String(text || '');
  if (apiKey) out = out.split(apiKey).join('[key]');
  return out.replace(/sk-or-[A-Za-z0-9_-]+/g, '[key]');
}

function errorDetail(body: unknown): string {
  if (!body || typeof body !== 'object') return '';
  const record = body as Record<string, any>;
  const message = record.error?.message || record.message || '';
  return typeof message === 'string' ? message.replace(/\s+/g, ' ').trim().slice(0, 300) : '';
}

function assistantText(body: any): string {
  const message = body?.choices?.[0]?.message;
  if (!message) {
    const output = Array.isArray(body?.output) ? body.output : [];
    const texts: string[] = [];
    for (const item of output) {
      if (typeof item?.content === 'string') texts.push(item.content);
      if (Array.isArray(item?.content)) {
        for (const part of item.content) {
          if (typeof part?.text === 'string') texts.push(part.text);
        }
      }
    }
    return texts.join('\n').trim();
  }
  if (typeof message.content === 'string') return message.content;
  if (Array.isArray(message.content)) {
    return message.content.map((part: any) => part?.text || part?.content || '').filter(Boolean).join('\n');
  }
  return '';
}

function usageNumbers(body: any, pricing?: TokenPrice | null): { actual: number | null; estimated: number | null } {
  const usage = body?.usage || {};
  const actual = typeof usage.cost === 'number' && Number.isFinite(usage.cost) ? usage.cost : null;
  const prompt = Number(usage.prompt_tokens ?? usage.input_tokens);
  const completion = Number(usage.completion_tokens ?? usage.output_tokens);
  if (!pricing || !Number.isFinite(prompt) || !Number.isFinite(completion)) return { actual, estimated: null };
  return { actual, estimated: prompt * pricing.prompt + completion * pricing.completion };
}

export function requestBody(args: CompleteArgs): Record<string, unknown> {
  const messages = [];
  if (args.system) messages.push({ role: 'system', content: args.system });
  messages.push({ role: 'user', content: args.prompt });
  const body: Record<string, unknown> = {
    model: args.model,
    messages,
    provider: { allow_fallbacks: false }
  };
  if (args.maxTokens) body.max_tokens = args.maxTokens;
  if (args.effort) body.reasoning = { effort: args.effort };
  if (args.research) body.tools = RESEARCH_TOOLS;
  return body;
}

export async function completeOpenRouter(args: CompleteArgs): Promise<CompleteResult> {
  const fetchImpl = args.fetchImpl || fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), args.timeoutMs);
  const base = (args.baseUrl || OPENROUTER_API).replace(/\/$/, '');
  let response: Response;
  try {
    response = await fetchImpl(`${base}/chat/completions`, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${args.apiKey}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': 'https://github.com/goshtasb/OpenCouncil',
        'X-OpenRouter-Title': 'Open Council'
      },
      body: JSON.stringify(requestBody(args))
    });
  } catch (err: any) {
    const aborted = err?.name === 'AbortError';
    throw new Error(aborted
      ? `OpenRouter timed out after ${Math.round(args.timeoutMs / 1000)}s for "${args.model}".`
      : `OpenRouter could not be reached for "${args.model}": ${redactSecrets(err?.message || String(err), args.apiKey)}`);
  } finally {
    clearTimeout(timer);
  }
  const rawText = await response.text();
  let body: any = null;
  try { body = rawText ? JSON.parse(rawText) : null; } catch { body = null; }
  if (!response.ok) {
    const detail = redactSecrets(errorDetail(body) || rawText.slice(0, 300), args.apiKey);
    if (response.status === 401 || response.status === 403) throw new Error('OpenRouter rejected the API key.');
    if (response.status === 402) throw new Error('OpenRouter returned 402 Payment Required.');
    if (response.status === 404 || /not found|no endpoints|is not available|unknown model/i.test(detail)) {
      throw new Error(`OpenRouter is not serving "${args.model}". ${detail} Nothing was substituted.`);
    }
    const transient = response.status === 429 || response.status === 502 || response.status === 503 || response.status === 529;
    throw new Error(`OpenRouter returned ${response.status} for "${args.model}": ${detail}${transient ? ' (temporarily)' : ''}`);
  }
  const served = typeof body?.model === 'string' ? body.model.trim() : '';
  if (!served) throw new Error(`OpenRouter did not name the model it served for "${args.model}". Nothing was substituted.`);
  if (served.toLowerCase() !== args.model.toLowerCase()) {
    throw new Error(`OpenRouter served "${served}", which differs from the configured model "${args.model}". Nothing was substituted.`);
  }
  const usage = usageNumbers(body, args.pricing);
  return {
    text: assistantText(body),
    servedModel: served,
    fetched: args.research ? fetchedUrls(body) : [],
    costActual: usage.actual,
    costEstimated: usage.estimated,
    raw: body
  };
}
