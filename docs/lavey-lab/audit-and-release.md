# The Lavey Lab statistical audit and release

Prepared November 30, 2026. This release corrects the accessible NHL and UFC pipelines and provides two recording-ready model explainers. It does not certify that every possible statistical limitation has disappeared. In particular, the original NHL player-model training workspace was unavailable, and some MMA identities remain unresolved.

## Completed work

| Workstream | Result |
| --- | --- |
| Project organization | Dedicated Lavey Lab workspace, action plan, recording blueprints, and development evidence. |
| NHL data | Official results, standings, and remaining schedule reconciled for all 32 teams. |
| NHL calculations | Reproducible team benchmark, dated player-model archive, corrected season/playoff simulation, and explicit baseline comparison. |
| MMA data | Unique completed bouts, verified supplemental telemetry, draws retained, evidence-backed identity handling, and separate missing-data states. |
| MMA calculations | Chronological training, selection, calibration, and evaluation; correct time units; exact browser export; scope and coverage reported. |
| Publishing | Active builders run in dependency order, source snapshots are preserved, targeted checks precede publication, and competing updates require a fresh build. |
| Recording | Two complete scripts with bullet prompts, first-person narration, graph directions, numerical reference tables, and dated development history. |

## NHL corrections and results

The previous season simulator started from zero points and a full season, selected a global top 16, reseeded rounds, and omitted proper playoff home ice. The browser also offered an unrelated approximate rerun. The replacement starts with official standings and simulates only the remaining official schedule. It uses division and wildcard qualification, the fixed playoff bracket, best-of-seven series, and the appropriate home-ice allocation. The separate approximate browser rerun is removed.

The source snapshot was captured November 30 at 18:57:03 UTC. Completed results run through November 29. It contains 12,711 historical completed games, including 429 completed games in the current season. The official current schedule has 1,344 games, with 915 remaining and 84 scheduled per team. Standings reconcile to completed games for points, games played, wins, regulation wins, regulation-plus-overtime wins, goals for, and goals against.

The active model is a separately identified fixed team Elo benchmark. It starts at 1,000, uses update factor 18, home adjustment 32, Elo scale 400, and 20% regression toward the initial rating between seasons. Every date's predictions are calculated before that date's results update ratings. These parameters were not retuned after inspecting the displayed checks.

| NHL evaluation | Games | Accuracy | Log loss | Brier |
| --- | ---: | ---: | ---: | ---: |
| Team benchmark, complete 2025–26 season | 1,312 | 53.20% | 0.695073 | 0.250645 |
| Expanding home-frequency baseline, same games | 1,312 | 52.21% | 0.693053 | 0.249951 |
| Team benchmark, 2026–27 through November 29 | 429 | 58.51% | 0.677728 | 0.242232 |

Lower log loss and Brier are better. The complete-season benchmark did not improve probability quality over the simple home baseline. The better current-season accuracy is a separate monitoring result. It does not replace the unfavorable complete-season comparison.

The season simulation uses 10,000 runs and fixed seed 20261130. Totals reconcile to 16 playoff entrants, eight second-round teams, four conference finalists, two Cup finalists, and one champion. These probabilities are conditional on the assumed ratings and outcome process. More simulations reduce Monte Carlo noise; they do not validate team strength or account for future injuries. Outcome type and score-margin sampling use the previous season, and ratings remain fixed within simulated futures.

The original March player-model study is preserved with its original cutoff and metrics. It reported 53.89% accuracy, 0.691877 log loss, and 0.249244 Brier on 1,104 later-season games. Ten finalists had been examined on that stated holdout, so it is selection-exposed. The available record shows 300 completed tuning trials, not the earlier requested 500–1,000. The July multi-league player/transfer snapshot is also dated and archived. Neither archive is represented as a fresh November player model.

Sources: [active NHL export](../../data/hockey-predictor.json), [official source snapshot](../../data/nhl-source-snapshot.json), [historical predictions](../../data/nhl-backtest-predictions.json), [NHL implementation](../../scripts/nhl_forecast.py), and [archived player study](../../data/hockey-dashboard.json).

## MMA corrections and results

The previous export combined random splits and imported results from different models. Its future-fight path could assign a training outcome to an unplayed matchup. It also had an inconsistent stance mapping and displayed a binomial win-rate interval as if it described uncertainty in an individual predicted fight probability. Those paths are replaced.

The active UFC model has 42 inputs: an Elo difference, a log-history-count difference, 20 career statistical differences, and the same 20 differences over the latest five complete telemetry bouts. The rates use total observed counts divided by actual aggregate elapsed time. Takedowns and submission attempts use a 15-minute unit; striking and knockdowns use a one-minute unit; control is a fraction of observed time; head/body/leg targeting is weighted by significant strikes landed.

