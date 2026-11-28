# Token Launch Radar — methodology

This page is a report, not a pitch. Every figure rendered by `app.js` comes from `data.js`, which
`main.ts` writes from the sealed snapshot at run time. There is no list of protocol names anywhere
in the source, no network call, no clock read and no randomness: two runs of the program write
byte-identical output. The three screenshots are this same page in three states — the board, one
protocol's detail dossier, and a filtered view — and the source below is exactly what produced them.

## 1. The universe, and what the board refuses to rank

The snapshot holds 758 protocols at or above $5M TVL, each with ten fields. The radar splits them
by DefiLlama's own record, not by opinion:

- 416 protocols **record a token** (`gecko_id` or `symbol` non-null). Their token already trades,
  so they are not launch candidates. 144 carry a market-cap figure; 16 of those are zero or
  negative, leaving **128 usable valuation anchors**. They are shown in the "Live valuation
  anchors" panel, never ranked.
- 342 protocols **record no token** (both `gecko_id` and `symbol` null). Of these, 144 are
  wrapped, staked, bridged, versioned or exchange-named products. Their TVL belongs to a token
  that already trades, so ranking them as independent launches would be a category error. They are
  counted, grouped by reason and shown in "Set aside, not ranked", then excluded.
- The remaining **198 are independent launch candidates** and constitute the whole board.
  The house watchlist (40 names, TVL >= $50M and structurally independent) is fully covered;
  20 more sit above the floor but outside the house rule ("adjacent"), and 138 sit below it
  ("early"). The floor is a floor, never a ceiling: 158 of the 198 rows are outside the watchlist.

A protocol on this board *records no token*. That is a statement about DefiLlama's record, not
proof that no token exists; the detail view repeats the warning on every row.

## 2. The value model

`implied_value_usd` is the fully diluted market cap a token would command **if the protocol's
record stayed as it is**. It is derived, not asserted:

```
implied = TVL
        x category_anchor
        x (REFERENCE_TVL / TVL) ^ 0.25
        x momentum_factor
        x tenure_factor
        x early_factor
        x breadth_factor
        x tier_multiple
        x confidence_haircut
```

**Category anchor.** For each category, take every one of the 128 usable comparables and compute
`mcap_usd / tvl_usd`, winsorised to [0.01, 6]. The category median is blended in log space with
the universe median (0.214x) using an empirical-Bayes weight `w = n / (n + 6)`, then clamped to
[0.02, 2.0]. A category with one comparable therefore earns only 1/7 of its own median; a single
400x outlier cannot price a whole category. The global median itself is 0.214x — most DeFi tokens
trade well below their TVL, and the board reflects that rather than inventing a premium.

**Size curvature.** `(100M / TVL)^0.25` makes value sublinear in TVL: a $2.75B protocol is not
55 times as valuable as a $50M one. The exponent is stated in the model panel.

**Momentum.** `change_7d` is converted to a percentile rank over all 758 protocols, then mapped to
0.85–1.30x. The snapshot's median 7d change is about -8%, and one protocol reports +4448%; a
percentile rank keeps a market-wide drawdown from flattening every score and stops one outlier
from dominating. Missing 7d figures take the neutral 50th percentile.

**Tenure.** Days from `listed_at` to the snapshot's own `as_of` (never the wall clock) give up to
+30% over a 1,460-day cap. A long un-tokenised operating history is the strongest signal that a
launch, if it comes, is well earned. `listed_at` null takes the universe median age.

**Early factor.** Protocols tracked for <= 120 days get +10%: the early-user share of any future
allocation is still undiluted, which is precisely the "find it early" case this radar exists for.

**Breadth.** `1 + 0.14 * ln(1 + chains) / ln(30)` rewards multichain deployment with real user
surfaces rather than a single chain. **Tier multiple** is 1.10 (watchlist), 0.92 (adjacent),
1.04 (early). **Confidence haircut** of 0.94 applies when `listed_at` or `change_7d` is missing.

Values are rounded to whole dollars, floored at $1M, then forced into a strictly decreasing
sequence with a deterministic slug tie-break. Rank 1 is the highest implied value.

## 3. The farm plans

Each of the 198 rows carries five concrete steps, 296–505 characters each: entry and position
sizing with the protocol's real TVL, 7d change and chain; a category-specific activity loop
(lending loops, LP plus swap volume, RWA subscription and redemption windows, curated-vault
residence, canonical-bridge activity); tenure measured from the real `listed_at`; the valuation
thesis quoting the row's own anchor, momentum percentile, implied FDV and rank; and an explicit
cost, exit trigger and caveat. Gas budgets come from a per-chain table published in `data.js`.
The headline "implied $ per $1k" assumes an illustrative **7% of FDV** distributed to early users
pro-rata by TVL; it is labelled as an assumption everywhere it appears, so a reader can replace it.

Nothing here predicts whether or when a token is issued, and no allocation is promised. Values are
this entry's own claims, not make.fun's.

## 4. Reading the page

The board is sortable on every column and filterable by search, category, chain, tier, TVL band and
watchlist membership; the URL hash carries the state, so the filtered screenshot is reproducible.
Clicking any row opens the detail dossier: a factor-by-factor valuation decomposition with the
running FDV, all ten sealed fields, same-category comparables, a conviction composite and the full
five-step farm plan. The right rail states the formula and every coefficient, the coverage funnel,
category concentration, the live anchors and the exclusions — so the ranking can be audited
rather than merely admired.
