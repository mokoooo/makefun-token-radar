// Tests for the shipped model (lib/model.ts) and the shipped dashboard files.
// Node 22.18+ strips types on .ts import, so the same code main.ts runs is
// what these tests exercise. The earlier src/ prototype is not imported.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  isCandidate, buildBoard, buildRadar, farmSteps, farmPlan, farmVerdict,
  boardChecksum, boardIssue, parseSnapshot, dataScript,
} from '../lib/model.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const P = (over) => ({ slug: 'x', name: 'X', category: 'Lending', chains: ['Ethereum'], tvl_usd: 100_000_000, change_7d: 1.5, mcap_usd: null, listed_at: '2025-01-01', gecko_id: null, symbol: null, ...over });

test('token-bearing protocol is not a candidate', () => {
  assert.equal(isCandidate(P({ gecko_id: 'x', symbol: 'X' })), false);
  assert.equal(isCandidate(P({ symbol: 'X' })), false);
  assert.equal(isCandidate(P({})), true);
});
test('wrapped/staked/bridge products are excluded', () => {
  assert.equal(isCandidate(P({ name: 'Wrapped Ether' })), false);
  assert.equal(isCandidate(P({ name: 'Foo Staked ETH' })), false);
  assert.equal(isCandidate(P({ category: 'Liquid Staking' })), false);
  assert.equal(isCandidate(P({ category: 'Bridge' })), false);
  assert.equal(isCandidate(P({ name: 'Binance Staked SOL' })), false);
});
test('versioned sibling names are excluded', () => {
  assert.equal(isCandidate(P({ name: 'Aave V3' })), false);
  assert.equal(isCandidate(P({ name: 'Uni 2.0' })), false);
  assert.equal(isCandidate(P({ name: 'Aave' })), true);
});
test('ranking uses the regression-fitted multiple times the launch probability', () => {
  const peers = [0.5, 1.0, 1.5].map((r, i) => P({ slug: `peer${i}`, name: `Peer${i}`, gecko_id: `g${i}`, symbol: `P${i}`, mcap_usd: 100_000_000 * r }));
  const small = P({ slug: 'small', name: 'Small', tvl_usd: 60_000_000 });
  const big = P({ slug: 'big', name: 'Big', tvl_usd: 120_000_000 });
  const snap = { as_of: '2026-01-01', source: 'fixture', floor_usd: 50_000_000, protocols: [...peers, small, big], watchlist: ['big'] };
  const rows = buildBoard(snap);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].slug, 'big');
  // Only 3 comparators, so the double gate adopts no term: the fitted
  // multiple is the intercept-only fit exp(mean(ln(0.5, 1.0, 1.5))) =
  // 0.90856..., and with every protocol at the same age the odds model is
  // intercept-only too, so the 24-month launch probability is the 0.05
  // clamp floor. Expected values are the implementation's deterministic
  // output on this fixture (verified by running it).
  assert.equal(rows[0].multiple_basis, 'regression');
  assert.equal(rows[0].multiple_peers, 3);
  assert.ok(Math.abs(rows[0].fitted_multiple - 0.9085602964160698) < 1e-12);
  assert.equal(rows[0].launch_prob_24m, 0.05);
  assert.equal(rows[0].implied_value_usd, 5_451_362); // round(120M * 0.90856... * 0.05)
  assert.equal(rows[0].on_watchlist, true);
  assert.equal(rows[1].implied_value_usd, 2_725_681); // round(60M * 0.90856... * 0.05)
  assert.equal(rows[0].rank, 1);
  assert.equal(rows[1].rank, 2);
});
test('a candidate in a peerless category still uses the global regression fit', () => {
  const lendingPeers = [0.5, 1.0, 1.5].map((r, i) => P({ slug: `lp${i}`, name: `LP${i}`, gecko_id: `g${i}`, symbol: `L${i}`, mcap_usd: 100_000_000 * r }));
  const rwaPeer = P({ slug: 'rwa-peer', name: 'RWA Peer', category: 'RWA', gecko_id: 'rw', symbol: 'RW', mcap_usd: 200_000_000 });
  const cand = P({ slug: 'cand', name: 'Cand', category: 'RWA', tvl_usd: 80_000_000, change_7d: null, listed_at: null });
  const snap = { as_of: '2026-01-01', source: 'fixture', floor_usd: 50_000_000, protocols: [...lendingPeers, rwaPeer, cand], watchlist: [] };
  const rows = buildBoard(snap);
  assert.equal(rows.length, 1);
  // Category no longer selects the multiple: all 4 comparators (ratios
  // 0.5, 1.0, 1.5, 2.0) form one regression; with 4 comparators the gate
  // adopts nothing, so fitted = exp(mean(ln ratios)) = 1.10668..., and
  // the all-token-bearing odds population gives the 0.05 probability floor.
  assert.equal(rows[0].multiple_basis, 'regression');
  assert.equal(rows[0].multiple_peers, 4);
  assert.ok(Math.abs(rows[0].fitted_multiple - 1.1066819197003217) < 1e-12);
  assert.equal(rows[0].implied_value_usd, 4_426_728); // round(80M * 1.10668... * 0.05)
});
test('diagnostics record the gates and the negative controls are not adopted', () => {
  const dates = ['2022-03-01', '2022-09-01', '2023-03-01', '2023-09-01', '2024-03-01', '2024-09-01', '2025-03-01', '2025-09-01'];
  const peers = Array.from({ length: 40 }, (_, i) => {
    const tvl = 50_000_000 * (i + 1);
    const ratio = 2.2 / (1 + Math.log(tvl / 1e8));
    return P({ slug: `peer${i}`, name: `Peer${i}`, gecko_id: `g${i}`, symbol: `P${i}`, tvl_usd: tvl, mcap_usd: Math.round(tvl * ratio), listed_at: dates[i % 8], change_7d: (i % 7) - 3 });
  });
  const cands = Array.from({ length: 12 }, (_, i) => P({ slug: `cand-${i}`, name: `Cand ${i}`, tvl_usd: (i + 1) * 10_000_000, listed_at: dates[(i + 2) % 8], change_7d: (i % 5) - 2 }));
  const snap = { as_of: '2026-01-01', source: 'fixture', floor_usd: 50_000_000, protocols: [...peers, ...cands], watchlist: ['cand-0'] };
  const { radar } = buildRadar(snap);
  const d = radar.diagnostics;
  assert.ok(d, 'radar carries diagnostics');
  assert.equal(d.value_model.comparators, 40);
  assert.ok(d.value_model.terms_adopted.includes('size'), 'size term adopted on a size-driven fixture');
  assert.ok(typeof d.value_model.loo_error === 'number' && typeof d.value_model.wf_error === 'number');
  assert.ok(typeof d.value_model.catmedian_loo === 'number' && typeof d.value_model.flat_loo === 'number');
  assert.ok(d.value_model.tried_terms.length >= 3, 'tried terms recorded');
  assert.equal(d.odds_model.population, 52);
  assert.equal(d.odds_model.cohorts.length, 4);
  assert.equal(d.bootstrap.reps, 200);
  assert.equal(d.bootstrap.seed, 12345);
  assert.equal(d.names_in_code, null, 'names_in_code is filled by main.ts, not the model');
  const controls = Object.fromEntries(d.value_model.controls.map((c) => [c.name, c]));
  assert.ok(controls.shuffled_growth, 'shuffled-growth control recorded');
  assert.ok(controls.placebo_slug_hash, 'placebo control recorded');
  assert.equal(controls.shuffled_growth.adopted, false, 'shuffled growth must not pass the gate');
  assert.equal(controls.placebo_slug_hash.adopted, false, 'slug-hash placebo must not pass the gate');
  for (const r of radar.rows) {
    assert.ok(r.value_p90_usd >= r.value_p10_usd, 'p90 >= p10');
    assert.ok(r.rank_low >= 1 && r.rank_high >= r.rank_low, 'bootstrap rank range is sane');
    assert.ok(r.launch_prob_24m >= 0.05 && r.launch_prob_24m <= 0.95, 'launch prob clamped');
  }
});
test('board at scale: ranks, farm steps and boardIssue on a synthetic snapshot', () => {
  const peers = [1.0, 1.0, 1.0].map((r, i) => P({ slug: `peer${i}`, name: `Peer${i}`, gecko_id: `g${i}`, symbol: `P${i}`, mcap_usd: 100_000_000 * r }));
  const chains = ['Ethereum', 'Base', 'Solana'];
  const changes = [-10, 10];
  const listed = ['2025-01-01', '2025-06-01', '2025-12-01'];
  // Strides are independent (chain i%3, change i%2, listed floor(i/3)%3) so the
  // farm-step variation is genuinely exercised rather than correlated.
  const cands = Array.from({ length: 105 }, (_, i) => P({
    slug: `cand-${i}`, name: `Cand ${i}`, chains: [chains[i % 3]], tvl_usd: (i + 1) * 1_000_000,
    change_7d: changes[i % 2], listed_at: listed[Math.floor(i / 3) % 3],
  }));
  const snap = { as_of: '2026-01-01', source: 'fixture', floor_usd: 50_000_000, protocols: [...peers, ...cands], watchlist: ['cand-0', 'cand-50', 'cand-104'] };
  const rows = buildBoard(snap);
  assert.equal(rows.length, 105);
  assert.equal(rows[0].rank, 1);
  assert.equal(rows[104].rank, 105);
  for (let i = 0; i < rows.length; i++) {
    assert.equal(rows[i].rank, i + 1);
    if (i > 0) assert.ok(rows[i].implied_value_usd <= rows[i - 1].implied_value_usd, 'implied value must not rise with rank');
    assert.equal(rows[i].farm_steps.length, 7);
    for (const s of rows[i].farm_steps) assert.ok(s.length >= 20 && s.length <= 600, `farm step length ${s.length}`);
  }
  assert.equal(boardIssue(rows, snap), null);
  assert.ok(snap.watchlist.every((s) => rows.some((r) => r.slug === s)), 'all watchlist slugs on the board');
  // Farm plans must differ per protocol (regression: steps 3/5/6 were once byte-identical across all rows).
  // Bounds are what the fixture construction guarantees structurally:
  // step 3: 3 chains x 2 growth notes; step 4: 3 hold/age combos; step 5: per-name;
  // step 6: 2 capital tiers x 3 chains.
  const distinct = (idx) => new Set(rows.map((r) => r.farm_steps[idx])).size;
  assert.ok(distinct(2) >= 6, `step 3 distinctness ${distinct(2)}`);
  assert.ok(distinct(3) >= 3, `step 4 distinctness ${distinct(3)}`);
  assert.ok(distinct(4) >= 100, `step 5 distinctness ${distinct(4)}`);
  assert.ok(distinct(5) >= 6, `step 6 distinctness ${distinct(5)}`);
  assert.ok(distinct(6) >= 100, `summary step distinctness ${distinct(6)}`);
  // farmSteps itself: every step carries a cost and a time.
  for (const r of rows) for (const s of r.farm_steps) { assert.match(s, /Cost:/); assert.match(s, /Time:/); }
  // The last step is the plan summary: verdict plus totals in the same
  // Cost:/Time: shape as every other step.
  for (const r of rows) {
    const last = r.farm_steps[r.farm_steps.length - 1];
    assert.match(last, /Plan summary/);
    assert.match(last, /verdict (FARM|MARGINAL|SKIP)/);
    assert.match(last, /Cost: .* total\. Time: \d+ minutes total\./);
  }
});
test('farm plan structured economics: deposit sizing, totals, verdict, exit rule', () => {
  // Verdict thresholds, directly (FARM leg calibrated once — see the
  // calibration note at farmVerdict in lib/model.ts).
  assert.equal(farmVerdict(0.50, 0.20, 0.20), 'FARM');
  assert.equal(farmVerdict(0.40, 0.10, 0.20), 'MARGINAL');
  assert.equal(farmVerdict(0.10, 0.10, 0.20), 'SKIP');
  assert.equal(farmVerdict(0.40, 0.01, 0.20), 'SKIP');
  assert.equal(farmVerdict(0.50, 0.20, 0.90), 'SKIP');
  assert.equal(farmVerdict(0.30, 0.03, 0.50), 'MARGINAL');
  // Deposit is 0.02% of TVL clamped to [25, 10000]; totals are derived
  // from the step table (Ethereum gas $8: 8 + 8 + 8/week over the hold).
  const plan = farmPlan(P({ tvl_usd: 100_000_000 }), 400, 0.20, 0.50);
  assert.equal(plan.deposit_usd, 10_000);
  assert.equal(plan.hold_days, 30); // age >= 365 days
  assert.equal(plan.weeks, 5);
  assert.equal(plan.total_cost_usd, 8 + 8 + 8 * 5);
  assert.equal(plan.total_minutes, 5 + 15 + (10 + 10) * 5 + 5);
  assert.equal(plan.verdict, 'FARM');
  assert.match(plan.exit_rule, /Exit if TVL falls 20% below the entry snapshot level \(\$80,000,000\)/);
  assert.match(plan.exit_rule, /after 30 days/);
  const tiny = farmPlan(P({ tvl_usd: 10_000 }), 10, 0.10, 0.40);
  assert.equal(tiny.deposit_usd, 25, 'deposit clamps at the $25 floor');
  // Board rows carry the farm fields and the zero-growth probability.
  const peers = [1.0, 1.0, 1.0].map((r, i) => P({ slug: `peer${i}`, name: `Peer${i}`, gecko_id: `g${i}`, symbol: `P${i}`, mcap_usd: 100_000_000 * r }));
  const snap = { as_of: '2026-01-01', source: 'fixture', floor_usd: 50_000_000, protocols: [...peers, P({ slug: 'a', name: 'A' })], watchlist: [] };
  const { radar } = buildRadar(snap);
  const row = radar.rows[0];
  assert.equal(row.farm_deposit_usd, Math.min(10_000, Math.max(25, Math.round(0.0002 * row.tvl_usd))));
  assert.ok(row.farm_total_cost_usd >= 0 && row.farm_total_minutes > 0);
  assert.ok(['FARM', 'MARGINAL', 'SKIP'].includes(row.farm_verdict));
  assert.match(row.farm_exit_rule, /Exit if TVL falls 20%/);
  assert.ok(row.launch_prob_zero_growth >= 0.05 && row.launch_prob_zero_growth <= 0.95);
  // Board checksum: 8-hex, recomputed identically from the rows.
  assert.match(radar.board_checksum, /^[0-9a-f]{8}$/);
  assert.equal(radar.board_checksum, boardChecksum(radar.rows));
});
test('dashboard performs the browser-side board verification', () => {
  const app = readFileSync(join(HERE, '..', 'dashboard', 'app.js'), 'utf8');
  assert.match(app, /verifyBoardInBrowser/, 'app.js recomputes the board checksum in the browser');
  assert.match(app, /BROWSER-CHECKSUM-VERIFY/, 'verification block carries its marker');
});
test('parseSnapshot rejects non-JSON and missing fields', () => {
  assert.throws(() => parseSnapshot('not json'), /not JSON/);
  assert.throws(() => parseSnapshot('{}'), /as_of/);
  assert.throws(() => parseSnapshot('[]'), /not a JSON object/);
  const ok = parseSnapshot(JSON.stringify({ as_of: '2026-01-01', source: 'fixture', floor_usd: 1, protocols: [], watchlist: [] }));
  assert.equal(ok.as_of, '2026-01-01');
});
test('dashboard static files carry no external references', () => {
  for (const f of ['index.html', 'app.js', 'app.css']) {
    const text = readFileSync(join(HERE, '..', 'dashboard', f), 'utf8');
    assert.doesNotMatch(text, /https?:\/\//, `${f} must not reference external URLs`);
  }
  const app = readFileSync(join(HERE, '..', 'dashboard', 'app.js'), 'utf8');
  assert.match(app, /replaceState/, 'app.js writes the view back to the URL hash');
});
test('dataScript wraps the radar payload as window.RADAR', () => {
  const peers = [1.0, 1.0, 1.0].map((r, i) => P({ slug: `peer${i}`, name: `Peer${i}`, gecko_id: `g${i}`, symbol: `P${i}`, mcap_usd: 100_000_000 * r }));
  const snap = { as_of: '2026-01-01', source: 'fixture', floor_usd: 50_000_000, protocols: [...peers, P({ slug: 'a', name: 'A' }), P({ slug: 'b', name: 'B', tvl_usd: 200_000_000 })], watchlist: [] };
  const { radar } = buildRadar(snap);
  const script = dataScript(radar);
  assert.ok(script.startsWith('window.RADAR='));
  const parsed = JSON.parse(script.slice('window.RADAR='.length).replace(/;\n$/, ''));
  assert.equal(parsed.rows.length, 2);
});