Age, height, reach, and stance are excluded from fitting. The original biography scrape did not establish their historical availability, and the age parser had an additional concrete defect. The parser fix is published in [rclavey/ufc commit 8a39d63](https://github.com/rclavey/ufc/commit/8a39d6370fca866a0b6b24147fc745c114103a21). Archived ages were not silently rewritten.

The combined source contains 8,300 completed bouts, including 8,156 decided bouts. That total already includes the 257 completed bouts in the newer ESPN supplement across 20 events, including two confirmed draws, through November 21. Missing statistics remain missing. Zero landed significant strikes contribute zero target counts without inventing a distribution. Draws and no contests do not become binary losses. Unknown completed outcomes and unresolved identities restrict later forecasts.

The identity audit separates the two fighters named Bruno Silva using verified provider IDs and birth-date evidence. Other inconsistent or unverified identities are withheld. A current provider ID takes precedence over a name, and a changed opponent cannot settle a forecast for an earlier participant pair.

The final chronological partitions are:

| Purpose | Eligible unique bouts | Dates |
| --- | ---: | --- |
| Fit preprocessing and candidate models | 2,814 | Through December 16, 2023 |
| Choose blend | 143 | January 13 to June 29, 2024 |
| Fit calibration | 143 | July 13 to December 14, 2024 |
| Evaluate detailed predictions | 536 | January 11, 2025 to November 21, 2026 |

Selection chose 100% logistic regression. The gradient model remains a comparison. The positive calibration slope is 1.5884971002. Both orientations of a training bout stay in the same partition; evaluation uses one row per bout. All same-date features are frozen before any result from that date updates history.

| UFC evaluation | Bouts | Accuracy | Log loss | Brier |
| --- | ---: | ---: | ---: | ---: |
| Calibrated selected model, detailed eligible | 536 | 63.62% | 0.650531 | 0.229408 |
| Elo on the same detailed bouts | 536 | 53.73% | 0.685718 | 0.246285 |
| Actual routing policy, all scored bouts | 999 | 60.16% | 0.667121 | 0.237362 |
| Elo on those same scored bouts | 999 | 54.85% | 0.686000 | 0.246418 |

The complete denominator is 1,012 decided bouts: 536 detailed, 463 Elo fallback, and 13 withheld for unresolved identities. Detailed coverage is 52.96%. The 63.62% figure is not the all-fight channel accuracy. The routing policy combines detailed predictions where eligible with the labeled Elo fallback elsewhere.

Calibration slightly worsened this holdout's probability scores compared with raw logistic regression, whose Brier was 0.229369 and log loss 0.650412. The calibration fitted on the earlier period was retained in the frozen procedure. Earlier walk-forward selected-model accuracy varied: 54.18% in 2022, 56.52% in 2023, and 63.29% in 2024. These retrospective results support further testing and explanation, not a guarantee of stable future accuracy.

A paired event-date bootstrap estimates routing-minus-Elo Brier difference as -0.00906, with a 95% percentile interval from -0.01447 to -0.00384. It resamples 82 event dates 2,000 times. This is evidence against that Elo baseline in this historical sample. No verified contemporaneous market-odds comparison or profitability claim is available.

Sources: [full UFC evaluation](../../data/ufc-evaluation.json), [detailed prediction rows](../../data/ufc-holdout-predictions.csv), [all-bout routing rows](../../data/ufc-routing-holdout.csv), [identity evidence](../../data/ufc-identity-repairs.json), and [detailed MMA audit](mma-model-audit.md).

## Operational checks and future records

Six offline date-parser regressions, 16 NHL regressions, and 14 MMA regressions passed. Twenty actual held-out MMA fixtures match Python and browser calculations within the declared numerical tolerance, including fighter swaps and decision-tree float32 behavior. Syntax checks, source bindings, original archive equality, and snapshot consistency checks passed. DOM smoke checks exercised the NHL views.

After publication, the live NHL and UFC dashboards were inspected in a browser. Both loaded their current data and charts. The NHL matchup, season simulation, and model-quality views displayed the released numbers. The UFC cards and model explorer displayed the 41 forecasts, 13 unavailable fixtures, final evaluation, and separately identified Bruno Silva history. Swapping fighters preserved complementary probabilities. No application errors appeared in the inspected browser logs. The main release commit is `aa00cca9b467a7e19de178eea7208ff6638cfeee`; all 40 changed source, data, and documentation files were checked against the saved repository version. A subsequent copy review clarified UFC-only record labels and forecast availability without changing probabilities or data.

The source collector retains draw/no-contest activity, refreshes recent or incomplete statistics, expires mutable profile caches, and refuses to overwrite a known snapshot after an upcoming-feed failure. The publisher preserves the remote version by default, supports explicit live UFC refresh, and prevents an older caller checkout from silently replacing newer data. The model is built before the matching dashboard, and targeted regression checks run before publication.

The NHL ledger initially contains 101 pending forecasts. The UFC ledger contains 41 current forecasts across five upcoming cards, comprising 23 detailed and 18 Elo predictions; another 13 fixtures have no supported prediction. Both have zero settled prospective results at this release. Earlier unpublished MMA validation entries are marked withdrawn and excluded from scoring.

An issue timestamp records when a forecast was generated. For a public prospective track record, also preserve the first public commit or deployment establishing that the forecast was available before the event. Count one eligible final pre-start version per event and declared model, retain earlier versions, and never select the best revision after the result.

## Remaining work and launch decision

| Item | Status and next step |
| --- | --- |
| Original NHL player engine | Blocked by missing original GlobalHockey training source and raw inputs. Recover them before claiming a current player-model refresh. |
| NHL predictive advantage | Not demonstrated on the complete-season benchmark. Any next model revision needs a new development protocol and future evaluation. |
| UFC identity conflicts | Withheld rather than guessed. Resolve provider/name/DOB conflicts with documented evidence. |
| Lineups, goalies, injuries, weight cuts and short notice | Not verified fitted inputs in this release. Discuss separately and identify their source and uncertainty. |
| Prospective performance | Starts with the published forecast records; no settled results are available yet. |
| Market comparison | Requires verified time-stamped odds and an explicitly defined comparison or betting rule before any edge claim. |

The first two videos are ready as model explainers. The NHL video should present the benchmark as an experiment with a candid unfavorable comparison. The UFC video can explain its stronger retrospective result while retaining the eligibility, fallback, and withheld denominators. Both scripts describe the actual released methods and the evidenced development timeline.
