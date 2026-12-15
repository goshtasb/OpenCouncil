import { AgentAdapter, AgentRunOptions, requireOutput } from './base.js';
import { safeRecordSeatCall } from './trace.js';
import { OPENROUTER_TOOL_NOTE, completeOpenRouter } from '../openrouter/http.js';
import { openRouterApiKey } from '../openrouter/key.js';

export class OpenRouterAdapter implements AgentAdapter {
  readonly name = 'openrouter';
  readonly canDisableTools = true;

  async isAvailable(): Promise<boolean> {
    return Boolean(openRouterApiKey());
  }

  async runPrompt(prompt: string, options: AgentRunOptions): Promise<string> {
    const model = options.model || '';
    const apiKey = openRouterApiKey();
    if (!apiKey) throw new Error('OpenRouter needs an API key. Set OPENROUTER_API_KEY, or run `council setup` and choose one-key mode.');
    if (!model) throw new Error('OpenRouter was called without a model id. Nothing was substituted.');
    const research = options.permissionMode === 'research';
    const system = [options.systemPrompt, research ? OPENROUTER_TOOL_NOTE : ''].filter(Boolean).join('\n\n');
    const started = Date.now();
    try {
      const result = await completeOpenRouter({
        apiKey,
        model,
        system,
        prompt,
        research,
        effort: options.reasoningEffort === 'high' ? 'high' : undefined,
        maxTokens: research ? 12000 : 8000,
        timeoutMs: (options.timeoutSeconds || 900) * 1000,
        pricing: options.tokenPrice || null
      });
      options.onCallMeta?.({
        fetched: result.fetched,
        costActual: result.costActual,
        costEstimated: result.costEstimated,
        model: result.servedModel
      });
      safeRecordSeatCall(options.trace, {
        argv: ['openrouter', 'chat', model, research ? 'research' : 'no-tools'],
        prompt,
        stdout: result.text,
        stderr: '',
        exitCode: 0,
        durationMs: Date.now() - started
      });
      return requireOutput(this.name, result.text);
    } catch (err: any) {
      safeRecordSeatCall(options.trace, {
        argv: ['openrouter', 'chat', model, research ? 'research' : 'no-tools'],
        prompt,
        stdout: '',
        stderr: '',
        exitCode: 1,
        durationMs: Date.now() - started,
        error: err?.message || String(err)
      });
      throw err;
    }
  }
}
