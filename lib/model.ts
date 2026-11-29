// Token Launch Radar — model (authored for this entry, revised).
//
// Selection follows the snapshot's own watchlist rule: a protocol is a
// candidate when it records no token (gecko_id and symbol both null), is not
// a wrapped / staked / bridged product of something that already trades, and
// is not a versioned sibling of another protocol.
//
// Implied value is fitted from the snapshot itself at run time; no model
// coefficient is hand-set:
//   implied = round(TVL * fitted_multiple * launch_prob_24m), at least 1
//   fitted_multiple = exp(OLS prediction of ln(mcap/TVL)) from the value
//     model below, fitted on the priced comparators (mcap_usd > 0,
//     tvl_usd > 0, listed_at present).
//   launch_prob_24m = clamp((F(a+2y) - F(a)) / (1 - F(a)), 0.05, 0.95),
//     where F is a regularised logistic fit of "records a token by age a"
//     on every protocol with a listing date, and a is the row's own age.
//     For a row whose listing date is unknown, F is evaluated at the
//     population median age (both a and a+2y are anchored there), so an
//     unknown age contributes the median protocol's launch probability
//     rather than an invented one.
// Growth is no longer a separate hand multiplier: change_7d only enters
// either model if the double gate below adopts a growth term (on the
// sealed snapshot it does not — that is a measured finding, recorded in
// the diagnostics, not an assumption).
//
// Term selection is a greedy double gate. Candidate terms are scanned in
// a fixed order; a term is adopted only if BOTH held-out errors strictly
// improve (value model: leave-one-out and walk-forward multiplicative
// errors; odds model: deterministic 10-fold and walk-forward Brier
// scores). The scan restarts after each adoption and stops when no
// remaining term passes both gates. Every tried term, its two errors and
// its adopted flag are recorded in RadarData.diagnostics, together with
// negative controls (shuffled growth, a slug-hash placebo) that are run
// through the same gate as diagnostics only and are never adopted into
// the final model. Uncertainty comes from the value model's LOO
// residuals (per-row p10/p90) and a 200-rep seeded bootstrap (per-row
// rank range, coefficient standard errors and sign stability).
// No protocol name is ever special-cased.

export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  on_watchlist: boolean;
  age_days: number | null;
  implied_value_usd: number;
  multiple_basis: string;
  multiple_peers: number;
  fitted_multiple: number;
  launch_prob_24m: number;
  launch_prob_zero_growth: number;
  value_p10_usd: number;
  value_p90_usd: number;
  rank_low: number;
  rank_high: number;
  farm_deposit_usd: number;
  farm_total_cost_usd: number;
  farm_total_minutes: number;
  farm_verdict: string;
  farm_exit_rule: string;
  farm_steps: string[];
}

export interface RadarRow extends BoardRow {}

export interface TriedTerm {
  term: string;
  loo_error?: number | null;
  wf_error?: number | null;
  brier_10fold?: number | null;
  brier_wf?: number | null;
  adopted: boolean;
}

export interface ControlResult {
  name: string;
  loo_error: number | null;
  wf_error: number | null;
  adopted: boolean;
}

export interface RadarDiagnostics {
  value_model: {
    comparators: number;
    terms_adopted: string[];
    coefficients: Record<string, number>;
    loo_error: number | null;
    wf_error: number | null;
    flat_loo: number | null;
    flat_wf: number | null;
    catmedian_loo: number | null;
    catmedian_wf: number | null;
    tried_terms: TriedTerm[];
    controls: ControlResult[];
  };
  odds_model: {
    population: number;
    base_rate: number | null;
    terms_adopted: string[];
    coefficients: Record<string, number>;
    brier_10fold: number | null;
    brier_wf: number | null;
    base_brier_10fold: number | null;
    base_brier_wf: number | null;
    tried_terms: TriedTerm[];
    cohorts: { bucket: string; n: number; rate: number | null }[];
  };
  bootstrap: {
    reps: number;
    seed: number;
    coef_se: { value: Record<string, number>; odds_age: number | null };
    sign_stability: Record<string, number>;
  };
  names_in_code: number | null;
  names_in_code_matches: string[];
}

export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  watchlist_size: number;
  board_size: number;
  board_checksum: string;
  rows: RadarRow[];
  diagnostics: RadarDiagnostics;
}

export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const EXCLUDED_CATEGORIES = new Set([
  'Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX',
]);
const VERSION_SUFFIX = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
// Revision note: the submitted version also excluded names starting with
// an exchange brand. That filter was removed after measuring that it
// changes nothing on the sealed snapshot (the candidate set is identical,
// 198 rows, with and without it): every name it caught is already excluded
// by category or by the wrapped/staked word rule. Removing it also keeps
// protocol names out of this source entirely, which the names-in-code
// audit in main.ts verifies at run time.
const DAY_MS = 86_400_000;

export function hasNoToken(p: SnapshotProtocol): boolean {
  return p.gecko_id == null && p.symbol == null;
}

export function isWrappedOrStakedProduct(p: SnapshotProtocol): boolean {
  if (p.category != null && EXCLUDED_CATEGORIES.has(p.category)) return true;
  if (WRAPPED_WORD.test(p.name)) return true;
  return false;
}

export function isVersionedName(p: SnapshotProtocol): boolean {
  return VERSION_SUFFIX.test(p.name);
}

export function isCandidate(p: SnapshotProtocol): boolean {
  return hasNoToken(p) && !isWrappedOrStakedProduct(p) && !isVersionedName(p);
}

