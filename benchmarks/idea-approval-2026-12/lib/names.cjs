'use strict';

function norm(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
}

/** True when two company names are the same entity. Short names still have to match in full. */
function sameName(a, b) {
  const x = norm(a);
  const y = norm(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  return short.length >= 4 && long.includes(short);
}

function findGold(name, goldList) {
  return goldList.find(g => sameName(name, g.name)) || null;
}

module.exports = { norm, sameName, findGold };
