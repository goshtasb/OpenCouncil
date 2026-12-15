'use strict';
// Optional. The operator's key and bot token come from the environment.
// People text an idea. They do not paste an OpenRouter key into the chat.
const path = require('path');
const lib = require(path.join(__dirname, '..', 'dist', 'index.js'));

const HELP = [
  'Send an idea in one message.',
  'Claude, Gemini, and Grok research it and one of them writes a verdict: go, no-go, or conditional.',
  'This bot uses the operator\'s OpenRouter key. Do not paste a key into the chat.'
].join(' ');

function redact(text, token) {
  let out = String(text || '');
  if (token) out = out.split(token).join('[token]');
  return out.replace(/\/bot[^/\s]+/g, '/bot[token]');
}

function replyText(result) {
  if (!result || !result.report || !result.report.verdict) return 'The vet did not return a verdict.';
  const verdict = result.report.verdict;
  const why = (verdict.why || []).map(fact => `• ${fact.fact} (${fact.source})`).join('\n');
  const lines = [`Verdict: ${verdict.decision}`];
  if (why) lines.push(why);
  if (result.cost) lines.push(lib.formatCost(result.cost));
  if (result.gaps && result.gaps.length) lines.push(result.gaps.map(gap => `• ${gap}`).join('\n'));
  lines.push('All three models took part. This is one merged verdict, not a vote.');
  return lines.join('\n\n').slice(0, 4000);
}

async function defaultVet(idea) {
  const researchers = lib.OPENROUTER_RESEARCHERS.map(seat => ({
    name: seat.model === 'family:claude' ? 'Claude' : seat.model === 'family:gemini' ? 'Gemini' : 'Grok',
    provider: seat.provider,
    model: seat.model
  }));
  const rows = await lib.confirmSeats(researchers);
  if (rows.some(row => row.status !== 'confirmed')) {
    throw new Error(lib.formatConfirmFailure(rows));
  }
  const seated = lib.confirmedSeats(lib.OPENROUTER_RESEARCHERS, rows);
  const merger = lib.confirmedSeats([lib.OPENROUTER_MERGER], rows)[0];
  if (seated.length !== 3 || !merger) throw new Error('Claude, Gemini, and Grok all have to be confirmed. Nothing was substituted.');
  return lib.runVet(idea, { researchers: seated, merger, seatTable: lib.formatSeatTable(rows) });
}

async function handleUpdate(update, deps) {
  const message = update && update.message;
  if (!message || typeof message.text !== 'string' || message.chat == null) return;
  const text = message.text.trim();
  if (!text || text === '/start' || text.startsWith('/start') || text.startsWith('/')) {
    await deps.send(message.chat.id, HELP);
    return;
  }
  try {
    const result = await deps.vet(text);
    await deps.send(message.chat.id, replyText(result));
  } catch (err) {
    await deps.send(message.chat.id, `The vet did not finish. ${redact(err && err.message, deps.token)}`);
  }
}

async function poll(deps) {
  let offset = 0;
  for (;;) {
    const url = `https://api.telegram.org/bot${deps.token}/getUpdates?timeout=30&offset=${offset}`;
    let response;
    try {
      response = await deps.fetch(url);
      const body = await response.json();
      const updates = Array.isArray(body && body.result) ? body.result : [];
      for (const update of updates) {
        offset = Math.max(offset, Number(update.update_id) + 1);
        await handleUpdate(update, deps);
      }
    } catch (err) {
      deps.warn(redact(err && err.message, deps.token));
      await new Promise(resolve => setTimeout(resolve, 3000));
    }
  }
}

async function main() {
  const token = String(process.env.TELEGRAM_BOT_TOKEN || '').trim();
  const key = String(process.env.OPENROUTER_API_KEY || '').trim();
  if (!token || !key) {
    process.stderr.write('The Telegram bot needs TELEGRAM_BOT_TOKEN and OPENROUTER_API_KEY in the environment. It was not started.\n');
    process.exit(1);
  }
  const send = async (chatId, text) => {
    const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text: redact(text, token) })
    });
    if (!response.ok) throw new Error(`Telegram sendMessage returned ${response.status}.`);
  };
  await poll({ token, fetch, send, vet: defaultVet, warn: line => process.stderr.write(`${line}\n`) });
}

if (require.main === module) {
  main().catch(err => {
    process.stderr.write(`${redact(err && err.message, process.env.TELEGRAM_BOT_TOKEN)}\n`);
    process.exit(1);
  });
}

module.exports = { handleUpdate, redact, replyText, HELP };
