// TOKEN LAUNCH RADAR — main.ts
// Node 22, standard library only, fully deterministic: two runs write identical bytes.
//
// Reads the sealed snapshot (--input <snapshot.json|dir>, default /input/snapshot.json),
// derives an implied token value for every independent pre-token protocol from the
// snapshot's own figures, writes output/board.json, output/data.js (the dashboard's
// data), copies dashboard/ and screenshots/ into output/, and writes output/dossier.json
// with the kit's buildDossier.
//
// The model is stated, not hardcoded:
//   implied = TVL x category anchor x size curvature x 7d momentum percentile
//             x un-tokenised tenure x early-entry premium x chain breadth
//             x candidate-status multiple x data-confidence haircut
// The category anchors are robust medians of mcap/TVL among the snapshot's own
// protocols whose token already trades, so the board is calibrated on sealed data.

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-board.ts';

// ---------------------------------------------------------------- types

interface Protocol {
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
interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: Protocol[];
  watchlist: string[];
}
interface Factors {
  anchor_x: number;
  size_x: number;
  momentum_x: number;
  tenure_x: number;
  early_x: number;
  breadth_x: number;
  status_x: number;
  confidence_x: number;
}
interface Row {
  rank: number;
  slug: string;
  name: string;
  status: 'core' | 'adjacent' | 'early';
  category: string;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number;
  momentum_pct: number;
  implied_value_usd: number;
  upside_x: number;
  airdrop_usd_per_1k: number;
  conviction: number;
  factors: Factors;
  farm_steps: string[];
}

// ---------------------------------------------------------------- cli

const here = fileURLToPath(new URL('.', import.meta.url));
const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const DASH_CAPS = { max_files: 400, max_bytes: 4_194_304 };
const DOSSIER_LIMIT = 1_572_864; // 1.5 MiB, the gate's cap
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  return eq === undefined ? fallback : eq.slice(name.length + 3);
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`token radar: no snapshot at ${inputFile}; pass --input <snapshot.json|dir>\n`);
  process.exit(2);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');
const snap: Snapshot = JSON.parse(readFileSync(inputFile, 'utf8'));

// ---------------------------------------------------------------- math

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const median = (xs: number[]): number => {
  if (xs.length === 0) return 0;
  const a = [...xs].sort((x, y) => x - y);
  const m = a.length >> 1;
  return a.length % 2 ? a[m]! : (a[m - 1]! + a[m]!) / 2;
};
const dayNum = (iso: string): number => Date.parse(`${iso}T00:00:00Z`) / 86_400_000;
const fmtUsd = (v: number): string =>
  v >= 1e9 ? `$${(v / 1e9).toFixed(2)}B` : v >= 1e6 ? `$${(v / 1e6).toFixed(1)}M` : v >= 1e3 ? `$${(v / 1e3).toFixed(0)}K` : `$${Math.round(v)}`;
const fmtPct = (v: number | null): string => v === null ? 'n/a' : `${v >= 0 ? '+' : ''}${v.toFixed(2)}%`;
const titleCase = (s: string): string => s.length ? s[0]!.toUpperCase() + s.slice(1) : s;

// ---------------------------------------------------------------- taxonomy

// Mirror the watchlist's structural exclusions so the radar can tell an
// independent launch candidate from a wrapped / bridged / exchange product.
const EXCLUDED_CATEGORIES = new Set([
  'Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX',
]);
const EXCHANGE_PREFIXES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];
const VERSION_MARKER = /\s(V\d+(?:\.\d+)?|v\d+(?:\.\d+)?|\d+\.\d+)$/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;

function derivative(p: Protocol): string | null {
  if (EXCLUDED_CATEGORIES.has(p.category ?? '')) return `category ${p.category}`;
  if (VERSION_MARKER.test(p.name)) return 'version-marker name';
  if (WRAPPED_WORD.test(p.name)) return 'wrapped/staked name';
  const ex = EXCHANGE_PREFIXES.find((x) => p.name.startsWith(x));
  if (ex) return `${ex}-prefixed exchange product`;
  return null;
}
const recordsNoToken = (p: Protocol): boolean => p.gecko_id === null && p.symbol === null;

// ---------------------------------------------------------------- model constants (published in the dashboard)

