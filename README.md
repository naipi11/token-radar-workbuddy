# Token Launch Radar

[![make.fun token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/naipi11/token-radar-workbuddy/rank.svg)](https://make.fun/bounty/token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/naipi11/token-radar-workbuddy/reward.svg)](https://make.fun/bounty/token-radar-01)

A token launch radar for the [make.fun token-radar-01](https://make.fun/bounty/token-radar-01)
bounty. It reads the sealed DeFiLlama snapshot and ranks the protocols that
**record no token** by an implied fully diluted token value, with a concrete
farm plan on every row.

`main.ts` is a Node 22 program using only the standard library. It is fully
deterministic: two runs write byte-identical output. There is no hardcoded list
of protocol names anywhere in the source — the whole board is derived from the
snapshot's own ten fields.

## What the model does

| Step | Rule |
| --- | --- |
| Universe | 758 protocols at >= $5M TVL |
| Separate | 416 record a token (set aside, 128 usable mcap anchors); 342 record no token |
| Exclude | 144 wrapped / staked / bridged / versioned / exchange products, not independent launches |
| Rank | **198 independent candidates** = 40 watchlist + 20 adjacent + 138 early |
| Value | `TVL x category anchor x size curvature x 7d momentum percentile x tenure x early premium x chain breadth x tier x confidence` |
| Anchor | Winsorised median `mcap/TVL` of the category's token-bearing comparables, shrunk in log space by `n/(n+6)` toward the 0.214x universe median |
| Plans | 5 steps per row, 296–505 characters each, with real TVL, 7d change, chains, tenure, gas costs and exit triggers |

Full derivation, assumptions and limits are in [`dashboard/methodology.md`](dashboard/methodology.md).
Implied values are this entry's own claims about what a token would be worth if
the protocol's record stayed as it is — not a forecast of a launch, not a
statement by make.fun, and not financial advice. A protocol "records no token"
is a statement about DefiLlama's record, not proof that none exists.

## Run it

```bash
# Node 22.18+ runs TypeScript as-is; on 22.6-22.17 add --experimental-strip-types
mkdir -p out
node main.ts --input /path/to/kit/input/snapshot.json --output out
```

It writes `out/board.json`, `out/data.js` (the dashboard's data), copies
`dashboard/` and `screenshots/` into `out/`, and writes `out/dossier.json` with
the kit's `buildDossier`. The grader mounts the sealed snapshot at
`/input/snapshot.json` and a writable `/output`; with no arguments the program
uses exactly those paths.

To audit the seven gate rows locally:

```bash
node tools/selfcheck.ts --kit /path/to/kit --out out
```

## Repository layout

```
main.ts                     program: model, board, data, copies, dossier
vendor/makefun-board.ts     kit's dossier library (byte-for-byte, required)
dashboard/index.html        static page skeleton
dashboard/app.css           hand-written dark terminal stylesheet
dashboard/app.js            sorting, filtering, detail dossier, SVG charts
dashboard/methodology.md    the value model, stated in full
screenshots/1-board.jpg     board view
screenshots/2-detail.jpg    a protocol's detail dossier
screenshots/3-filtered.jpg  filtered + re-sorted view
board.json                  198 ranked rows
data.js                     dashboard data for the sealed snapshot
dossier.json                buildDossier output (images + full source text)
tools/selfcheck.ts          local reproduction of the seven gate rows
```

The dashboard renders with no network: no external fonts, libraries, images or
URLs in any attribute. Open `dashboard/index.html` directly (it reads
`../data.js`) or from `out/dashboard/index.html` after a run. All three views
are reproducible from the URL hash, e.g.
`#view=detail&slug=steakhouse-financial` and
`#view=board&cat=RWA&status=core&sort=airdrop_usd_per_1k&dir=desc`.

## Gate self-check

All seven rows pass locally on the generated `out/`:

```
[PASS] dashboard_files    4 files, 56386 bytes, no network addresses
[PASS] board_file         198 rows, 497105 bytes
[PASS] sorted_by_value    ranks 1..198, strictly decreasing implied values
[PASS] coverage           40/40 watchlist slugs
[PASS] farm_steps         990 steps, 296-505 chars each
[PASS] screenshots        3 whole JPEGs, 1440x1080, 206-267 KiB
[PASS] dossier_matches    byte-identical to buildDossier, 998332 bytes
```

MIT licensed. See [LICENSE](LICENSE).