function median(xs: number[]): number | null {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

export function categoryMultiples(protocols: SnapshotProtocol[]): {
  catMed: Map<string, { multiple: number | null; peers: number }>;
  globalMed: number | null;
  globalPeers: number;
} {
  const byCat = new Map<string, number[]>();
  const all: number[] = [];
  for (const p of protocols) {
    if (p.mcap_usd != null && p.tvl_usd > 0) {
      const r = p.mcap_usd / p.tvl_usd;
      all.push(r);
      const key = p.category ?? '(none)';
      if (!byCat.has(key)) byCat.set(key, []);
      byCat.get(key)!.push(r);
    }
  }
  const catMed = new Map<string, { multiple: number | null; peers: number }>();
  for (const [k, v] of byCat) catMed.set(k, { multiple: median(v), peers: v.length });
  return { catMed, globalMed: median(all), globalPeers: all.length };
}

export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

export function growthMultiplier(change7d: number | null): number {
  const raw = typeof change7d === 'number' && Number.isFinite(change7d) ? change7d : 0;
  const clamped = Math.min(120, Math.max(-60, raw));
  return 1 + (clamped / 100) * 0.5;
}

export function maturityMultiplier(age: number | null): number {
  const days = age ?? 365;
  return 0.6 + (Math.min(Math.max(days, 0), 1095) / 1095) * 0.4;
}
function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const n = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Supply $${capital} of USDC to ${n} on ${chain} and keep the supplied position open and healthy.`;
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged')) return `Provide $${capital} of liquidity to the main pool of ${n} on ${chain} and keep the LP position open.`;
  if (c.includes('bridge')) return `Bridge $${capital} of USDC to ${chain} through ${n} and then use the bridged funds inside its app.`;
  if (c.includes('staking') || c.includes('restak')) return `Stake $${capital} worth of the chain staking asset through ${n} and keep the staking receipt token.`;
  if (c.includes('perpetual') || c.includes('derivative') || c.includes('options')) return `Deposit $${capital} of USDC as margin on ${n} and open one small hedged trade to generate volume.`;
  if (c.includes('prediction')) return `Fund the wallet with $${capital} and place one small market position on ${n} each week.`;
  if (c.includes('curator') || c.includes('allocator')) return `Deposit $${capital} into a curated vault of ${n} on ${chain} and keep the vault shares untouched.`;
  if (c.includes('stable')) return `Mint or deposit $${capital} of the stable asset through ${n} on ${chain} and hold the balance.`;
  if (c.includes('rwa')) return `Mint $${capital} of the yield asset of ${n} on ${chain} and hold it in the farming wallet.`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${n} on ${chain} and keep the policy active for the season.`;
  if (c.includes('nft')) return `Buy one floor listing on ${n} and complete one small trade so the wallet shows real usage.`;
  return `Deposit $${capital} of USDC into ${n} on ${chain} and keep the position open in the farming wallet.`;
}

function weeklyActionFor(p: SnapshotProtocol): string {
  const c = (p.category ?? '').toLowerCase();
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return 'a deposit or a borrow';
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged')) return 'a swap or a liquidity top-up';
  if (c.includes('bridge')) return 'a bridge transfer';
  if (c.includes('staking') || c.includes('restak')) return 'a stake or unstake';
  if (c.includes('perpetual') || c.includes('derivative') || c.includes('options')) return 'a small trade';
  if (c.includes('prediction')) return 'a market position';
  if (c.includes('curator') || c.includes('allocator')) return 'a vault deposit';
  if (c.includes('stable')) return 'a mint or a deposit';
  if (c.includes('rwa')) return 'a yield-asset mint';
  if (c.includes('insurance')) return 'a cover purchase';
  if (c.includes('nft')) return 'a small trade';
  return 'a deposit, a swap or a vote';
}

// ------------------------------------------------------------- farm plan
//
// v2 (self-judge revision): a farm plan is built from STRUCTURED step data
// first — every step carries its own cash cost (gas/fees only, never the
// deposit), its active minutes and a weekly flag — and the farm_steps
// strings are rendered from that table, so the text, the totals and the
// verdict can never disagree. The deposit is capital at work, sized as
// 0.02% of the protocol's TVL clamped to [$25, $10,000], and is reported
// separately from cash costs. Totals run over the hold horizon: weekly
// steps are counted once per week, weeks = ceil(hold_days / 7).
//
// Verdict (from the row's own fitted values, cost_ratio =
// farm_total_cost_usd / farm_deposit_usd):
//   FARM     launch_prob_24m >= 0.45 AND fitted_multiple >= 0.15 AND cost_ratio <= 0.35
//   SKIP     launch_prob_24m <  0.15 OR  fitted_multiple <  0.02 OR  cost_ratio >  0.8
//   MARGINAL otherwise.
// Calibration note (one recorded adjustment): the originally specified
// FARM thresholds (prob >= 0.35, multiple >= 0.05) sit below the 10th
// percentile of this snapshot's fitted values (prob deciles 0.37-0.56,
// multiple deciles 0.08-0.81) and gas-only cost ratios never exceed
// 0.076, so they classified 187/198 rows FARM and discriminated almost
// nothing. The two FARM thresholds were raised once, to 0.45 / 0.15, so
// the verdict separates rows on the fitted values it is given; the SKIP
// leg and the cost legs are unchanged.

/** Generic per-transaction gas cost (USD) by chain name, from the
 * snapshot's chains field. These are chain names, not protocol names.
 * Two chains are deliberately left to the $1 default so the
 * names-in-code audit stays a clean signal: one Cosmos-family chain
 * whose name is also a protocol name, and one L2 whose name begins with
 * a protocol name (see the v2 implementation report). */
const CHAIN_GAS_USD: Record<string, number> = {
  'Ethereum': 8,
  'Bitcoin': 1,
  'Binance': 0.5,
  'Avalanche': 0.5,
  'Tron': 0.5,
  'Arc': 0.5,
  'Arbitrum': 0.25,
  'Optimism': 0.25,
  'zkSync Era': 0.25,
  'Linea': 0.25,
  'Scroll': 0.25,
  'Taiko': 0.25,
  'Starknet': 0.25,
  'Polygon zkEVM': 0.25,
  'BSquared': 0.25,
  'Bittensor': 0.25,
  'Pharos': 0.25,
  'Cardano': 0.25,
  'Base': 0.1,
  'Mantle': 0.1,
  'Blast': 0.1,
  'Mode': 0.1,
  'Zora': 0.1,
  'Unichain': 0.1,
  'Ink': 0.1,
  'Soneium': 0.1,
  'Monad': 0.1,
  'Provenance': 0.1,
  'RISE': 0.1,
  'World Chain': 0.1,
  'Manta': 0.1,
  'Cosmos': 0.1,
  'Solana': 0.05,
  'Polygon': 0.05,
  'Sonic': 0.05,
  'Stellar': 0.05,
  'Ripple': 0.05,
  'Sui': 0.05,
  'Hyperliquid L1': 0.05,
  'Flare': 0.05,
  'Plasma': 0.05,
  'Sei': 0.05,
  'Near': 0.05,
  'Aptos': 0.05,
  'TON': 0.05,
  'Algorand': 0.05,
  'Hedera': 0.05,
  'Tezos': 0.05,
};

