# Video 2: How My UFC Prediction Model Uses Fight Statistics

**Series:** The Lavey Lab  
**Purpose:** Explain the corrected UFC model's real inputs, calculation, development timeline, and evaluation.  
**Production format:** Read the **Read aloud** sections in order. Use the bullet prompts if recording more conversationally. Screen directions and source notes are not spoken.  
**Estimated recording length:** The read-aloud sections contain approximately 1,966 words. At 140–160 spoken words per minute, narration takes about 12–14 minutes. Graph pauses, transitions, and a slower delivery can make the finished episode longer. This is a production estimate, not a measured runtime.  
**Recording status:** Final narration uses the November 30, 2026 rebuilt report, with completed source events through November 21. The active model covers UFC; the broader multi-promotion experiment is historical context.

## 1. What a fight statistic can tell us

**Bullet prompts**

- Similar headline numbers can describe different fights.
- Consider time, opponents, offense, and defense.
- Promise to explain the actual model and its test.

**Read aloud**

Imagine two fighters who both land five significant strikes per minute. That number could come from very different situations. One might have built it against opponents who allowed a lot of offense. The other might have faced a difficult schedule. Their accuracy, defense, wrestling, and amount of available fight history could also be very different.

That is the problem my UFC project tries to organize: how do I turn a fighter's earlier performances into an understandable estimate for a new matchup?

I'm Richie, and this is The Lavey Lab. In this video, I'll explain the statistics my current model uses, how they become a probability, and the tests behind that number. I'll also show how the project developed from an Elo experiment into a larger statistics pipeline, and why the current version has a narrower, clearly evaluated scope.

**On screen**

Show two fictional fighter cards labeled “illustration,” each with five significant strikes per minute. Reveal different attempt rates and defensive numbers. Do not assign the invented values to actual fighters.

## 2. How the project developed

**Bullet prompts**

- August 2024: documented UFC Elo experiments.
- December 2024: scraping work in conversation history.
- By October 2025: richer statistics and several model families.
- July 2026: dashboard, model explorer, broader promotion experiment.
- Current audit: corrected evaluation and UFC-only active scope.

**Read aloud**

The earliest public version I can point to is from August 2024. It already includes UFC Elo calculations and experiments with experience, finish methods, and inactivity. I listed that project on my portfolio that month.

My saved discussion history includes UFC scraping work in December 2024. By the first visible commit in the larger UFC repository, in October 2025, the project already contained detailed fight statistics, logistic models, recent-fight windows, gradient boosting, a neural network, and style analysis. That commit preserves those components together; it does not tell me the exact date each one was first written.

In July 2026, the website gained the analytics dashboard and model explorer. Later that month, the experiment expanded to multiple promotions.

For this channel launch, I audited the data and testing process. The active prediction system now has a defined UFC scope. The broader MMA work remains in the development history. Expanding again requires compatible data and a separate evaluation, because a model's UFC results do not establish its accuracy everywhere else.

**On screen**

Use a dated timeline with separate labels for “repository record,” “conversation record,” and “website release.” Show the 2024 source, 2025 components, July 2026 dashboard, and current audited pipeline. Do not use model count as a quality score.

## 3. Start with one completed bout

**Bullet prompts**

- One bout has one identity and outcome.
- Preserve both fighters' statistics without counting the bout twice in evaluation.
- Keep missing values separate from observed zeros.
- Use stable provider IDs and checked identity matches.

**Read aloud**

The basic unit is one completed bout. I need the fighters, the date, the result, the duration, and the recorded actions for each fighter. A draw or a no contest does not become a win-or-loss training label. Its observed statistics and date still belong in the history. If a completed result cannot be resolved, the system preserves the record and blocks affected forecasts until it is checked.

The historical source archive contains UFCStats-derived records. The refresh adds more recent completed UFC events from ESPN, with the event and fighter identifiers retained. Matching two sources requires checking that they refer to the same person and the same fight. For example, the archive included two fighters named Bruno Silva, one a flyweight and one a middleweight. Their histories need separate identities even though the name is identical.

The audit found an example of why that checking is useful. An older date parser could turn an abbreviated birth month into January, producing incorrect ages. That parser was corrected in November 2026, but changing the parser does not repair every historical row automatically. The current prediction features exclude those legacy age values.

