import * as fs from 'fs';
import * as path from 'path';
import { councilHome } from '../utils/paths.js';

export function openRouterKeyPath(): string {
  return path.join(councilHome(), 'openrouter.key');
}

export function settingsPath(): string {
  return path.join(councilHome(), 'settings.json');
}

/** The key from the environment, or from the file `council setup` writes. Never logged by callers. */
export function openRouterApiKey(): string | null {
  const env = process.env.OPENROUTER_API_KEY;
  if (typeof env === 'string' && env.trim()) return env.trim();
  try {
    if (!fs.existsSync(openRouterKeyPath())) return null;
    const text = fs.readFileSync(openRouterKeyPath(), 'utf8').trim();
    return text || null;
  } catch {
    return null;
  }
}

export type ViaMode = 'cli' | 'openrouter';

export function readViaSetting(): ViaMode | '' {
  try {
    const parsed = JSON.parse(fs.readFileSync(settingsPath(), 'utf8'));
    if (parsed && (parsed.via === 'cli' || parsed.via === 'openrouter')) return parsed.via;
  } catch { /* no settings yet */ }
  return '';
}

/**
 * Flag, then COUNCIL_VIA, then ~/.council/settings.json, then the three-CLI default.
 * One-key mode is not the default.
 */
export function resolveVia(flag?: string): ViaMode {
  const raw = String(flag || process.env.COUNCIL_VIA || readViaSetting() || 'cli').trim().toLowerCase();
  if (raw === 'cli' || raw === 'openrouter') return raw;
  throw new Error(`--via must be cli or openrouter, not "${flag || raw}".`);
}