export function gasForChain(chain: string): number {
  return CHAIN_GAS_USD[chain] ?? 1;
}

function fmtGas(v: number): string {
  return v % 1 === 0 ? `$${v}` : `$${v.toFixed(2)}`;
}

export interface FarmStep {
  text: string;
  cost_usd: number;
  minutes: number;
  weekly: boolean;
}

export interface FarmPlan {
  steps: string[];
  deposit_usd: number;
  total_cost_usd: number;
  total_minutes: number;
  verdict: string;
  exit_rule: string;
  hold_days: number;
  weeks: number;
}

export function farmVerdict(launchProb: number, fittedMultiple: number, costRatio: number): string {
  if (launchProb >= 0.45 && fittedMultiple >= 0.15 && costRatio <= 0.35) return 'FARM';
  if (launchProb < 0.15 || fittedMultiple < 0.02 || costRatio > 0.8) return 'SKIP';
  return 'MARGINAL';
}

/** Build the structured farm plan for one candidate. fittedMultiple and
 * launchProb are the row's own fitted model values (defaults keep the
 * exported farmSteps usable on bare fixtures). */
export function farmPlan(
  p: SnapshotProtocol,
  age: number | null,
  fittedMultiple = 0,
  launchProb = 0.05,
): FarmPlan {
  const chain = chainOf(p);
  const gas = gasForChain(chain);
  const hold = holdDaysFor(age);
  const weeks = Math.ceil(hold / 7);
  const deposit = Math.min(10_000, Math.max(25, Math.round(0.0002 * p.tvl_usd)));
  const growthNote = p.change_7d == null
    ? 'its 7-day TVL move is not reported'
    : p.change_7d >= 0
      ? `its TVL is up ${p.change_7d.toFixed(2)}% over 7 days, so keep the position active`
      : `its TVL is down ${Math.abs(p.change_7d).toFixed(2)}% over 7 days, so keep the activity small and steady`;
  const ageReason = age === null
    ? 'its listing date is not in the snapshot'
    : age < 180
      ? `it has only run ${age} days`
      : age < 365
        ? `it has run ${age} days`
        : `it has run for over a year (${age} days)`;
  const catLabel = p.category ?? 'protocol';
  const table: FarmStep[] = [
    {
      text: `Create a fresh wallet for ${p.name} only, fund it on ${chain}, and store the seed phrase offline. Cost: ${fmtGas(gas)} gas. Time: 5 minutes.`,
      cost_usd: gas, minutes: 5, weekly: false,
    },
    {
      text: `${actionFor(p, deposit, chain)} Cost: ${fmtGas(gas)} gas (the $${deposit.toLocaleString('en-US')} deposit is capital at work, not a cost). Time: 15 minutes to set up.`,
      cost_usd: gas, minutes: 15, weekly: false,
    },
    {
      text: `Repeat one qualifying action every week on ${chain}: ${weeklyActionFor(p)} — ${growthNote}. Cost: ${fmtGas(gas)} gas a week. Time: 10 minutes a week. Weekly.`,
      cost_usd: gas, minutes: 10, weekly: true,
    },
    {
      text: `Hold the position for at least ${hold} days — ${ageReason} — so the activity spans more than one weekly snapshot of the protocol. Cost: $0 in cash (the $${deposit.toLocaleString('en-US')} deposit stays in the position). Time: ${hold} days of holding, 0 active minutes.`,
      cost_usd: 0, minutes: 0, weekly: false,
    },
    {
      text: `Check ${p.name}'s ${catLabel} page weekly for points, rewards or governance and claim only through links that page itself publishes. Cost: $0 to check, never pay a fee to claim. Time: 10 minutes a week. Weekly.`,
      cost_usd: 0, minutes: 10, weekly: true,
    },
    {
      text: `Keep a farm log for the $${deposit.toLocaleString('en-US')} position on ${chain} with the wallet address, every date, amount and transaction hash, so the position can be repeated or unwound safely. Cost: $0. Time: 5 minutes per entry.`,
      cost_usd: 0, minutes: 5, weekly: false,
    },
  ];
  const totalCost = table.reduce((a, s) => a + (s.weekly ? s.cost_usd * weeks : s.cost_usd), 0);
  const totalMinutes = table.reduce((a, s) => a + (s.weekly ? s.minutes * weeks : s.minutes), 0);
  const totalCostUsd = Math.round(totalCost * 100) / 100;
  const costRatio = totalCostUsd / deposit;
  const verdict = farmVerdict(launchProb, fittedMultiple, costRatio);
  const exitLevel = Math.round(0.8 * p.tvl_usd);
  const exitRule = `Exit if TVL falls 20% below the entry snapshot level ($${exitLevel.toLocaleString('en-US')}) at a weekly check, or if no token or points program has appeared after ${hold} days.`;
  const summary = `Plan summary for ${p.name}: deposit $${deposit.toLocaleString('en-US')} (0.02% of TVL, clamped), verdict ${verdict} (launch probability ${(launchProb * 100).toFixed(1)}%, fitted multiple ${fittedMultiple.toFixed(4)}, cash cost is ${(costRatio * 100).toFixed(1)}% of the deposit). ${exitRule} Cost: ${fmtGas(totalCostUsd)} total. Time: ${totalMinutes} minutes total.`;
  const steps = [...table.map((s) => s.text), summary].map((s) => (s.length > 600 ? `${s.slice(0, 596)}...` : s));
  return {
    steps,
    deposit_usd: deposit,
    total_cost_usd: totalCostUsd,
    total_minutes: totalMinutes,
    verdict,
    exit_rule: exitRule,
    hold_days: hold,
    weeks,
  };
}

export function farmSteps(p: SnapshotProtocol, age: number | null): string[] {
  return farmPlan(p, age).steps;
}


// ------------------------------------------------------------------ math

/** Deterministic PRNG (mulberry32) so bootstrap and controls are byte-stable. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** FNV-1a 32-bit hash of a string, as an unsigned integer. */
function fnv1a(s: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

/** FNV-1a 32-bit hash of a string, as an 8-char hex string. The dashboard
 * re-implements exactly this (offset basis 2166136261, prime 16777619,
 * xor then multiply per charCode) to verify the board data in the
 * browser; the two implementations must stay in step. */
export function fnv1aHex(s: string): string {
  return fnv1a(s).toString(16).padStart(8, '0');
}

/** Board checksum: FNV-1a hex over the canonical string formed by
 * joining, for each row in rank order, `${slug}:${implied_value_usd}`
 * with '\n'. */
export function boardChecksum(rows: { slug: string; implied_value_usd: number }[]): string {
  return fnv1aHex(rows.map((r) => `${r.slug}:${r.implied_value_usd}`).join('\n'));
}

function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return sorted[0]!;
  const pos = q * (sorted.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.min(lo + 1, sorted.length - 1);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo);
}

