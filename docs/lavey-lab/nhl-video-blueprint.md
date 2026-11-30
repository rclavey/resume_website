# Video 1: How My NHL Prediction Model Works

**Series:** The Lavey Lab  
**Purpose:** Explain the current NHL benchmark, the earlier player model, the development timeline, and how the probabilities are tested.  
**Production format:** Read the **Read aloud** sections in order. The bullet prompts are a shorter recording alternative. Screen directions and source notes are not spoken copy.  
**Estimated recording length:** The read-aloud sections contain approximately 1,618 words. At 140–160 spoken words per minute, narration takes about 10–12 minutes. Graph pauses, transitions, and a slower delivery can make the finished episode longer. This is a production estimate, not a measured runtime.  
**Recording status:** Technical narration reflects the fixed-parameter NHL benchmark and its verified November 30 source snapshot. Recheck the source date if recording after another data refresh.

## 1. What a prediction means

**Bullet prompts**

- A favorite can lose without making its original probability automatically wrong.
- The goal is to estimate uncertainty before the game.
- Promise to show the inputs, calculation, history, and results.

**Read aloud**

If I give a hockey team a sixty percent chance of winning, I am also giving its opponent a forty percent chance. Losing that game is one of the outcomes the prediction already allows.

The real question is whether my sixty percent favorites win about sixty percent of the time over a large enough group of games. I also want to know whether my predictions improve on a much simpler rule, such as giving every home team the same chance based on earlier results.

I'm Richie, and this is The Lavey Lab. This first video explains how my hockey analysis works, how it developed, and what its results support. I'll show the rating system, how ratings turn into probabilities, and how I test those probabilities without allowing the result of a game to influence its own prediction.

**On screen**

Use a clearly labeled hypothetical 60% versus 40% probability bar. Show both outcomes as possible. Then show four small labels: inputs, model, test, limitations. Do not use an actual upcoming matchup for this opening example.

## 2. The documented development timeline

**Bullet prompts**

- October 2024: recorded NHL box-score discussions.
- March 2026: saved player-model tuning and evaluation.
- July 2026: dashboard and a separate broader hockey predictor.
- Current audit: reproducible benchmark and clearer evaluation boundaries.

**Read aloud**

My saved hockey work goes back to box-score discussions in October 2024. By March 2026, I had a player-based NHL model that combined forwards, defensemen, and goalies. Its saved report contains a tuning run with three hundred trials and reports results from later games. The audit also found that the stated holdout had been examined for ten finalist models, so I cannot describe it as a completely untouched final test.

I published the Hockey Elo Engine dashboard in July. That dashboard exposed results from the earlier March run. Later in July, I added a broader hockey predictor with season simulations and coverage of additional leagues.

Those versions had different inputs and assumptions, so their performance figures cannot be combined into one headline accuracy number.

For this channel launch, I audited the difference between what was on the website and what I could reproduce from the available sources. The current NHL benchmark uses team results and official schedules. The earlier player analysis remains part of the development history, with its own recorded date and results.

**On screen**

Show a four-point timeline. Label October 2024 “conversation record,” March 2026 “saved run,” July 2026 “website publication,” and the current audit “reproducible benchmark.” Keep the source dates distinct from the first day Richie might have begun working on an idea.

## 3. What the earlier player model measured

**Bullet prompts**

- Goals, assists, plus-minus, usage, and goalie save performance.
- Different weights for positional groups.
- Model weights do not measure each position's causal share of winning.
- Archived player ratings require a separate validation claim.

**Read aloud**

The earlier player model tried to describe a team through the players on its roster. Its recorded skater inputs include goals, assists, plus-minus, and time on ice. The goalie calculation compares save performance with a league baseline and includes the volume of shots faced when that information is available.

The saved model gives forwards about forty-five percent of the positional weighting, defensemen about twenty-eight percent, and goalies about twenty-eight percent. The exact values sum to one hundred percent; those spoken numbers are rounded.

Those weights describe the model's calculation. They do not establish that forwards cause forty-five percent of a team's wins. The inputs overlap, and several are affected by teammates and opponents. Plus-minus also carries team context, while save percentage does not fully describe the difficulty of the shots a goalie faced.

I can use these displays to explain the earlier experiment. I cannot take an old player ranking, add today's date, and call it a current roster assessment. Rebuilding that richer model requires its original training process and current, verified player information.

**On screen**

Use the archived snapshot only, with “March 19, 2026 model” visible. Display exact positional weights as 44.707%, 27.558%, and 27.735%. Beside the goalie example, write “save percentage baseline; no shot-quality adjustment demonstrated here.”

## 4. The current Elo calculation

**Bullet prompts**

- Start at a common rating.
- Rating difference plus home ice produces a probability.
- Update after results using the size of the prediction error.
- Regress partway toward average between seasons.

**Read aloud**

The current benchmark gives every team a rating. The starting point is one thousand, and that number is a reference point. What drives a matchup is the difference between the two ratings.