The same question applies to other profile details: were they recorded before the fight? The archive does not establish that for stance, height, and reach. Those fields are excluded from the fitted inputs too. A value visible on a fighter's current page cannot automatically be treated as information available years earlier.

Missing statistics also need to stay missing. If a fighter has a recorded zero takedowns, that tells me something. If the source does not provide takedown data, entering zero would invent a performance that was never observed. The pipeline checks the fields before using that bout in a detailed statistical profile.

**On screen**

Show one real source row with identifiers and capture date, then a sanitized model row. Highlight “0 recorded attempts” versus “missing field.” For the birth-date example, show the parser rule and its correction evidence without implying all possible date defects have been eliminated.

## 4. Normalize the statistics to a common scale

**Bullet prompts**

- Significant strikes and knockdowns per minute.
- Takedowns and submission attempts per fifteen minutes.
- Control as a share of recorded fight time.
- Target shares are percentages, not strike counts.
- Aggregate counts over total time.

**Read aloud**

A fighter who spends fifteen minutes in the cage has more opportunity to accumulate actions than someone whose fight ends after ninety seconds. I therefore turn raw counts into rates.

Significant strikes and knockdowns are expressed per minute. Takedowns and submission attempts are expressed per fifteen minutes. Those units make each number easier to read; they do not change the underlying information.

For example, landing sixty significant strikes in ten minutes is six per minute. Landing three takedowns in ten minutes is four-point-five per fifteen minutes. Those are hypothetical examples.

Control time becomes a fraction of the total recorded fight time. Five minutes of control during fifteen minutes in the cage is one-third.

Head, body, and leg targeting are shares of landed significant strikes. Forty head strikes out of fifty landed significant strikes is an eighty percent head-target share. A share must not be treated as forty strikes or divided by time as if it were an action count.

When I combine fights, I add the recorded counts and the time before calculating the rate. This avoids giving a one-minute fight the same influence as a fifteen-minute fight simply because each occupies one spreadsheet row.

**On screen**

Show the three hypothetical calculations:

`60 strikes ÷ 10 minutes = 6 strikes per minute`

`3 takedowns ÷ 10 minutes × 15 = 4.5 per 15 minutes`

`40 head strikes ÷ 50 significant strikes = 80% head-target share`

Add `control fraction = control seconds ÷ fight seconds`. Label every chart axis with its unit.

## 5. Describe both sides of the matchup

**Bullet prompts**

- Offense and what opponents did against the fighter.
- Career history and the last five complete observed bouts.
- At least three complete prior bouts for each fighter.
- Elo and history depth, with current-profile metadata excluded.
- Use fighter-to-opponent differences.

**Read aloud**

I include what a fighter does and what opponents have done against that fighter. That means strikes landed and absorbed, takedowns completed and allowed, control time and opponent control, along with the other recorded actions.

The detailed profile has two views of the available history: the career record in this dataset, and the last five bouts with complete statistics. The shorter window allows more recent performances to affect the comparison, while the longer history gives a broader reference.

Both fighters need at least three complete prior bouts for the detailed model. If a more recent fight lacks the required statistics, I do not describe an older profile as fully current. The system falls back to its simpler Elo estimate and identifies that change in coverage.

Elo summarizes earlier wins and losses relative to the opponent's rating. This version starts fighters at one thousand and updates by thirty-two times the prediction error after a result. The model also includes the difference in the amount of usable history, with a logarithm that reduces how quickly that count grows.

Each of the two statistical windows contains twenty measures. Together with the Elo difference and the history-depth difference, that gives the detailed model forty-two numerical inputs. More inputs do not automatically mean more insight; each one still needs to survive a fair evaluation.

The main inputs are differences between the two fighters. A positive striking-rate difference means the first fighter's recorded rate is higher. It does not automatically mean that fighter will win; the model considers it alongside the other features. These observed rates are not fully adjusted for the quality of every opponent. Including Elo adds a separate rating signal, but it does not erase that limitation from the underlying statistics.

**On screen**