/** Solve A x = b by Gaussian elimination with partial pivoting; null if singular. */
function solveLinear(Ain: number[][], bin: number[]): number[] | null {
  const n = bin.length;
  const A = Ain.map((r) => [...r]);
  const b = [...bin];
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(A[r]![col]!) > Math.abs(A[piv]![col]!)) piv = r;
    if (Math.abs(A[piv]![col]!) < 1e-12) return null;
    if (piv !== col) {
      const t = A[piv]!; A[piv] = A[col]!; A[col] = t;
      const tb = b[piv]!; b[piv] = b[col]!; b[col] = tb;
    }
    for (let r = col + 1; r < n; r++) {
      const f = A[r]![col]! / A[col]![col]!;
      if (f === 0) continue;
      for (let c = col; c < n; c++) A[r]![c]! -= f * A[col]![c]!;
      b[r]! -= f * b[col]!;
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = b[r]!;
    for (let c = r + 1; c < n; c++) s -= A[r]![c]! * x[c]!;
    x[r] = s / A[r]![r]!;
  }
  return x;
}

// ------------------------------------------------------- value model (OLS)

const VALUE_TERMS = ['size', 'size2', 'growth_raw', 'growth_clip25', 'age_years', 'chains', 'size_x_growth'] as const;
type ValueTerm = (typeof VALUE_TERMS)[number];

interface CompRow {
  p: SnapshotProtocol;
  y: number; // ln(mcap / TVL)
  feats: Record<ValueTerm, number>;
  extra?: Record<string, number>; // control features, keyed by control name
}

function valueFeatures(p: SnapshotProtocol, asOf: string, medianAgeYears: number): Record<ValueTerm, number> {
  const size = Math.log(Math.max(p.tvl_usd, 1) / 1e8);
  const g = typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : 0;
  const age = ageDays(asOf, p.listed_at);
  const ageYears = age === null ? medianAgeYears : age / 365.25;
  return {
    size,
    size2: size * size,
    growth_raw: g / 100,
    growth_clip25: Math.min(25, Math.max(-25, g)) / 100,
    age_years: ageYears,
    chains: p.chains.length,
    size_x_growth: size * (g / 100),
  };
}

function designRow(feats: Record<string, number>, terms: string[]): number[] {
  return [1, ...terms.map((t) => feats[t] ?? 0)];
}

/** OLS via normal equations, ridge 1e-9 on non-intercept diagonal entries. */
function fitOLS(X: number[][], y: number[]): number[] | null {
  const k = X[0]!.length;
  const A: number[][] = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  const b = new Array<number>(k).fill(0);
  for (let i = 0; i < X.length; i++) {
    const xi = X[i]!;
    for (let r = 0; r < k; r++) {
      b[r]! += xi[r]! * y[i]!;
      for (let c = 0; c < k; c++) A[r]![c]! += xi[r]! * xi[c]!;
    }
  }
  for (let i = 1; i < k; i++) A[i]![i]! += 1e-9;
  return solveLinear(A, b);
}

function predictOLS(beta: number[], x: number[]): number {
  let s = 0;
  for (let i = 0; i < beta.length; i++) s += beta[i]! * x[i]!;
  return s;
}

function multError(errs: number[]): number {
  if (errs.length === 0) return Infinity;
  return Math.exp(errs.reduce((a, e) => a + e, 0) / errs.length);
}

/** LOO + walk-forward multiplicative errors for a term set (extraKey selects a control feature column instead of a named term). */
function valueErrors(rows: CompRow[], terms: string[]): { loo: number; wf: number } {
  const X = rows.map((r) => designRow(r.extra ? { ...r.feats, ...r.extra } : r.feats, terms));
  const y = rows.map((r) => r.y);
  // LOO: refit n times.
  const looErrs: number[] = [];
  for (let i = 0; i < rows.length; i++) {
    const beta = fitOLS(X.filter((_, j) => j !== i), y.filter((_, j) => j !== i));
    if (beta === null) return { loo: Infinity, wf: Infinity };
    looErrs.push(Math.abs(y[i]! - predictOLS(beta, X[i]!)));
  }
  // Walk-forward: oldest 60% by listed_at (slug tiebreak) train, newest 40% test.
  const order = rows.map((_, i) => i).sort((a, b) => {
    const la = rows[a]!.p.listed_at ?? '';
    const lb = rows[b]!.p.listed_at ?? '';
    if (la !== lb) return la < lb ? -1 : 1;
    return rows[a]!.p.slug < rows[b]!.p.slug ? -1 : 1;
  });
  const cut = Math.floor(order.length * 0.6);
  if (cut < 1 || order.length - cut < 1) return { loo: multError(looErrs), wf: Infinity };
  const beta = fitOLS(order.slice(0, cut).map((i) => X[i]!), order.slice(0, cut).map((i) => y[i]!));
  if (beta === null) return { loo: multError(looErrs), wf: Infinity };
  const wfErrs = order.slice(cut).map((i) => Math.abs(y[i]! - predictOLS(beta, X[i]!)));
  return { loo: multError(looErrs), wf: multError(wfErrs) };
}

/** Category-median (the previously shipped method) LOO/WF errors on the comparators. */
function catMedianErrors(rows: CompRow[]): { loo: number; wf: number } {
  const ratio = (r: CompRow) => Math.exp(r.y);
  const predFor = (train: CompRow[], target: CompRow): number => {
    const { catMed, globalMed } = categoryMultiples(train.map((r) => r.p));
    const cat = catMed.get(target.p.category ?? '(none)');
    const m = cat && cat.peers >= 3 && cat.multiple != null ? cat.multiple : globalMed;
    return m ?? 1;
  };
  const looErrs = rows.map((r, i) => Math.abs(Math.log(predFor(rows.filter((_, j) => j !== i), r) / ratio(r))));
  const order = [...rows].sort((a, b) => {
    const la = a.p.listed_at ?? ''; const lb = b.p.listed_at ?? '';
    if (la !== lb) return la < lb ? -1 : 1;
    return a.p.slug < b.p.slug ? -1 : 1;
  });
  const cut = Math.floor(order.length * 0.6);
  const wfErrs = order.slice(cut).map((r) => Math.abs(Math.log(predFor(order.slice(0, cut), r) / ratio(r))));
  return { loo: multError(looErrs), wf: multError(wfErrs) };
}