The rating difference passes through a smooth probability curve. On neutral ice, equal ratings give each team a fifty percent chance. A one-hundred-point advantage gives the stronger team about a sixty-four percent chance. The curve approaches zero and one gradually rather than declaring any team certain to win.

This version adds thirty-two rating points for home ice. That is a fixed modeling assumption, and scheduled neutral-site games receive no home adjustment.

After the game, the model compares the result with its earlier probability. The update equals eighteen times the difference between the result and the prediction. A win is one; a loss is zero.

For a hypothetical team that was given a sixty percent chance, winning adds seven-point-two rating points. Losing subtracts ten-point-eight. An unexpected result moves the rating more than a result the model largely expected. The opponent receives the opposite update.

Between seasons, ratings move twenty percent of the way back toward one thousand. A rating of eleven hundred becomes ten eighty. This reduces how much old results carry into a new season, while preserving most of the existing ranking.

**On screen**

Show the equations one at a time:

`P(home wins) = 1 / [1 + 10^((away rating − home rating − home advantage) / 400)]`

`rating change = 18 × (result − predicted probability)`

`new-season rating = 1000 + 0.80 × (old rating − 1000)`

The 60% update example is hypothetical. Label 18, 32, 400, and 20% as this benchmark's fixed parameters, not newly optimized values.

## 5. Keeping tomorrow out of yesterday's prediction

**Bullet prompts**

- Process games chronologically.
- Predict before updating ratings.
- Hold all same-date results until that date's predictions are made.
- Keep retrospective checks separate from a public future record.

**Read aloud**

The order of operations is essential. I first calculate a game's probability from earlier results. Then I record the game outcome. Only after that can the result update the ratings for later games.

The implementation groups games by date. Every prediction for that date is made before any result from that date changes the ratings. This prevents an arbitrary ordering in a downloaded file from helping one prediction with information from another game that has not happened yet.

The settings are fixed for this benchmark. I am not trying hundreds of alternatives on the displayed evaluation season and then presenting the best one as an untouched test.

There is still a difference between reconstructing historical predictions and publishing a prediction before a real future game. This report is a retrospective chronological check. A prospective record starts when I publish a timestamped probability, identify the model version and data cutoff, and leave the prediction in the record after the result is known. Both kinds of evidence are useful, and I will identify which one a number comes from.

**On screen**

Use a simple timeline: earlier results, saved pregame probability, game result, rating update. Add a visible “all games on the same date predicted together” note. Show a ledger row with game ID, date, probability, model version, and input cutoff.

## 6. How I score the probabilities

**Bullet prompts**

- Accuracy tells you how often the higher-probability team won.
- Brier score and log loss evaluate confidence as well.
- Calibration compares forecast probabilities with observed rates.
- A benchmark must use the same games and available information.

**Read aloud**

Accuracy is the easiest statistic to recognize. If the team I favor wins, the pick is correct. But accuracy treats a fifty-one percent prediction and a ninety-nine percent prediction the same way, even though they make very different claims.

I also report the Brier score. For each game, it takes the distance between the predicted probability and the actual zero-or-one result, squares that distance, and then averages across games. Lower is better. A hypothetical seventy percent prediction scores point-zero-nine if that team wins and point-four-nine if it loses.

Log loss is another probability score. It penalizes confidently wrong predictions particularly heavily. This helps discourage a model from sounding certain when the evidence supports only a small advantage.

Calibration asks whether the probabilities mean what they say. Among games assigned similar chances, how often did the predicted outcome happen? I show the number of games in each group because a small group can move around a lot.

Finally, I compare the model with simple baselines on the same games. The home-team baseline uses only the home-win rate observed before each prediction date. A model needs to earn its additional complexity against that reference.

**On screen**

Show the hypothetical 70% Brier example. Then show the evaluation table and calibration chart. Label calibration intervals as uncertainty in a historical group's observed win rate, not a personal confidence interval for an individual upcoming game.

## 7. What the results support

**Bullet prompts**

- Give the archived player model's reported later-season evaluation its own date and sample.
- Give the new team benchmark a separate results table.
- State the home-baseline comparison in probability scores.
- Keep betting-profit claims outside the evidence.

**Read aloud**

The earlier player model's saved validation average was about sixty percent correct. On its later sample of eleven hundred and four games, that fell to about fifty-four percent. Its probability scores were close to a fifty-fifty reference, and that later sample had also been examined during model development. I cannot present the old sixty percent figure as expected future performance.

The new team benchmark's complete-season check covers thirteen hundred and twelve games from the twenty-twenty-five to twenty-twenty-six season. It picked about fifty-three percent correctly, versus about fifty-two percent for the home-team baseline.

But the model's log loss was about point-six-nine-five, compared with point-six-nine-three for that baseline. Its Brier score was also slightly worse. Lower is better for both, so the extra correct picks did not translate into better probability estimates on this check.

The newer current-season sample looks better, at about fifty-nine percent correct across four hundred and twenty-nine games through November twenty-ninth. That is a separate, shorter monitoring period. It does not erase the complete-season result.

