# UFC model repair and release evidence

Release evidence captured November 30, 2026. Completed results run through November 21, 2026. This report describes the exact exported `mma-chronological-v2` model, not an older training experiment.

## What the model can support

The rebuilt pipeline supports statistical UFC previews, comparisons with a simple Elo baseline, and explanations of its limitations. Its retrospective holdout shows useful discrimination on a selected experienced-fighter cohort. Prospective accuracy and superiority to sportsbook prices remain unestablished. The model omits unrecorded injuries, weight cuts, late replacements and other context that can alter a fight.

| Evaluation cohort, January 2025 onward | Bouts | Correct | Accuracy | Brier | Log loss |
|---|---:|---:|---:|---:|---:|
| Calibrated selected model, detailed eligible | 536 | 341 | 63.62% | 0.229408 | 0.650531 |
| Fixed-K Elo, those same detailed bouts | 536 | 288 | 53.73% | 0.246285 | 0.685718 |
| Production routing, all scored bouts | 999 | 601 | 60.16% | 0.237362 | 0.667121 |
| Fixed-K Elo, those same scored bouts | 999 | 548 | 54.85% | 0.246418 | 0.686000 |
| Elo fallback subgroup | 463 | 260 | 56.16% | 0.246571 | 0.686326 |

There are **1,012 decided holdout bouts** in total. Detailed eligibility covers **52.96%**, or 536 bouts. Another 463 use Elo; 13 are explicitly withheld because identity information cannot safely be reconciled. The all-bout ledger retains those withheld rows. The 63.62% figure must always be accompanied by its cohort and denominator.

The descriptive Wilson accuracy interval is 59.46–67.58% for the detailed cohort and 57.09–63.15% for routing. These are aggregate accuracy intervals, not individual-fight probability intervals. Bouts can share fighters and other dependencies. A paired event-date bootstrap, with 82 dates and 2,000 resamples, estimates routing-minus-Elo Brier difference at -0.00906, with a percentile interval of -0.01447 to -0.00384. This comparison does not establish a betting edge.

## Frozen evaluation protocol

The fitted model uses 2,814 unique eligible bouts through December 16, 2023. Blend selection uses 143 bouts from January 13 to June 29, 2024. Probability calibration uses a separate 143 bouts from July 13 to December 14, 2024. The held-out cohort spans January 11, 2025 through November 21, 2026. The mirrored fighter perspectives stay together within training; evaluation has one row per unique bout. All features for an event date are frozen before any result on that date updates history.

The selection grid chose 100% logistic regression. A positive calibration slope of 1.5884971002 was fitted on the calibration partition. The tree comparison remains visible. Calibration slightly worsened this holdout's Brier and log loss compared with raw logistic regression, whose values are 0.229369 and 0.650412. The published selection and calibration were retained rather than changed after seeing that result. Earlier walk-forward test accuracies were 54.18% in 2022, 56.52% in 2023, and 63.29% in 2024; performance has varied materially over time.

The 42 fitted inputs comprise an Elo difference, a log-history-count difference, and 20 career plus 20 last-five differences in observed striking, grappling, control and target distribution. Rates use aggregate actual elapsed seconds. Target shares are weighted by significant strikes landed. Both fighters need three complete prior telemetry bouts, and a later missing telemetry record prevents silent reuse of an older detailed profile. Age, stance, height and reach are excluded from fitting because the archive lacks trustworthy dated profile history. Stance remains descriptive only.

## Source and identity repairs

The source combines 8,043 archived UFCStats bouts in `rclavey/ufc` commit `c8242623506454bc8f3ff4f4818b7add6930d389` with 257 completed UFC bouts collected from ESPN: 255 decided and two draws. There are 8,300 completed source bouts overall, 8,156 decided. The collection preserves source URLs, hashes, timestamps, missingness and provider IDs. The seven fighter-bouts with zero significant strikes landed contribute zero target counts; no positive-exposure target distribution is invented.

The legacy DOB parser defaulted abbreviated months to January. That upstream bug is fixed in commit `8a39d6370fca866a0b6b24147fc745c114103a21`; the archived CSV was not silently rewritten. Supplement joins require recorded identity evidence, including clearly identified year/day agreements affected by that defect. Conflicting or unverified overlapping identities are quarantined.

A general archive check found three incompatible name/birth clusters. Verified ESPN evidence separates **Bruno Silva, born March 16, 1990**, provider `3895544`, from **Bruno Silva, born July 13, 1989**, provider `4333158`. Their 12 and 11 archived bouts now have separate histories. The evidence is committed in `data/ufc-identity-repairs.json`. Incompatible Roman Kopylov and Stewart Nicoll archive records remain unresolved and unavailable for forecasting. No identity is split merely because a fighter changes weight class.

Draws and no contests do not become binary losses or update Elo. Their observed telemetry may update history. An unresolved completed outcome blocks subsequent forecasts for its participants. Unknown fighters receive no numerical forecast. Upcoming provider IDs take precedence over name matching, and a conflicting known provider ID is rejected.

## Publication and regression safeguards

Model weights, feature schema, current profiles, source hashes, routing parameters and result cutoff are bound by `snapshotSha256`. The dashboard refuses mismatched exports. Historical matchup requests at or before the global snapshot cutoff receive no probability. Python and browser probabilities match on 20 held-out fixtures, including tree float32 branching; swaps complement every score.

The upcoming export contains five UFC cards and 41 available forecasts, with 13 fixtures explicitly unavailable. The prospective ledger stamps actual issue time, confirmed future schedule time, participant pair, provider IDs, model and snapshot hashes. Opponent replacements never settle a forecast for a different pair. Only the latest genuinely pre-start, nonwithdrawn snapshot per bout and pair counts in prospective scoring. Forty-one unpublished validation records from before the identity repair remain marked withdrawn in the audit trail and are excluded from performance.

Fourteen focused Python regression checks cover duration weighting, missingness, duplicate perspectives, date integrity, unknown outcomes, identity consistency, provider routing and ledger settlement. Browser tests cover parity, reciprocal probabilities, unknown fighters, missing recent telemetry, identity restrictions and past-snapshot rejection.

The original cross-promotion dashboard is preserved byte-for-byte as `data/ufc-dashboard-archive.json`, dated November 2, 2026. It does not supply the active UFC rating scale or claim validated cross-promotion accuracy.

## Reproduce

Use `requirements-models.txt`, a checkout of the public UFC source repository, and the committed supplement and identity-evidence files:

```bash
python scripts/build_ufc_model_bundle.py --source /path/to/ufc --supplement data/ufc-espn-supplement.json --output data/ufc-model.json
python scripts/build_ufc_dashboard_data.py --source /path/to/ufc --supplement data/ufc-espn-supplement.json --model data/ufc-model.json --output data/ufc-dashboard.json
python -m unittest discover -s tests -p 'test_ufc_pipeline.py' -v
node tests/test_ufc_browser.js
```

Full split IDs, every metric, source provenance and runtime versions are in `data/ufc-evaluation.json`; row-level outputs are `data/ufc-holdout-predictions.csv` and `data/ufc-routing-holdout.csv`. Future results belong in `data/ufc-forecast-ledger.json`, separately from retrospective replay.