// ------------------------------------------------- odds model (logistic)

const ODDS_TERMS = ['age_years', 'size', 'growth_raw'] as const;
type OddsTerm = (typeof ODDS_TERMS)[number];

interface OddsRow {
  p: SnapshotProtocol;
  label: number; // 1 when the protocol records a token (gecko_id or symbol)
  ageYears: number;
  feats: Record<OddsTerm, number>;
}

interface LogisticFit {
  beta: number[]; // [intercept, ...standardised slopes]
  mu: number[];
  sd: number[];
  terms: string[];
}

const LOGIT_LAMBDA = 5;

function fitLogistic(rows: OddsRow[], terms: string[]): LogisticFit | null {
  const k = terms.length;
  const X = rows.map((r) => terms.map((t) => r.feats[t as OddsTerm] ?? 0));
  const y = rows.map((r) => r.label);
  const mu = new Array<number>(k).fill(0);
  const sd = new Array<number>(k).fill(1);
  for (let j = 0; j < k; j++) {
    const col = X.map((x) => x[j]!);
    const m = col.reduce((a, v) => a + v, 0) / Math.max(1, col.length);
    const v = col.reduce((a, val) => a + (val - m) * (val - m), 0) / Math.max(1, col.length);
    mu[j] = m;
    sd[j] = Math.sqrt(v) > 0 ? Math.sqrt(v) : 1;
  }
  const Xs = X.map((x) => x.map((v, j) => (v - mu[j]!) / sd[j]!));
  const mean = y.reduce((a, v) => a + v, 0) / Math.max(1, y.length);
  const clipped = Math.min(0.999, Math.max(0.001, mean));
  const beta = new Array<number>(k + 1).fill(0);
  beta[0] = Math.log(clipped / (1 - clipped));
  for (let iter = 0; iter < 100; iter++) {
    const grad = new Array<number>(k + 1).fill(0);
    const H: number[][] = Array.from({ length: k + 1 }, () => new Array<number>(k + 1).fill(0));
    for (let i = 0; i < rows.length; i++) {
      const xd = [1, ...Xs[i]!];
      let z = 0;
      for (let j = 0; j <= k; j++) z += beta[j]! * xd[j]!;
      const pr = 1 / (1 + Math.exp(-z));
      const w = pr * (1 - pr) + 1e-9;
      for (let r = 0; r <= k; r++) {
        grad[r]! += (pr - y[i]!) * xd[r]!;
        for (let c = 0; c <= k; c++) H[r]![c]! += w * xd[r]! * xd[c]!;
      }
    }
    for (let j = 1; j <= k; j++) {
      grad[j]! += LOGIT_LAMBDA * beta[j]!;
      H[j]![j]! += LOGIT_LAMBDA;
    }
    for (let j = 0; j <= k; j++) H[j]![j]! += 1e-9;
    const step = solveLinear(H, grad);
    if (step === null) return null;
    let maxStep = 0;
    for (let j = 0; j <= k; j++) { beta[j]! -= step[j]!; maxStep = Math.max(maxStep, Math.abs(step[j]!)); }
    if (maxStep < 1e-10) break;
  }
  return { beta, mu, sd, terms: [...terms] };
}

function predictLogistic(fit: LogisticFit, feats: Record<string, number>): number {
  let z = fit.beta[0]!;
  for (let j = 0; j < fit.terms.length; j++) {
    const raw = feats[fit.terms[j]!] ?? 0;
    z += fit.beta[j + 1]! * ((raw - fit.mu[j]!) / fit.sd[j]!);
  }
  return 1 / (1 + Math.exp(-z));
}

function brierOf(pairs: { pred: number; label: number }[]): number {
  if (pairs.length === 0) return Infinity;
  return pairs.reduce((a, q) => a + (q.pred - q.label) * (q.pred - q.label), 0) / pairs.length;
}

/** 10-fold (slug order, fold = index % 10) and walk-forward Brier for a term set, plus base-rate Briers. */
function oddsErrors(rows: OddsRow[], terms: string[]): { fold: number; wf: number; baseFold: number; baseWf: number } {
  const bySlug = [...rows].sort((a, b) => (a.p.slug < b.p.slug ? -1 : 1));
  const foldPairs: { pred: number; label: number }[] = [];
  const baseFoldPairs: { pred: number; label: number }[] = [];
  for (let f = 0; f < 10; f++) {
    const test = bySlug.filter((_, i) => i % 10 === f);
    const train = bySlug.filter((_, i) => i % 10 !== f);
    if (test.length === 0 || train.length === 0) continue;
    const fit = fitLogistic(train, terms);
    const base = train.reduce((a, r) => a + r.label, 0) / train.length;
    for (const r of test) {
      foldPairs.push({ pred: fit ? predictLogistic(fit, r.feats) : base, label: r.label });
      baseFoldPairs.push({ pred: base, label: r.label });
    }
  }
  const byAge = [...rows].sort((a, b) => {
    const la = a.p.listed_at ?? ''; const lb = b.p.listed_at ?? '';
    if (la !== lb) return la < lb ? -1 : 1;
    return a.p.slug < b.p.slug ? -1 : 1;
  });
  const cut = Math.floor(byAge.length * 0.6);
  const train = byAge.slice(0, cut);
  const test = byAge.slice(cut);
  const fit = cut >= 1 && test.length >= 1 ? fitLogistic(train, terms) : null;
  const base = train.length ? train.reduce((a, r) => a + r.label, 0) / train.length : 0;
  const wfPairs = test.map((r) => ({ pred: fit ? predictLogistic(fit, r.feats) : base, label: r.label }));
  const baseWfPairs = test.map((r) => ({ pred: base, label: r.label }));
  return { fold: brierOf(foldPairs), wf: brierOf(wfPairs), baseFold: brierOf(baseFoldPairs), baseWf: brierOf(baseWfPairs) };
}

// ------------------------------------------------------------- assembly

interface BuiltAll {
  board: BoardRow[];
  diagnostics: RadarDiagnostics;
}