const MODEL = {
  ref_tvl_usd: 100_000_000,
  size_exponent: 0.25,
  momentum_low: 0.85,
  momentum_span: 0.45,
  tenure_cap_days: 1460,
  tenure_gain: 0.30,
  early_days: 120,
  early_gain: 0.10,
  breadth_gain: 0.14,
  breadth_log_base: 30,
  status_multiple: { core: 1.10, adjacent: 0.92, early: 1.04 },
  confidence_haircut: 0.94,
  anchor_floor: 0.02,
  anchor_ceiling: 2.0,
  ratio_winsor_lo: 0.01,
  ratio_winsor_hi: 6,
  shrink_k: 6,
  airdrop_share: 0.07,
  value_floor_usd: 1_000_000,
};

const P = snap.protocols;
const asOf = dayNum(snap.as_of);
const watch = new Set(snap.watchlist);

// 1. Calibrate category anchors on protocols whose token already trades and
//    whose market cap the snapshot carries. Winsorise, take a robust median,
//    shrink small categories toward the global median.
const comparable = P.filter((p) => !recordsNoToken(p) && p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0);
const ratioOf = (p: Protocol): number => clamp(p.mcap_usd! / p.tvl_usd, MODEL.ratio_winsor_lo, MODEL.ratio_winsor_hi);
const globalAnchor = median(comparable.map(ratioOf));
const byCategory = new Map<string, number[]>();
for (const p of comparable) {
  const k = p.category ?? 'Uncategorised';
  if (!byCategory.has(k)) byCategory.set(k, []);
  byCategory.get(k)!.push(ratioOf(p));
}
const anchorTable: { category: string; n: number; anchor_x: number; median_mcap_usd: number; examples: { slug: string; name: string; mcap_usd: number; tvl_usd: number; ratio: number }[] }[] = [];
for (const [category, rs] of [...byCategory].sort((a, b) => a[0].localeCompare(b[0]))) {
  const raw = median(rs);
  // Empirical-Bayes shrinkage in log space: a category with n comparables earns
  // weight n/(n+k) on its own median and the rest on the universe median, so a
  // single outlier comparable cannot price a whole category at 6x TVL.
  const w = rs.length / (rs.length + MODEL.shrink_k);
  const shrunk = Math.exp(w * Math.log(raw) + (1 - w) * Math.log(globalAnchor));
  const examples = comparable
    .filter((p) => (p.category ?? 'Uncategorised') === category)
    .sort((a, b) => b.mcap_usd! - a.mcap_usd!)
    .slice(0, 3)
    .map((p) => ({ slug: p.slug, name: p.name, mcap_usd: p.mcap_usd!, tvl_usd: p.tvl_usd, ratio: ratioOf(p) }));
  anchorTable.push({
    category, n: rs.length,
    anchor_x: clamp(shrunk, MODEL.anchor_floor, MODEL.anchor_ceiling),
    median_mcap_usd: median(comparable.filter((p) => (p.category ?? 'Uncategorised') === category).map((p) => p.mcap_usd!)),
    examples,
  });
}
const anchorOf = (category: string | null): number =>
  anchorTable.find((a) => a.category === (category ?? 'Uncategorised'))?.anchor_x ?? globalAnchor;

// 2. Momentum as a percentile rank over the whole sealed universe, so a
//    market-wide drawdown does not flatten every score and a 4448% outlier
//    cannot dominate. Missing 7d figures take the neutral 50th percentile.
const c7 = P.map((p) => p.change_7d).filter((v): v is number => v !== null).sort((a, b) => a - b);
function pctRank(v: number | null): number {
  if (v === null || c7.length < 2) return 0.5;
  let lo = 0, hi = c7.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (c7[m]! < v) lo = m + 1; else hi = m; }
  return clamp(lo / (c7.length - 1), 0, 1);
}

// 3. Tenure: days since DefiLlama first tracked the protocol, as of the
//    snapshot's own date (never the wall clock, so both runs agree).
const ages = P.filter((p) => p.listed_at !== null).map((p) => asOf - dayNum(p.listed_at!));
const medianAge = median(ages);
const ageOf = (p: Protocol): number => p.listed_at === null ? medianAge : Math.max(0, asOf - dayNum(p.listed_at));

// 4. Candidate universe: pre-token and structurally independent.
const preToken = P.filter(recordsNoToken);
const derivatives = preToken.filter((p) => derivative(p) !== null);
const candidates = preToken.filter((p) => derivative(p) === null);
const live = P.filter((p) => !recordsNoToken(p));

function statusOf(p: Protocol): Row['status'] {
  if (watch.has(p.slug)) return 'core';
  if (p.tvl_usd >= snap.floor_usd) return 'adjacent';
  return 'early';
}

