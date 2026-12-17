'use strict';
const path = require('path');
const { SEATS } = require('./pins.cjs');

function confirmLib() {
  return require(path.join(__dirname, '..', '..', '..', 'dist', 'seats', 'confirm.js'));
}

/**
 * Probe opus, gemini-4-neon-high, and grok-4.7. Abort when any pin is not confirmed.
 * Uses the product's confirmSeats, including the Claude alias rule and the Grok -build suffix.
 * There is no fallback model.
 */
async function preflight(options = {}) {
  const { confirmSeats, formatSeatTable } = confirmLib();
  const seats = SEATS.map(seat => ({ name: seat.name, provider: seat.provider, model: seat.model }));
  const rows = await confirmSeats(seats, options.exec ? { exec: options.exec, timeoutSeconds: options.timeoutSeconds } : { timeoutSeconds: options.timeoutSeconds });
  const table = formatSeatTable(rows);
  const failed = rows.filter(row => row.status !== 'confirmed');
  return {
    ok: failed.length === 0,
    table,
    rows: rows.map(row => ({
      seat: row.seat,
      provider: row.provider,
      requested: row.requestedModel,
      served: row.servedModel || '',
      confirmed: row.confirmedModel || '',
      status: row.status,
      reason: row.reason || ''
    })),
    error: failed.length
      ? failed.map(row => `${row.seat} (${row.requestedModel}): ${row.reason}`).join('; ')
      : ''
  };
}

module.exports = { preflight };