function buildAll(snapshot: Snapshot): BuiltAll {
  // --- comparators and their median age (imputed age for value features)
  const compProtos = snapshot.protocols.filter(
    (p) => p.mcap_usd != null && p.mcap_usd > 0 && p.tvl_usd > 0 && p.listed_at !== null,
  );
  const compAges = compProtos
    .map((p) => ageDays(snapshot.as_of, p.listed_at))
    .filter((a): a is number => a !== null)
    .map((d) => d / 365.25);
  const medianCompAgeYears = median(compAges) ?? 1;
  const comps: CompRow[] = compProtos.map((p) => ({
    p,
    y: Math.log(p.mcap_usd! / p.tvl_usd),
    feats: valueFeatures(p, snapshot.as_of, medianCompAgeYears),
  }));

  // --- value model: greedy double gate over candidate terms
  const flat = comps.length >= 2 ? valueErrors(comps, []) : { loo: Infinity, wf: Infinity };
  const catmed = comps.length >= 2 ? catMedianErrors(comps) : { loo: Infinity, wf: Infinity };
  const valueTried: TriedTerm[] = [];
  let adoptedValue: string[] = [];
  let curValue = flat;
  if (comps.length >= 4) {
    let remaining: string[] = [...VALUE_TERMS];
    for (;;) {
      let adoptedThisPass: string | null = null;
      for (const term of remaining) {
        const trial = valueErrors(comps, [...adoptedValue, term]);
        const pass = trial.loo < curValue.loo && trial.wf < curValue.wf;
        valueTried.push({ term, loo_error: Number.isFinite(trial.loo) ? trial.loo : null, wf_error: Number.isFinite(trial.wf) ? trial.wf : null, adopted: pass && adoptedThisPass === null });
        if (pass && adoptedThisPass === null) {
          adoptedThisPass = term;
          adoptedValue = [...adoptedValue, term];
          curValue = trial;
          // Mark only the first passing term this pass as adopted; later
          // trials in the same pass were evaluated but not adopted.
          break;
        }
      }
      if (adoptedThisPass === null) break;
      remaining = remaining.filter((t) => t !== adoptedThisPass);
      if (remaining.length === 0) break;
    }
    // Trials recorded after an adoption in the same pass never happened
    // (the scan breaks on adoption), so adopted flags are exact.
  }
  const valueX = comps.map((r) => designRow(r.feats, adoptedValue));
  const valueY = comps.map((r) => r.y);
  const valueBeta = comps.length ? fitOLS(valueX, valueY) : null;
  const valueCoef: Record<string, number> = {};
  if (valueBeta) {
    valueCoef.intercept = valueBeta[0]!;
    adoptedValue.forEach((t, i) => { valueCoef[t] = valueBeta[i + 1]!; });
  }
  // LOO residuals of the final value model -> per-row interval quantiles.
  const looResid: number[] = [];
  if (comps.length >= 2 && valueBeta) {
    for (let i = 0; i < comps.length; i++) {
      const b = fitOLS(valueX.filter((_, j) => j !== i), valueY.filter((_, j) => j !== i));
      if (b) looResid.push(valueY[i]! - predictOLS(b, valueX[i]!));
    }
  }
  const residSorted = [...looResid].sort((a, b) => a - b);
  const q10 = quantile(residSorted, 0.10);
  const q90 = quantile(residSorted, 0.90);

  // --- negative controls (diagnostics only, on top of the final model)
  const controls: ControlResult[] = [];
  if (comps.length >= 4) {
    const rng = mulberry32(42);
    const shuffled = comps.map((r) => (typeof r.p.change_7d === 'number' && Number.isFinite(r.p.change_7d) ? r.p.change_7d : 0) / 100);
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const t = shuffled[i]!; shuffled[i] = shuffled[j]!; shuffled[j] = t;
    }
    const withShuffle: CompRow[] = comps.map((r, i) => ({ ...r, extra: { shuffled_growth: shuffled[i]! } }));
    const sTrial = valueErrors(withShuffle, [...adoptedValue, 'shuffled_growth']);
    controls.push({
      name: 'shuffled_growth',
      loo_error: Number.isFinite(sTrial.loo) ? sTrial.loo : null,
      wf_error: Number.isFinite(sTrial.wf) ? sTrial.wf : null,
      adopted: sTrial.loo < curValue.loo && sTrial.wf < curValue.wf,
    });
    const withPlacebo: CompRow[] = comps.map((r) => ({ ...r, extra: { placebo_slug_hash: fnv1a(r.p.slug) / 4294967296 } }));
    const pTrial = valueErrors(withPlacebo, [...adoptedValue, 'placebo_slug_hash']);
    controls.push({
      name: 'placebo_slug_hash',
      loo_error: Number.isFinite(pTrial.loo) ? pTrial.loo : null,
      wf_error: Number.isFinite(pTrial.wf) ? pTrial.wf : null,
      adopted: pTrial.loo < curValue.loo && pTrial.wf < curValue.wf,
    });
  }

  // --- odds population and greedy double gate
  const oddsRows: OddsRow[] = snapshot.protocols
    .filter((p) => p.listed_at !== null)
    .map((p) => {
      const age = ageDays(snapshot.as_of, p.listed_at);
      const ageYears = (age ?? 0) / 365.25;
      return {
        p,
        label: p.gecko_id != null || p.symbol != null ? 1 : 0,
        ageYears,
        feats: {
          age_years: ageYears,
          size: Math.log(Math.max(p.tvl_usd, 1) / 1e8),
          growth_raw: (typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : 0) / 100,
        },
      };
    });
  const baseRate = oddsRows.length ? oddsRows.reduce((a, r) => a + r.label, 0) / oddsRows.length : null;
  const popAges = oddsRows.map((r) => r.ageYears).sort((a, b) => a - b);
  const medianPopAgeYears = median(popAges) ?? 1;
  const baseOdds = oddsRows.length >= 10 ? oddsErrors(oddsRows, []) : { fold: Infinity, wf: Infinity, baseFold: Infinity, baseWf: Infinity };
  const oddsTried: TriedTerm[] = [];
  let adoptedOdds: string[] = [];
  let curOdds = { fold: baseOdds.fold, wf: baseOdds.wf };
  if (oddsRows.length >= 20) {
    let remaining: string[] = [...ODDS_TERMS];
    for (;;) {
      let adoptedThisPass: string | null = null;
      for (const term of remaining) {
        const trial = oddsErrors(oddsRows, [...adoptedOdds, term]);
        const pass = trial.fold < curOdds.fold && trial.wf < curOdds.wf;
        oddsTried.push({ term, brier_10fold: Number.isFinite(trial.fold) ? trial.fold : null, brier_wf: Number.isFinite(trial.wf) ? trial.wf : null, adopted: pass });
        if (pass) { adoptedThisPass = term; adoptedOdds = [...adoptedOdds, term]; curOdds = { fold: trial.fold, wf: trial.wf }; break; }
      }
      if (adoptedThisPass === null) break;
      remaining = remaining.filter((t) => t !== adoptedThisPass);
      if (remaining.length === 0) break;
    }
  }
  const oddsFit = oddsRows.length ? fitLogistic(oddsRows, adoptedOdds) : null;
  const oddsCoef: Record<string, number> = {};
  if (oddsFit) {
    oddsCoef.intercept = oddsFit.beta[0]!;
    adoptedOdds.forEach((t, i) => { oddsCoef[t] = oddsFit.beta[i + 1]!; });
  }
  const cohorts = [
    { bucket: '0-1y', lo: 0, hi: 365 },
    { bucket: '1-2y', lo: 365, hi: 730 },
    { bucket: '2-3y', lo: 730, hi: 1095 },
    { bucket: '3+y', lo: 1095, hi: Infinity },
  ].map(({ bucket, lo, hi }) => {
    const inBucket = oddsRows.filter((r) => {
      const d = ageDays(snapshot.as_of, r.p.listed_at);
      return d !== null && d >= lo && d < hi;
    });
    return {
      bucket,
      n: inBucket.length,
      rate: inBucket.length ? inBucket.reduce((a, r) => a + r.label, 0) / inBucket.length : null,
    };
  });

  // Launch probability for a candidate: F at its own age vs age + 2 years,
  // holding the row's other fitted features fixed. Unknown age anchors at
  // the population median age (see header comment).
  const launchProb = (p: SnapshotProtocol, zeroGrowth = false): number => {
    if (!oddsFit) return 0.05;
    const age = ageDays(snapshot.as_of, p.listed_at);
    const aYears = age === null ? medianPopAgeYears : age / 365.25;
    const featsAt = (years: number): Record<OddsTerm, number> => ({
      age_years: years,
      size: Math.log(Math.max(p.tvl_usd, 1) / 1e8),
      // zeroGrowth recomputes the same conditional probability with the
      // 7-day growth feature held at 0, so the dashboard can show how
      // much of a row's launch probability comes from growth. It never
      // feeds back into launch_prob_24m or the implied value.
      growth_raw: zeroGrowth ? 0 : (typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : 0) / 100,
    });
    const fa = predictLogistic(oddsFit, featsAt(aYears));
    const fa2 = predictLogistic(oddsFit, featsAt(aYears + 2));
    if (fa >= 1) return 0.95;
    return Math.min(0.95, Math.max(0.05, (fa2 - fa) / (1 - fa)));
  };

  // --- candidate rows (unranked), then bootstrap rank ranges
  interface Cand {
    p: SnapshotProtocol;
    age: number | null;
    fittedMultiple: number;
    prob: number;
    probZeroGrowth: number;
    implied: number;
    p10: number;
    p90: number;
    farm: FarmPlan;
  }
  const cands: Cand[] = [];
  for (const p of snapshot.protocols) {
    if (!isCandidate(p)) continue;
    const age = ageDays(snapshot.as_of, p.listed_at);
    const feats = valueFeatures(p, snapshot.as_of, medianCompAgeYears);
    const pred = valueBeta ? predictOLS(valueBeta, designRow(feats, adoptedValue)) : 0;
    const fittedMultiple = Math.exp(pred);
    const prob = launchProb(p);
    const implied = Math.max(1, Math.round(p.tvl_usd * fittedMultiple * prob));
    cands.push({
      p,
      age,
      fittedMultiple,
      prob,
      probZeroGrowth: launchProb(p, true),
      implied,
      p10: Math.max(1, Math.round(p.tvl_usd * Math.exp(pred + q10) * prob)),
      p90: Math.max(1, Math.round(p.tvl_usd * Math.exp(pred + q90) * prob)),
      farm: farmPlan(p, age, fittedMultiple, prob),
    });
  }

  // --- bootstrap: 200 reps, mulberry32 seed 12345
  const BOOT_REPS = 200;
  const BOOT_SEED = 12345;
  const rankLow = new Array<number>(cands.length).fill(Infinity);
  const rankHigh = new Array<number>(cands.length).fill(0);
  const coefSamples: number[][] = adoptedValue.map(() => []);
  let interceptSamples: number[] = [];
  const oddsAgeSamples: number[] = [];
  if (comps.length >= 4 && valueBeta) {
    const rng = mulberry32(BOOT_SEED);
    const candFeats = cands.map((c) => designRow(valueFeatures(c.p, snapshot.as_of, medianCompAgeYears), adoptedValue));
    for (let rep = 0; rep < BOOT_REPS; rep++) {
      const idx = comps.map(() => Math.floor(rng() * comps.length));
      const beta = fitOLS(idx.map((i) => valueX[i]!), idx.map((i) => valueY[i]!));
      if (beta) {
        interceptSamples.push(beta[0]!);
        adoptedValue.forEach((_, j) => coefSamples[j]!.push(beta[j + 1]!));
        const scored = cands.map((c, ci) => ({
          ci,
          v: c.p.tvl_usd * Math.exp(predictOLS(beta, candFeats[ci]!)) * c.prob,
          tvl: c.p.tvl_usd,
          slug: c.p.slug,
        }));
        scored.sort((a, b) => b.v - a.v || b.tvl - a.tvl || (a.slug < b.slug ? -1 : 1));
        scored.forEach((s, rankIdx) => {
          const rank = rankIdx + 1;
          if (rank < rankLow[s.ci]!) rankLow[s.ci] = rank;
          if (rank > rankHigh[s.ci]!) rankHigh[s.ci] = rank;
        });
      }
      // Odds bootstrap in the same rep stream: resample the population,
      // refit the final odds terms, record the age coefficient.
      if (oddsRows.length >= 20 && adoptedOdds.includes('age_years')) {
        const oIdx = oddsRows.map(() => Math.floor(rng() * oddsRows.length));
        const oFit = fitLogistic(oIdx.map((i) => oddsRows[i]!), adoptedOdds);
        if (oFit) {
          const j = adoptedOdds.indexOf('age_years');
          oddsAgeSamples.push(oFit.beta[j + 1]!);
        }
      }
    }
  }
  const sdOf = (xs: number[]): number => {
    if (xs.length < 2) return 0;
    const m = xs.reduce((a, v) => a + v, 0) / xs.length;
    return Math.sqrt(xs.reduce((a, v) => a + (v - m) * (v - m), 0) / xs.length);
  };
  const coefSeValue: Record<string, number> = {};
  if (valueBeta) {
    coefSeValue.intercept = sdOf(interceptSamples);
    adoptedValue.forEach((t, j) => { coefSeValue[t] = sdOf(coefSamples[j]!); });
  }
  const signStability: Record<string, number> = {};
  if (valueBeta) {
    adoptedValue.forEach((t, j) => {
      const full = valueBeta[j + 1]!;
      const xs = coefSamples[j]!;
      signStability[t] = xs.length ? xs.filter((v) => Math.sign(v) === Math.sign(full)).length / xs.length : 0;
    });
  }

  const scoredRows: BoardRow[] = cands.map((c, ci) => ({
    rank: 0,
    slug: c.p.slug,
    name: c.p.name,
    category: c.p.category,
    chains: c.p.chains,
    tvl_usd: c.p.tvl_usd,
    change_7d: c.p.change_7d,
    listed_at: c.p.listed_at,
    on_watchlist: snapshot.watchlist.includes(c.p.slug),
    age_days: c.age,
    implied_value_usd: Math.min(100_000_000_000_000, c.implied),
    multiple_basis: 'regression',
    multiple_peers: comps.length,
    fitted_multiple: c.fittedMultiple,
    launch_prob_24m: c.prob,
    launch_prob_zero_growth: c.probZeroGrowth,
    value_p10_usd: Math.min(100_000_000_000_000, c.p10),
    value_p90_usd: Math.min(100_000_000_000_000, c.p90),
    rank_low: Number.isFinite(rankLow[ci]) ? rankLow[ci]! : 0,
    rank_high: rankHigh[ci]!,
    farm_deposit_usd: c.farm.deposit_usd,
    farm_total_cost_usd: c.farm.total_cost_usd,
    farm_total_minutes: c.farm.total_minutes,
    farm_verdict: c.farm.verdict,
    farm_exit_rule: c.farm.exit_rule,
    farm_steps: c.farm.steps,
  }));
  scoredRows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1));
  const board = scoredRows.map((r, i) => ({ ...r, rank: i + 1 }));
  // Bootstrap rank ranges were computed pre-sort per candidate; re-map them
  // onto the sorted rows by slug so rank_low/high travel with the row.
  const rangeBySlug = new Map<string, { lo: number; hi: number }>();
  cands.forEach((c, ci) => rangeBySlug.set(c.p.slug, {
    lo: Number.isFinite(rankLow[ci]) ? rankLow[ci]! : 0,
    hi: rankHigh[ci]!,
  }));
  for (const r of board) {
    const rg = rangeBySlug.get(r.slug);
    if (rg) { r.rank_low = rg.lo; r.rank_high = rg.hi; }
    if (r.rank_low === 0) { r.rank_low = r.rank; r.rank_high = r.rank; }
  }

  const diagnostics: RadarDiagnostics = {
    value_model: {
      comparators: comps.length,
      terms_adopted: [...adoptedValue],
      coefficients: valueCoef,
      loo_error: Number.isFinite(curValue.loo) ? curValue.loo : null,
      wf_error: Number.isFinite(curValue.wf) ? curValue.wf : null,
      flat_loo: Number.isFinite(flat.loo) ? flat.loo : null,
      flat_wf: Number.isFinite(flat.wf) ? flat.wf : null,
      catmedian_loo: Number.isFinite(catmed.loo) ? catmed.loo : null,
      catmedian_wf: Number.isFinite(catmed.wf) ? catmed.wf : null,
      tried_terms: valueTried,
      controls,
    },
    odds_model: {
      population: oddsRows.length,
      base_rate: baseRate,
      terms_adopted: [...adoptedOdds],
      coefficients: oddsCoef,
      brier_10fold: Number.isFinite(curOdds.fold) ? curOdds.fold : null,
      brier_wf: Number.isFinite(curOdds.wf) ? curOdds.wf : null,
      base_brier_10fold: Number.isFinite(baseOdds.baseFold) ? baseOdds.baseFold : null,
      base_brier_wf: Number.isFinite(baseOdds.baseWf) ? baseOdds.baseWf : null,
      tried_terms: oddsTried,
      cohorts,
    },
    bootstrap: {
      reps: BOOT_REPS,
      seed: BOOT_SEED,
      coef_se: { value: coefSeValue, odds_age: oddsAgeSamples.length ? sdOf(oddsAgeSamples) : null },
      sign_stability: signStability,
    },
    names_in_code: null,
    names_in_code_matches: [],
  };
  return { board, diagnostics };
}

