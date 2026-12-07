'use strict';
// Uncertainty for the polish-critique benchmark. No model calls.
//
// The independent unit is a run of one arm on one task. Runs of the same task are resampled
// together (a paired bootstrap) so the interval is for the gap between arms, not for a pile of
// flaw-level judgments treated as if they were independent.
// Per-flaw recall is a binomial over runs of that flaw, so it uses a Wilson interval.

function wilson(successes, trials, z = 1.96) {
  if (!trials) return { point: 0, lower: 0, upper: 0 };
  const p = successes / trials;
  const z2 = z * z;
  const den = 1 + z2 / trials;
  const center = p + z2 / (2 * trials);
  const spread = z * Math.sqrt((p * (1 - p) + z2 / (4 * trials)) / trials);
  return {
    point: p,
    lower: Math.max(0, (center - spread) / den),
    upper: Math.min(1, (center + spread) / den)
  };
}

/** mulberry32: a small deterministic PRNG so a bootstrap can be re-run bit for bit. */
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function avg(xs) {
  if (!xs.length) return null;
  return xs.reduce((s, x) => s + x, 0) / xs.length;
}

function resample(xs, rng) {
  const out = [];
  for (let i = 0; i < xs.length; i++) out.push(xs[Math.floor(rng() * xs.length)]);
  return out;
}

function quantile(sorted, p) {
  if (!sorted.length) return null;
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return sorted[lo] * (hi - idx) + sorted[hi] * (idx - lo);
}

/**
 * Equal weight per task. `tasks` is [{ council: number[], single: number[] }].
 * A task missing either arm is left out. Returns the council mean minus the single mean.
 */
function taskGap(tasks) {
  const gaps = [];
  for (const t of tasks) {
    if (!t.council.length || !t.single.length) continue;
    gaps.push(avg(t.council) - avg(t.single));
  }
  return avg(gaps);
}

/**
 * Percentile bootstrap of taskGap. Resamples each task's runs with replacement, the same draw
 * index stream for every task in a replicate, and keeps the two arms of a task in that replicate.
 */
function bootstrapTaskGap(tasks, iters = 10000, seed = 20261208) {
  const point = taskGap(tasks);
  const rng = mulberry32(seed);
  const diffs = [];
  for (let i = 0; i < iters; i++) {
    const drawn = tasks.map(t => ({ council: resample(t.council, rng), single: resample(t.single, rng) }));
    const g = taskGap(drawn);
    if (g != null) diffs.push(g);
  }
  diffs.sort((a, b) => a - b);
  return { point, lower: quantile(diffs, 0.025), upper: quantile(diffs, 0.975), iters: diffs.length };
}

/** Mean of per-task means, with a percentile bootstrap CI. `groups` is number[][] (one array per task). */
function bootstrapMean(groups, iters = 10000, seed = 20261208) {
  const usable = groups.filter(g => g.length);
  const point = avg(usable.map(avg));
  const rng = mulberry32(seed);
  const means = [];
  for (let i = 0; i < iters; i++) {
    const m = avg(usable.map(g => avg(resample(g, rng))));
    if (m != null) means.push(m);
  }
  means.sort((a, b) => a - b);
  return { point, lower: quantile(means, 0.025), upper: quantile(means, 0.975), iters: means.length };
}

/** Two-sided exact sign test. `wins` and `losses` omit ties. */
function signTestTwoSided(wins, losses) {
  const n = wins + losses;
  if (!n) return 1;
  const k = Math.min(wins, losses);
  let cdf = 0;
  for (let i = 0; i <= k; i++) cdf += binomial(n, i);
  return Math.min(1, 2 * cdf / Math.pow(2, n));
}

function binomial(n, k) {
  let result = 1;
  for (let i = 0; i < k; i++) result = result * (n - i) / (i + 1);
  return result;
}

/**
 * Cohen's kappa for binary labels. `pairs` is [[judgeA, judgeB], ...] of booleans.
 * Returns null when there is nothing to compare. Returns 1 when both judges are constant and agree.
 */
function cohensKappa(pairs) {
  const n = pairs.length;
  if (!n) return null;
  let agree = 0;
  let aTrue = 0;
  let bTrue = 0;
  for (const [a, b] of pairs) {
    if (Boolean(a) === Boolean(b)) agree++;
    if (a) aTrue++;
    if (b) bTrue++;
  }
  const po = agree / n;
  const pe = (aTrue / n) * (bTrue / n) + ((n - aTrue) / n) * ((n - bTrue) / n);
  if (pe === 1) return po === 1 ? 1 : 0;
  return (po - pe) / (1 - pe);
}

/**
 * Planning minimum detectable recall gap (council minus single), as a fraction.
 * Normal approximation, 80% power, that a two-sided 95% interval on the unweighted
 * mean of independent task gaps excludes 0.
 *
 * A run's recall is treated as binomial with success probability `p` and
 * `flawsPerTask[i]` trials, so its variance is p(1-p)/F. Arms are independent,
 * so a task gap estimated from `reps` runs per arm has variance 2*that/reps.
 * `flawsPerTask` is a number or an array with one entry per task.
 */
function minimumDetectableGap(opts) {
  const zAlpha = 1.96;
  const zPower = 0.8416212335729143;
  const p = opts.p == null ? 0.5 : opts.p;
  const reps = opts.reps;
  const flaws = Array.isArray(opts.flawsPerTask) ? opts.flawsPerTask : Array(opts.tasks).fill(opts.flawsPerTask);
  const se2 = flaws.map(f => (p * (1 - p) / f) * (2 / reps));
  const se = Math.sqrt(se2.reduce((s, x) => s + x, 0)) / flaws.length;
  return { gap: (zAlpha + zPower) * se, se, tasks: flaws.length, reps, p };
}

/**
 * Same power formula for a single binomial rate (false-approve), two independent arms,
 * `nPerArm` trials each. Not a per-task mean.
 */
function minimumDetectableRateGap(nPerArm, p = 0.5) {
  const zAlpha = 1.96;
  const zPower = 0.8416212335729143;
  const se = Math.sqrt((2 * p * (1 - p)) / nPerArm);
  return { gap: (zAlpha + zPower) * se, se, nPerArm, p };
}

module.exports = { wilson, bootstrapTaskGap, bootstrapMean, taskGap, signTestTwoSided, cohensKappa, minimumDetectableGap, minimumDetectableRateGap };