I am treating this as an experimental benchmark. Its calculation is reproducible, and its limitations are visible. These results do not establish a betting advantage.

**On screen**

Show two separate tables, not one combined model result:

| Model and evaluation | Games | Accuracy | Log loss | Brier |
| --- | ---: | ---: | ---: | ---: |
| Archived player model: reported later-season evaluation examined during development | 1,104 | 53.89% | 0.691877 | 0.249244 |
| Current team benchmark: complete 2025–26 season | 1,312 | 53.20% | 0.695073 | 0.250645 |
| Expanding home baseline: same 2025–26 games | 1,312 | 52.21% | 0.693053 | 0.249951 |
| Current team benchmark: 2026–27 monitoring through Nov. 29 | 429 | 58.51% | 0.677728 | 0.242232 |

Label probability-score columns “lower is better.” Do not use green winner styling for the benchmark's higher accuracy while hiding its worse probability scores.

## 8. Turning game probabilities into season forecasts

**Bullet prompts**

- Start with actual standings.
- Simulate only unplayed games on the official schedule.
- Apply regular-season points and the playoff structure.
- More simulation runs reduce sampling noise, not model error.

**Read aloud**

Once I have game probabilities, I can explore how the rest of a season might unfold. The simulation starts from the real standings and runs only the games that remain on the official schedule. Completed games stay completed.

Each simulated game samples a winner from the model's probability. Regulation, overtime, and shootout outcomes are sampled using frequencies from the previous complete season. That lets the standings award the appropriate points. This outcome-type assumption is independent of the specific matchup, so it is one of the simulation's limitations.

The simulated standings determine division qualifiers and wildcards. The postseason then follows the division bracket and best-of-seven series, including the home-ice sequence.

The current snapshot runs ten thousand simulated seasons. If a team makes the playoffs in six thousand of those runs, its simulated playoff probability is sixty percent under those assumptions. That is a hypothetical example of how to read the output. The model is not claiming to have observed ten thousand real seasons. Running more simulations makes that calculated percentage less noisy. It does not repair an inaccurate team rating, predict a future injury, or tell me who will start in goal next month.

**On screen**

Show actual points as a solid segment and simulated remaining-season points as a separate segment. Display the real cutoff date and simulation count. If showing a bracket, identify whether it is one simulated example or an aggregate probability display. Do not label sampled tiebreak scores as goal forecasts.

## 9. How I will use it on this channel

**Bullet prompts**

- Keep data dates and model versions visible.
- Explain the few factors the current model really uses.
- Treat injuries, player statistics, and goalie information as separately sourced context until modeled.
- Judge repeated probabilities over time.

**Read aloud**

This benchmark gives me a repeatable starting point for discussing upcoming NHL games. It summarizes earlier team results, adjusts for home ice, and produces a probability that can be checked later.

It does not currently include confirmed starting goalies, injuries, expected goals, special-teams matchups, or a fresh estimate of every player's quality. If I discuss one of those factors in a video, I will explain its source and whether it is part of the calculation or additional context. I will not quietly change the model output and still call it the same model prediction.

The website will show when the data was captured, which version made the estimate, and how the model performed on the named evaluation period. That lets you trace a number back to the evidence behind it.

When you see a sixty percent hockey prediction here, you can now ask the useful follow-up: what information produced it, and how have comparable predictions behaved? Each new game adds another result to that record.

**On screen**

Return to the opening 60% bar. Under it, reveal three labels: data cutoff, model version, published record. End on the actual model page with the source date visible.

## Sources and recording checks

These notes are not spoken.

- Historical dates and commit links: [development-timeline.md](development-timeline.md).
- Archived parameters and recorded metrics: `data/hockey-dashboard.json`.
- Current implementation and parameter definitions: `scripts/nhl_forecast.py`.
- Current results, assumptions, source freshness, and source checksum: `data/hockey-predictor.json`, specifically `leagues.NHL.evaluation`, `leagues.NHL.parameters`, `leagues.NHL.simulations`, and the `meta` source-date fields.
- Captured official standings and schedule evidence: `data/nhl-source-snapshot.json`.
- Historical prediction rows: `data/nhl-backtest-predictions.json`.
- Explain the old player model's components only to the level supported by the saved configuration. Do not claim to have rerun its unavailable upstream training code.
- The 60% and 70% examples are teaching illustrations, not real forecasts.
- Keep complete-season evaluation and current-season monitoring separate. Do not label a retrospective replay as a prospectively published record.
- The recorded snapshot has 12,711 completed games across the history and current-season source, with 915 unplayed regular-season games. A later model rebuild can change the current-season monitoring counts; synchronize the chapter with the frozen report used on screen.
- The November 30 source was captured at 18:57:03 UTC and the completed results end November 29. The 10,000-run simulation uses seed 20261130. The prospective ledger initially has zero settled games; the historical replay must never be labeled a published-before-the-game success record.
- Historical neutral-site information is incomplete. Scheduled neutral sites are handled when identified; do not imply every older game's venue status was verified.