function score(p: Protocol): Omit<Row, 'rank' | 'farm_steps'> {
  const category = p.category ?? 'Uncategorised';
  const age = ageOf(p);
  const momentum_pct = pctRank(p.change_7d);
  const anchor_x = anchorOf(p.category);
  const size_x = Math.pow(MODEL.ref_tvl_usd / p.tvl_usd, MODEL.size_exponent);
  const momentum_x = MODEL.momentum_low + MODEL.momentum_span * momentum_pct;
  const tenure_x = 1 + MODEL.tenure_gain * Math.min(age, MODEL.tenure_cap_days) / MODEL.tenure_cap_days;
  const early_x = age <= MODEL.early_days ? 1 + MODEL.early_gain : 1;
  const breadth_x = 1 + MODEL.breadth_gain * Math.log1p(p.chains.length) / Math.log(MODEL.breadth_log_base);
  const status = statusOf(p);
  const status_x = MODEL.status_multiple[status];
  const confidence_x = (p.listed_at === null || p.change_7d === null) ? MODEL.confidence_haircut : 1;
  const raw = p.tvl_usd * anchor_x * size_x * momentum_x * tenure_x * early_x * breadth_x * status_x * confidence_x;
  const implied_value_usd = Math.max(MODEL.value_floor_usd, Math.round(raw));
  const factors: Factors = { anchor_x, size_x, momentum_x, tenure_x, early_x, breadth_x, status_x, confidence_x };
  const conviction = Math.round(clamp(
    100 * (0.30 * momentum_pct + 0.22 * Math.min(age / MODEL.tenure_cap_days, 1)
      + 0.18 * Math.min(Math.log10(1 + p.tvl_usd / 1e7) / 2.5, 1)
      + 0.14 * Math.min(p.chains.length / 8, 1)
      + 0.10 * (status === 'core' ? 1 : status === 'adjacent' ? 0.7 : 0.8)
      + 0.06 * confidence_x),
    1, 100));
  return {
    slug: p.slug, name: p.name, status, category, chains: p.chains,
    tvl_usd: p.tvl_usd, change_7d: p.change_7d, listed_at: p.listed_at,
    age_days: Math.round(age), momentum_pct,
    implied_value_usd,
    upside_x: implied_value_usd / p.tvl_usd,
    airdrop_usd_per_1k: implied_value_usd * MODEL.airdrop_share / p.tvl_usd * 1000,
    conviction, factors,
  };
}

