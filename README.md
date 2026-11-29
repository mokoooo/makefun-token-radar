# makefun-token-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/mokoooo/makefun-token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/mokoooo/makefun-token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Token Launch Radar — a ranked board of pre-token protocols by implied launch
value, built from the sealed DefiLlama snapshot. Of 758 protocols it selects
the ones that record no token yet (excluding wrapped, staked and bridged
products and versioned siblings) and ranks 198 candidates. All 40
house-watchlist protocols are covered.

## The model (fitted at run time, no hand-set coefficients)

Implied value = TVL × fitted multiple × launch probability, where both
factors are fitted from the snapshot itself when the entry runs:

- **Fitted multiple.** On the 95 token-bearing comparators that carry a
  market cap and a listing date, an OLS regression fits `ln(mcap/TVL)`.
  Candidate terms (size, size², growth, age, chain count, interactions) are
  adopted only when they improve **both** leave-one-out CV and
  walk-forward CV (a double gate). On this snapshot the gate adopts size
  and size² only: LOO error ×4.32 / walk-forward ×5.01, against ×5.43 /
  ×7.09 for a flat median multiple and ×5.77 / ×7.18 for the
  category-median method this entry used previously.
- **Launch probability.** A regularised logistic regression fits the
  share of protocols that have recorded a token by a given age (empirical
  cohorts: 32.5% at 0–1 years, 79.1% past 3 years). The same double gate
  (10-fold and walk-forward Brier scores) adopts age and 7-day growth.
  Each candidate is weighted by the fitted probability that it launches a
  token within the next 24 months, given how long it has already run
  without one. This is also where 7-day growth enters implied value: the
  odds gate adopted the growth term, so a protocol's 7-day TVL growth
  moves its launch probability (each row reports that probability at its
  actual growth and at 0% growth), while the multiple regression's own
  growth terms were tried and rejected by its gate.

The board carries the model's own evidence with it: per-row p10–p90 value
intervals from the LOO residuals, bootstrap rank ranges (200 resamples,
fixed seed), and a diagnostics block — every term the gates tried and
rejected, two negative controls (shuffled growth and a slug-hash placebo,
both rejected), and a run-time audit confirming that no snapshot protocol
name appears as a whole word in the entry's own code. The dashboard
renders all of it in its Model evidence section, alongside text search,
category / chain / watchlist / growth filters, column sorting, and a
per-protocol detail view with a farm plan; views are shareable through
the URL hash (`#q=…&cat=…&chain=…&watch=1&growth=1&slug=…`). It is this
board's own model claim from the sealed snapshot, not a price prediction.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json
node --test test/model.test.mjs
```

`main.ts` (Node 22, standard library only) reads the snapshot, writes
`board.json`, the dashboard's `data.js`, copies `dashboard/` and
`screenshots/` to the output directory, and writes `dossier.json` with
`buildDossier` from `vendor/makefun-board.ts`. Two runs produce
byte-identical outputs. The entry is `main.ts` + `lib/` + `dashboard/` +
`screenshots/` + `vendor/`; `test/model.test.mjs` exercises the shipped
model in `lib/model.ts` (candidate filter, regression-fitted ranking,
the term-selection gates and negative controls, farm-step rules, board
validation, snapshot parsing) and the shipped dashboard files.

## License

MIT — see `LICENSE`.