Show two real profiles and a difference column. Mark the available bouts and data cutoff. Label the short window “last five complete observed bouts,” particularly if earlier gaps exist. Keep the distinction between an Elo-only fallback and the detailed model visible.

Optional reference graphic for the twenty measures in each window:

| Recorded measure | Unit | Paired opponent measure |
| --- | --- | --- |
| Knockdowns | Per minute | Knockdowns absorbed per minute |
| Significant strikes landed | Per minute | Significant strikes absorbed per minute |
| Significant strikes attempted | Per minute | Significant strike attempts faced per minute |
| Takedowns landed | Per 15 minutes | Takedowns allowed per 15 minutes |
| Takedowns attempted | Per 15 minutes | Takedown attempts faced per 15 minutes |
| Submission attempts | Per 15 minutes | Submission attempts faced per 15 minutes |
| Control | Fraction of bout time | Opponent control fraction |
| Head, body, and leg targeting | Three shares of landed significant strikes | Three corresponding shares of opponents' landed significant strikes |

Ten own measures plus ten opponent measures, repeated for career and last-five windows, produce forty profile differences. Elo and log history-depth differences bring the total to forty-two. No legacy age or current-profile stance, height, or reach enters the fitted vector.

## 6. How those inputs become a probability

**Bullet prompts**

- Logistic regression combines standardized feature differences.
- Gradient boosting models conditional relationships with small trees.
- Compare a limited set of mixtures using a separate selection period.
- Fighter-order reversal must reverse the probability.
- Calibrate confidence on another later period.

**Read aloud**

The rebuilt system compares two model families. Logistic regression combines the feature differences into a score and passes that score through a probability curve. Its inputs are standardized using information from the training period, so variables with very different units can be handled consistently.

The second model uses gradient-boosted decision trees. Small trees can capture conditional relationships, such as one combination of striking and grappling differences behaving differently from another. More flexibility also creates more opportunity to fit noise, so the settings and evaluation boundaries need to be controlled.

I compared a small, predefined set of ways to mix those two models. The selection period gave all the weight to logistic regression. The final selected prediction therefore comes from that model, and the gradient-boosting result remains available as a comparison. Having more components does not, by itself, make a prediction better.

The prediction is also checked in both fighter orders. Swapping the names should turn a sixty-five percent probability for one fighter into thirty-five percent for the other. The exported calculation enforces that complementary relationship.

Finally, a separate calibration period adjusts the confidence of the selected output. It can pull probabilities toward fifty percent or make them more decisive, based on the evidence in that period. The final evaluation then tests that frozen procedure on later fights.

**On screen**

Show the input-to-output calculation with **100% logistic regression** followed by calibration. The gradient-boosting comparator receives 0% of the selected mixture. Show A versus B and B versus A probabilities summing to 100%. The fitted calibration is `sigmoid(1.5884971002 × logit(p))`, with no intercept; it makes the selected probabilities more decisive while preserving complementary fighter-order outputs.

## 7. Test in the same order the fights happened

**Bullet prompts**

- Build pre-bout features before adding that event date's results.
- Train through 2023.
- Select in the first half of 2024.
- Calibrate in the second half of 2024.
- Evaluate later unique bouts from 2025 onward.
- Keep duplicated fighter perspectives inside the same training partition.

**Read aloud**

For every historical prediction, the profile is built before the result or statistics from that fight are added. All bouts on the same date are predicted before that date updates the fighter histories.

The timeline is split into four jobs. Fights through the end of twenty-twenty-three train the models. The first half of twenty-twenty-four selects the mixture. The second half of twenty-twenty-four fits the calibration adjustment. Fights from twenty-twenty-five onward form the later evaluation period.

Those jobs stay separate. I cannot look at the final evaluation, pick a better-performing mixture from it, and still describe that period as untouched by selection.

The original project also represented a fight from each fighter's perspective. That can be useful during training, but both perspectives belong to the same real event. If one goes into training and the other goes into testing, the test can accidentally contain a fight the model has already seen.

The rebuilt process keeps each bout inside one time partition and counts it once in the evaluation. Reversing the fighter order for training does not create a second independent test fight.

**On screen**