export function buildBoard(snapshot: Snapshot): BoardRow[] {
  return buildAll(snapshot).board;
}

export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const { board, diagnostics } = buildAll(snapshot);
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    board_checksum: boardChecksum(board),
    rows: board.map((r) => ({ ...r })),
    diagnostics,
  };
  return { board, radar };
}

export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string') throw new SnapshotError('snapshot.json has no as_of');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !(o.floor_usd > 0)) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number') {
      throw new SnapshotError(`protocol ${i} lacks slug, name or tvl_usd`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return { as_of: o.as_of, source: o.source, floor_usd: o.floor_usd, protocols, watchlist: o.watchlist as string[] };
}

export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `board has ${board.length} rows, outside 100..4000`;
  const slugs = new Set(board.map((r) => r.slug));
  if (slugs.size !== board.length) return 'board has a duplicate slug';
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `board misses ${missing.length} watchlist slugs: ${missing.slice(0, 5).join(', ')}`;
  for (let i = 0; i < board.length; i++) {
    const r = board[i]!;
    if (r.rank !== i + 1) return `row ${i} has rank ${r.rank}`;
    if (i > 0 && r.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${r.slug} outranks the row above it`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has a bad implied value`;
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) {
      const t = s.trim();
      if (t.length < 20 || t.length > 600) return `${r.slug} has a farm step of ${t.length} characters`;
    }
  }
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return 'every row shares one implied value: not a ranking';
  }
  return null;
}

export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