// 5. Rank. Deterministic tie-break on slug; force strict decrease of value.
const scored = candidates.map(score).sort((a, b) =>
  b.implied_value_usd - a.implied_value_usd || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
for (let i = 1; i < scored.length; i++) {
  if (scored[i]!.implied_value_usd >= scored[i - 1]!.implied_value_usd)
    scored[i]!.implied_value_usd = scored[i - 1]!.implied_value_usd - 1;
}

// ---------------------------------------------------------------- farm plans

// Per-chain cost assumptions (USD per transaction) used to make each plan
// concrete about what it costs; the numbers are stated in the dashboard.
const GAS: [string[], number][] = [
  [['Ethereum'], 8.40],
  [['Arbitrum', 'Base', 'Optimism', 'Linea', 'Mantle', 'Polygon', 'ZKsync Era', 'Scroll', 'Blast', 'Ink', 'Unichain', 'Plasma', 'Monad', 'Berachain', 'Sonic', 'Sei', 'Sui', 'Avalanche', 'Fantom', 'BOB', 'Flare', 'Stellar', 'Plume Mainnet', 'Hyperliquid L1', 'Arc', 'Pharos', 'Stable', 'Robinhood Chain', 'Mezo', 'Noble', 'Bittensor', 'BSquared', 'CORE', 'Babylon Genesis'], 0.35],
  [['Solana'], 0.02],
  [['Bitcoin'], 4.20],
  [['Binance'], 0.30],
  [['Tron'], 1.10],
  [['Algorand'], 0.05],
  [['Ripple'], 0.10],
];
function gasOf(chains: string[]): number {
  const c = chains[0] ?? 'Ethereum';
  for (const [names, usd] of GAS) if (names.includes(c)) return usd;
  return 0.60;
}
function groupOf(category: string): string {
  const c = category.toLowerCase();
  if (/lending|cdp|leveraged|credit|uncollateralized/.test(c)) return 'lending';
  if (/dexs|derivative|liquidity|prediction|perp/.test(c)) return 'dexs';
  if (/rwa|cedefi|insurance|token locker|indexes|anchor btc/.test(c)) return 'rwa';
  if (/basis trading|yield|farm|capital alloc|risk curator|governance incentive|staking pool|restaking|collateral markets/.test(c)) return 'yield';
  if (/chain|payment|wrapper|bridge|canonical/.test(c)) return 'infra';
  return 'general';
}
const ACTIVITY: Record<string, (r: Omit<Row, 'rank' | 'farm_steps'>, chain: string, chain2: string) => string> = {
  lending: (r, chain, chain2) =>
    `Borrow and repay against the deposit at a conservative 45-60% LTV on ${chain}${chain2 && chain2 !== chain ? ` or ${chain2}` : ''}, rolling the loop every 7-10 days. Keep utilisation visible on-chain: lending launches score distinct borrow days, repays and liquidation-free history, not raw notional. Target 8-12 signed transactions a month, and keep a small debt balance open so the address is never classified as a pure depositor.`,
  dexs: (r, chain, chain2) =>
    `Provide two-sided liquidity in the deepest ${chain} pool, then route a modest swap through it every 3-4 days. LP residence, taker volume and fee accrual are three separate task classes in most DEX snapshots; a passive LP alone is thin. Keep the position above $500 so dust filters do not discard the address, and record the pool token balance weekly.`,
  rwa: (r, chain, chain2) =>
    `Complete KYC or accreditation (1-3 business days), subscribe to the tokenised instrument and hold across a full reporting cycle. ${r.name}'s ${fmtUsd(r.tvl_usd)} is real-world collateral, so redemption windows rather than swap speed set the cadence: plan one subscription and one redemption per quarter, and keep the ownership receipt in the same wallet throughout.`,
  yield: (r, chain, chain2) =>
    `Deposit into the vault or strategy itself (not merely a wrapper contract), stay through at least two weekly rebalances and claim any receipt tokens so the position is legible on-chain. Curator and allocator launches historically track a vault's TVL share and the number of distinct weeks an address stayed allocated, so continuity beats a single large deposit.`,
  infra: (r, chain, chain2) =>
    `Use the canonical route rather than a third-party wrapper: bridge a small amount, keep a native balance on ${chain} across two separate weeks, and complete any testnet, delegation or light-validator task the project offers. Infrastructure launches reward chain-native activity and uptime, so a dormant balance is weaker than repeated small actions.`,
  general: (r, chain, chain2) =>
    `Use the protocol's primary product action (deposit, swap or mint) on ${chain} at least once a week, then a second distinct action type the following week. Airdrop scoring usually rewards distinct interaction days and distinct function selectors; log each transaction hash so the history is auditable if a snapshot is disputed.`,
};
function clampStep(s: string): string {
  let t = s.trim().replace(/\s+/g, ' ');
  if (t.length > 580) t = `${t.slice(0, 570).replace(/\s+\S*$/, '')}.`;
  return t;
}
function farmSteps(r: Omit<Row, 'rank' | 'farm_steps'>, rank: number, total: number, anchorX: number, anchorN: number): string[] {
  const chain = r.chains[0] ?? 'Ethereum';
  const chain2 = r.chains[1] ?? chain;
  const gas = gasOf(r.chains);
  const monthGas = (gas * 12).toFixed(2);
  const ticket = Math.max(250, Math.round(clamp(r.tvl_usd * 0.00002, 250, 5000) / 50) * 50);
  const group = groupOf(r.category);
  const statusLine = r.status === 'core'
    ? `It clears the ${fmtUsd(snap.floor_usd)} floor and the independence test, so it is one of the ${snap.watchlist.length} qualified watchlist names.`
    : r.status === 'adjacent'
      ? `It is above the ${fmtUsd(snap.floor_usd)} floor but outside the house watchlist, so the model applies a 0.92x adjacency multiple.`
      : `It sits below the ${fmtUsd(snap.floor_usd)} floor: smaller, earlier and cheaper to farm, with a less diluted early-user share.`;
  return [
    clampStep(`Allocate ~$${ticket.toLocaleString('en-US')} of stablecoins to ${r.name} (${r.category}) on ${chain}. The sealed snapshot puts its TVL at ${fmtUsd(r.tvl_usd)} with a ${fmtPct(r.change_7d)} 7-day move as of ${snap.as_of}, across ${r.chains.length} chain${r.chains.length === 1 ? '' : 's'}. A ${chain} deposit costs about $${gas.toFixed(2)} in gas and ~10 minutes; enter in 2-3 tranches over a week so one snapshot does not fix your average cost.`),
    clampStep(`${ACTIVITY[group]!(r, chain, chain2)} Budget ~$${monthGas} a month in gas at ${chain} rates and keep a small native-token buffer for withdrawals.`),
    clampStep(`DefiLlama first tracked ${r.name} on ${r.listed_at ?? 'an unreported day'} - ${r.age_days} days with no token recorded as of ${snap.as_of}. Sustained presence beats a single large deposit: keep the position live 8-12 weeks and touch it on at least 3 separate weeks. ${r.age_days > 900 ? 'A long un-tokenised operating history is the strongest tenure signal in this model.' : 'A short listing history means any future early-user allocation is still undiluted.'} Tenure multiplies this row's value by ${r.factors.tenure_x.toFixed(2)}x.`),
    clampStep(`Valuation: a ${anchorX.toFixed(3)}x category anchor, shrunk from n=${anchorN} live comparables toward the ${globalAnchor.toFixed(3)}x universe median. ${r.name}'s ${fmtUsd(r.tvl_usd)} TVL, ${(r.momentum_pct * 100).toFixed(0)}th-percentile 7d momentum, ${r.chains.length} chains and ${r.age_days} days un-tokenised give an implied FDV of ${fmtUsd(r.implied_value_usd)} (${r.upside_x.toFixed(2)}x TVL), rank ${rank} of ${total}. ${statusLine} Conviction ${r.conviction}/100.`),
    clampStep(`Total cost: ~$${(gas * 26).toFixed(2)} gas plus $${ticket.toLocaleString('en-US')} locked for 8-12 weeks. At the model's illustrative 7% early-user share, $1,000 of TVL maps to ~$${r.airdrop_usd_per_1k.toFixed(0)} of implied token value here - weigh that against gas and lock-up. Two consecutive weeks below -15% 7d TVL is the exit trigger. DefiLlama records no token for ${r.name}: a record, not proof none exists, so verify the project's own channels. No allocation is owed.`),
  ];
}

const total = scored.length;
const rows: Row[] = scored.map((r, i) => {
  const a = anchorTable.find((x) => x.category === r.category);
  return { rank: i + 1, ...r, farm_steps: farmSteps(r, i + 1, total, a?.anchor_x ?? globalAnchor, a?.n ?? 0) };
});

// ---------------------------------------------------------------- outputs

const categories = [...new Set(rows.map((r) => r.category))].sort();
const chains = [...new Set(P.flatMap((p) => p.chains))].sort();
const liveTop = comparable
  .slice()
  .sort((a, b) => b.mcap_usd! - a.mcap_usd!)
  .slice(0, 40)
  .map((p) => ({ slug: p.slug, name: p.name, category: p.category ?? 'Uncategorised', tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd!, ratio: ratioOf(p) }));
const derivativeGroups = new Map<string, { count: number; tvl_usd: number }>();
for (const p of derivatives) {
  const k = derivative(p)!;
  const g = derivativeGroups.get(k) ?? { count: 0, tvl_usd: 0 };
  g.count += 1; g.tvl_usd += p.tvl_usd;
  derivativeGroups.set(k, g);
}
const radar = {
  meta: {
    as_of: snap.as_of, source: snap.source, floor_usd: snap.floor_usd,
    protocol_count: P.length, watchlist_count: snap.watchlist.length,
    pre_token_count: preToken.length, derivative_count: derivatives.length,
    live_count: live.length,
    mcap_recorded_count: P.filter((p) => !recordsNoToken(p) && p.mcap_usd !== null).length,
    comparable_count: comparable.length,
    ranked_count: total, core_count: rows.filter((r) => r.status === 'core').length,
    adjacent_count: rows.filter((r) => r.status === 'adjacent').length,
    early_count: rows.filter((r) => r.status === 'early').length,
    aggregate_implied_usd: rows.reduce((n, r) => n + r.implied_value_usd, 0),
    median_implied_usd: median(rows.map((r) => r.implied_value_usd)),
    median_airdrop_per_1k: median(rows.map((r) => r.airdrop_usd_per_1k)),
    global_anchor_x: globalAnchor,
    model: MODEL,
    gas_usd_per_tx: Object.fromEntries([...GAS].map(([names, usd]) => [names[0], usd])),
    median_age_days: Math.round(medianAge),
  },
  anchors: anchorTable,
  live_top: liveTop,
  live_by_category: [...new Set(comparable.map((p) => p.category ?? 'Uncategorised'))].map((c) => ({
    category: c, count: comparable.filter((p) => (p.category ?? 'Uncategorised') === c).length,
  })).sort((a, b) => b.count - a.count),
  derivatives: {
    count: derivatives.length,
    reasons: [...derivativeGroups].map(([reason, g]) => ({ reason, ...g })).sort((a, b) => b.count - a.count),
    top: derivatives.slice().sort((a, b) => b.tvl_usd - a.tvl_usd).slice(0, 12)
      .map((p) => ({ slug: p.slug, name: p.name, category: p.category ?? 'Uncategorised', tvl_usd: p.tvl_usd, reason: derivative(p) })),
  },
  status_counts: {
    core: rows.filter((r) => r.status === 'core').length,
    adjacent: rows.filter((r) => r.status === 'adjacent').length,
    early: rows.filter((r) => r.status === 'early').length,
  },
  by_category: categories.map((c) => ({
    category: c, count: rows.filter((r) => r.category === c).length,
    implied_usd: rows.filter((r) => r.category === c).reduce((n, r) => n + r.implied_value_usd, 0),
    tvl_usd: rows.filter((r) => r.category === c).reduce((n, r) => n + r.tvl_usd, 0),
  })).sort((a, b) => b.implied_usd - a.implied_usd),
  by_chain: chains.map((c) => ({
    chain: c, count: rows.filter((r) => r.chains.includes(c)).length,
    implied_usd: rows.filter((r) => r.chains.includes(c)).reduce((n, r) => n + r.implied_value_usd, 0),
  })).sort((a, b) => b.implied_usd - a.implied_usd).slice(0, 24),
  categories, chains, rows,
};

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows })}\n`);
// A plain script assignment (no imports, no network): the page reads it from ../data.js.
writeFileSync(join(out, 'data.js'), `window.__RADAR__=${JSON.stringify(radar).replace(/</g, '\\u003c')};\n`);

function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  // Generated directories are rebuilt from scratch: a stale screenshot from a
  // previous run would otherwise push the dossier past its image-count cap.
  rmSync(to, { recursive: true, force: true });
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const path = join(from, name);
    if (!statSync(path).isFile()) continue;
    copyFileSync(path, join(to, name));
    copied.push(name);
  }
  return copied.sort();
}
const dashFiles = copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
const shots = copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
if (shots.length < 3) {
  process.stderr.write(`token radar: screenshots/ holds ${shots.length} image(s); 3 required (board, detail, filtered)\n`);
  process.exit(1);
}
for (const name of shots) if (!IMAGE_NAME.test(name)) {
  process.stderr.write(`token radar: screenshots/${name}: invalid image name\n`);
  process.exit(1);
}

// The dossier is written last: the scorer rebuilds it from this /output and compares bytes.
const dossier = buildDossier(out, { text_max_bytes: TEXT_MAX_BYTES, screenshots: SCREENSHOT_CAPS, dashboard: DASH_CAPS });
if (dossier.length > DOSSIER_LIMIT) {
  process.stderr.write(`token radar: dossier is ${dossier.length} bytes, over the 1.5 MiB gate cap\n`);
  process.exit(1);
}
writeFileSync(join(out, 'dossier.json'), dossier);

const stepLens = rows.flatMap((r) => r.farm_steps.map((s) => s.trim().length));
process.stdout.write(
  `token radar: ${P.length} protocols | ${live.length} record a token (${comparable.length} usable mcap anchors) | ` +
  `${preToken.length} record no token | ${derivatives.length} structural exclusions set aside | ${total} ranked\n` +
  `token radar: watchlist ${snap.watchlist.length} covered | status core ${radar.status_counts.core} / adjacent ${radar.status_counts.adjacent} / early ${radar.status_counts.early}\n` +
  `token radar: farm_steps ${stepLens.length} strings, ${Math.min(...stepLens)}-${Math.max(...stepLens)} chars | global anchor ${globalAnchor.toFixed(3)}x\n` +
  `token radar: wrote board.json, data.js, dashboard/ (${dashFiles.length} files), screenshots/ (${shots.length} images), dossier.json (${dossier.length} bytes)\n` +
  `token radar: top 5 ${rows.slice(0, 5).map((r) => `${r.rank}.${r.slug}=${fmtUsd(r.implied_value_usd)}`).join(' ')}\n`,
);