Display the four actual date blocks: training through Dec. 31, 2023; selection Jan. 1–June 30, 2024; calibration July 1–Dec. 31, 2024; evaluation from Jan. 1, 2025. The eligible detailed samples are 2,814 training bouts, 143 selection bouts, 143 calibration bouts, and 536 later evaluation bouts. The actual later sample runs Jan. 11, 2025 through Nov. 21, 2026. Show one bout's two orientations inside the training block, never straddling blocks.

## 8. Read the performance report correctly

**Bullet prompts**

- Accuracy, log loss, Brier score, and calibration.
- Compare detailed model and Elo on the same eligible fights.
- Report the share of all fights eligible for detailed analysis.
- Evaluate the actual routing policy, including fallback bouts.
- Avoid treating historical accuracy as betting profit.

**Read aloud**

The report shows accuracy, which measures how often the higher-probability fighter won. It also shows log loss and Brier score, which evaluate the probabilities themselves. Lower scores are better for those two measures.

A model that gives an eventual loser ninety-five percent confidence should receive a larger penalty than one that called the matchup close. That is why I need more than a correct-pick percentage.

The detailed model was eligible for five hundred and thirty-six of the one thousand and twelve decided bouts in the later evaluation period, about fifty-three percent. It picked about sixty-three-point-six percent correctly, compared with about fifty-four percent for Elo on those same fights. Its log loss was about point-six-five-one, compared with point-six-eight-six for Elo. Its Brier score was also lower.

The website uses that detailed prediction when the data qualifies and Elo for the other usable matchups. That includes four hundred and sixty-three fallback bouts. Thirteen additional bouts were withheld for identity uncertainty. Across the nine hundred and ninety-nine bouts the system actually scored, accuracy was about sixty percent, versus fifty-five percent for Elo on the same set. The combined system also had better probability scores on that historical comparison.

There is a limitation within the detailed result: calibration slightly worsened the later log loss and Brier score compared with the uncalibrated logistic output. I am reporting the procedure selected using the earlier periods, including that disappointing part of its result. The report shows both versions.

Performance also varies across time. Earlier annual walk-forward checks ranged from about fifty-four to sixty-three percent correct. One successful evaluation period does not establish a permanent accuracy level.

These are retrospective results from a documented procedure. They are not a guarantee for the next card. They also do not establish betting profit, because profitability requires the actual odds available when a prediction was made, including the price paid for favorites and the losses along the way.

**On screen**

Keep the January 11, 2025–November 21, 2026 date range visible and use separate panels for each matched comparison. All values below come from `data/ufc-evaluation.json`.

| Detailed eligible bouts | Bouts | Accuracy | Log loss | Brier |
| --- | ---: | ---: | ---: | ---: |
| Selected calibrated logistic model | 536 | 63.62% | 0.650531 | 0.229408 |
| Elo on those same bouts | 536 | 53.73% | 0.685718 | 0.246285 |
| Uncalibrated logistic comparator | 536 | 63.62% | 0.650412 | 0.229369 |

| Actual scored routing policy | Bouts | Accuracy | Log loss | Brier |
| --- | ---: | ---: | ---: | ---: |
| Detailed model when eligible, Elo otherwise | 999 | 60.16% | 0.667121 | 0.237362 |
| Elo on those same scored bouts | 999 | 54.85% | 0.686000 | 0.246418 |
| Elo fallback subgroup alone | 463 | 56.16% | 0.686326 | 0.246571 |

Show the denominator breakdown: **1,012 decided bouts = 536 detailed + 463 fallback + 13 withheld**. Detailed coverage is **52.96% of all decided bouts**, not 100%. Label the thirteen withheld rows as identity review in this snapshot. Lower is better for log loss and Brier score. The detailed model's AUC is 0.6659; its descriptive accuracy interval is 59.46%–67.58%, with bout dependence limiting a simple binomial interpretation.

The frozen calibration slope comes from 143 calibration-period bouts and slightly worsened the two later probability scores. Display this comparison without choosing a new winner from the final period. Earlier walk-forward accuracies for 2022, 2023, and 2024 are 54.18%, 56.52%, and 63.29%; their windows differ from the main later evaluation.

## 9. What the channel will do with these predictions

**Bullet prompts**

