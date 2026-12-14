# The Lavey Lab

**December 14, 2026 recording snapshot.** Start with [Lavey Lab](https://rclavey.github.io/resume_website/lavey_lab.html), the [NHL lineup comparison](https://rclavey.github.io/resume_website/hockey_predictor.html#matchup), [Cup history](https://rclavey.github.io/resume_website/cup_history.html) or [UFC cards](https://rclavey.github.io/resume_website/elo_project.html#cards). The NHL schedule uses results through December 13. UFC cards use results through December 12. Scheduled UFC bouts have saved forecasts where eligible. Other pairings use Elo. The two forecast logs, the separate UFC model and evaluation files, and the build instructions below describe earlier snapshots. They cannot reproduce the December recording release. The player study used game participants and goalie usage observed after the start. Those inputs stay outside the current team forecast.

## November release archive

This project connects the NHL and UFC website analysis to reproducible evaluation and the channel's first two model explainer videos.

## Start here

- [NHL recording blueprint](nhl-video-blueprint.md): bullet prompts, first-person narration, equations, visual cues, and the recorded development history.
- [MMA recording blueprint](mma-video-blueprint.md): how the current UFC features and probability model work, the chronological evaluation, and the history of the earlier models.
- [Development evidence](development-timeline.md): dated commits, saved runs, and the limits of what those records establish.
- [Audit and release report](audit-and-release.md): corrected behavior, measured results, verification, and remaining limitations.

## Current scope

The active NHL forecast is a fixed-parameter team Elo benchmark built from official NHL results, standings, and schedules. The older player/position model remains a dated research archive. Its original training workspace was not available for a faithful rebuild. The current benchmark did not improve probability scores over a simple home-frequency baseline on the completed 2025–26 season, so it is presented as experimental.

The active MMA model is evaluated on UFC bouts. It uses pre-bout Elo and history counts plus time-weighted career and recent-fight statistics. Historical age, height, reach, and stance are excluded from fitted inputs because their accuracy or historical availability could not be established. Earlier multi-promotion ratings and models remain an explicitly dated archive. A UFC test result does not validate cross-promotion probabilities.

The repaired systems distinguish retrospective evaluation from forecasts actually recorded before future events. Neither system has a demonstrated betting-market advantage or an established prospective record at this release.

## Reproduce the release

Use macOS/Linux or WSL with Python 3.12, Git, Node.js, and curl. The publishing script uses the Unix `fcntl` lock and does not support native Windows Python. Install the tested numeric dependencies from the repository root:

```bash
python -m pip install -r requirements-models.txt
```

The NHL source snapshot is versioned with the website. The same input and fixed seed reproduce the simulation probabilities. Generation timestamps and new ledger issuance times are intentionally real timestamps and will differ:

```bash
python scripts/build_hockey_predictor_data.py --offline --runs 10000
python -m unittest discover -s scripts -p 'test_nhl_forecast.py'
```

For MMA, obtain the public raw UFC archive from [rclavey/ufc](https://github.com/rclavey/ufc). The release's source commit and exact CSV checksum are recorded in `data/ufc-evaluation.json`; use that pinned version when reproducing its numbers. Do not substitute the latest CSV and assume it is the evaluated input.

```bash
git clone https://github.com/rclavey/ufc.git ../ufc
git -C ../ufc checkout c8242623506454bc8f3ff4f4818b7add6930d389
python scripts/build_ufc_model_bundle.py --source ../ufc --supplement data/ufc-espn-supplement.json --output data/ufc-model.json --as-of 2026-11-30
python scripts/build_ufc_dashboard_data.py --source ../ufc --supplement data/ufc-espn-supplement.json --model data/ufc-model.json --output data/ufc-dashboard.json --as-of 2026-11-30
python -m unittest discover -s tests -p 'test_ufc_pipeline.py'
node tests/test_ufc_browser.js
```

The pinned source is used for its raw CSV, not to execute the old scraper or import old pickle files. The birth-month parser was subsequently repaired in [commit 8a39d63](https://github.com/rclavey/ufc/commit/8a39d6370fca866a0b6b24147fc745c114103a21). That code fix does not retroactively repair archived age values, and the current fitted model excludes them.

## Refresh without publishing

From the website repository root, refresh and reconcile official NHL data:

```bash
python scripts/build_hockey_predictor_data.py --refresh --runs 10000
```

To update UFC results, telemetry, identity evidence, and scheduled cards through the current date:

```bash
python scripts/refresh_ufc_espn.py --source ../ufc/ufc_data.csv --output data/ufc-espn-supplement.json --cache-dir ../ufc_http_cache
python scripts/build_ufc_model_bundle.py --source ../ufc --supplement data/ufc-espn-supplement.json
python scripts/build_ufc_dashboard_data.py --source ../ufc --supplement data/ufc-espn-supplement.json --model data/ufc-model.json --output data/ufc-dashboard.json
```

Rerun the targeted checks after a refresh. A failed reconciliation, identity check, source binding, or export parity check is a release failure. Do not edit the output probabilities or labels by hand to make a failed check pass. Preserve the source evidence and repair the input or implementation.

## Publish a verified refresh

The publisher builds in an isolated worktree based on the current remote `main`, preserves the existing forecast ledgers, runs the relevant regression checks, and pushes only generated files. A competing remote update causes the push to fail; rerun from the new head instead of rebasing stale generated results.

The commands below intentionally update the website when `--dry-run` is omitted. An ordinary UFC rebuild uses the versioned supplemental snapshot. Request `--refresh` to collect new UFC data before the build:

```bash
python scripts/publish_predictor_update.py hockey --dry-run
python scripts/publish_predictor_update.py ufc --source ../ufc --refresh --dry-run
```

After reviewing a successful dry run, use the same command without `--dry-run` to publish. `--supplement` explicitly supplies a replacement supplemental input; an unrequested older local copy must not overwrite a newer remote snapshot.

## Before recording

1. Read the relevant blueprint's recording status and its evaluation scope.
2. Refresh the data if the episode includes upcoming events. Use the static release numbers only when describing that dated release.
3. Show the data cutoff, model version, and evaluation sample beside a performance claim.
4. Use the **Read aloud** sections as the script. Treat the bullet prompts as a shorter alternative and keep visual directions out of the spoken copy.
5. Label invented arithmetic examples as hypothetical. Label historical player displays as archived.
6. Distinguish the detailed UFC subset from the all-bout routing result. Do not call a historical test an established live track record.
7. Keep every issued forecast after the result is known. Use the declared scoring policy and one scored forecast per bout or game, rather than selecting favorable revisions afterward.

## Remaining research

Recover the original GlobalHockey training source and raw inputs before refreshing the player model. Establish verified historical availability before adding lineup, goalie, injury, market-odds, or fighter-biography features. Resolve quarantined identity conflicts with evidence rather than guessing. Evaluate any new features or model choices in a new development period, preserve the already inspected evaluation periods as retrospective evidence, and measure future performance from the timestamped ledgers.
