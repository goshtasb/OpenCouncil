/** Default seats when `--via openrouter` is chosen. The three-CLI seats stay the default. */
export const OPENROUTER_RESEARCHERS = [
  { provider: 'openrouter', model: 'family:claude' },
  { provider: 'openrouter', model: 'family:gemini' },
  { provider: 'openrouter', model: 'family:grok' }
];

export const OPENROUTER_MERGER = { provider: 'openrouter', model: 'family:claude' };