- Explain the strongest relevant statistical differences.
- Keep recorded tendencies separate from causal conclusions.
- Separate statistical output from film-study context.
- Publish predictions with data dates and model versions.
- Expand beyond UFC only after a separate audit.

**Read aloud**

For an upcoming UFC matchup, I want to show the few statistical differences that are most useful to understand, the probability the model produces, and the information it may be missing.

A high takedown rate does not prove that those takedowns will work against this opponent. A low absorbed-strike rate could reflect excellent defense, a grappling-heavy style, or the opponents in the available sample. The model organizes those observations, while watching the fights can help explain their context.

If my film-study opinion differs from the statistical output, I will identify both. That preserves the model's record and lets you judge the additional analysis separately.

The active system covers UFC. Wider MMA coverage remains a future research direction that needs its own consistent data and evaluation.

Every published forecast should tell you when its inputs were current and which model made it. As results accumulate, we can check whether its probabilities deserve the confidence they express. The next fight is one new observation in that process, and the full record stays visible.

**On screen**

Show a real upcoming matchup only after its data and card status have been verified for recording. Use separate labels for “model probability,” “additional fight context,” “data cutoff,” and “model version.” Do not display a stale card as upcoming.

## Sources and recording checks

These notes are not spoken.

- Dated development evidence: [development-timeline.md](development-timeline.md).
- Raw historical source: `rclavey/ufc`, commit `c824262`, `ufc_data.csv` and `advanced_stats_scraper.py`.
- Archived 2024 Elo work: `rclavey/elo_project`, commit `b893d98`.
- Corrected feature, training, calibration, and export logic: `scripts/build_ufc_model_bundle.py`.
- Current inference, selected model weights, and fighter profiles: `data/ufc-model.json`.
- Frozen evaluation, sample sizes, calibration, routing coverage, source hashes, and limitations: `data/ufc-evaluation.json`.
- Provider IDs and the independently checked recent-bout supplement must remain attached to the source snapshot used for the build.
- The Bruno Silva collision has independent ESPN profile evidence: athlete `3895544`, “Bulldog,” DOB 1990-03-16, and athlete `4333158`, “Blindado,” DOB 1989-07-13. The archive has twelve flyweight/bantamweight rows with derived DOB 1990-01-16 and eleven middleweight rows with derived DOB 1989-01-13. The birth year/day, known month-parser defect, division histories, and separate provider IDs support separating those records. Do not combine their ratings or statistics under an unqualified name lookup.
- The source-level ESPN `submissions` field was checked against the overlapping June 20, 2026 Shane Collins versus Otari Tanzilovi bout. Both sources record three attempts in a decision-length bout, and all seven raw count fields agree. Keep that mapping check in the source manifest.
- The old DOB parser's full-month mapping and silent January default are visible in `advanced_stats_scraper.py::convert_date_to_yyyy_mm_dd`. The [November 30 parser correction](https://github.com/rclavey/ufc/commit/8a39d6370fca866a0b6b24147fc745c114103a21) does not retroactively regenerate the archive. Age, stance, height, and reach are excluded from fitted predictors because reliable historical availability was not established.
- Do not claim the retired neural/style components are part of the active predictor, claim that all MMA promotions share this evaluation, or headline the former random-split accuracy.
- Calibrated probabilities can remain imperfect. A historical calibration-bin interval concerns the observed rate within that bin, not an exact confidence interval for the next fighter's true chance.
- The November 30 source contains 8,300 completed historical bouts, of which 8,156 have decided win/loss outcomes. The latest event date is November 21. Keep this total history separate from the 536-bout eligible evaluation and the 999 scored routing sample.
- The frozen model SHA-256 is `ea2f9978a43324759a54edaf1a0d72cc8de9ac5b1fc8a6661c28b159a3edcbb3`.
- The source supplement SHA-256 is `16d25995d32634e345bfc577422359ffdf7039a601ab44863e30665303dad859`. Source corrections or future rebuilds can change metrics; synchronize the spoken figures and graphics if recording from another frozen report.
- No verified timestamped market-odds comparison or betting-profit result is established. A better historical comparison with Elo is evidence about that benchmark and sample, not a claim about beating market prices.
