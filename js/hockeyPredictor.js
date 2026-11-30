const hpState = {
    data: null,
    league: 'NHL',
    model: 'combined',
    view: 'dashboard',
    customSimulation: null,
};

const hp = (id) => document.getElementById(id);
const hpFormat = (value, digits = 0) => Number(value).toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
});
const hpPercent = (value, digits = 1) => `${hpFormat(Number(value) * 100, digits)}%`;
const hpDate = (value) => value ? new Intl.DateTimeFormat('en-US', {
    month: 'short', day: 'numeric', year: 'numeric',
}).format(new Date(`${value}T12:00:00`)) : 'Not yet rated';
const hpEscape = (value) => String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
const hpModelName = (value, league = hpLeague()) => league.activeModel ? league.modelName : value === 'combined' ? 'Archived combined Elo' : 'Archived league-only Elo';

function hpLeague() {
    return hpState.data.leagues[hpState.league];
}

function hpMetric(league = hpLeague(), model = hpState.model) {
    return league.metrics[model];
}

function hpPublishedSimulation(league = hpLeague(), model = hpState.model) {
    return league.simulations[model];
}

function hpSimulation() {
    const custom = hpState.customSimulation;
    return custom && custom.league === hpState.league && custom.model === hpState.model
        ? custom.result
        : hpPublishedSimulation();
}

function hpLeagueOptions(selected) {
    return hpState.data.leagueOrder.map((key) => {
        const league = hpState.data.leagues[key];
        return `<option value="${hpEscape(key)}"${key === selected ? ' selected' : ''}>${hpEscape(league.name)}${league.status === 'archived-research' ? ' · archive' : ''}</option>`;
    }).join('');
}

function hpSetLeague(key, view = hpState.view) {
    if (!hpState.data.leagues[key]) return;
    hpState.league = key;
    hpState.customSimulation = null;
    hp('hp-league').value = key;
    hpShowView(view);
    hpRenderLeague();
}

function hpShowView(view) {
    hpState.view = view;
    document.querySelectorAll('[data-hp-view]').forEach((button) => {
        if (button.getAttribute('role') === 'tab') {
            button.setAttribute('aria-selected', String(button.dataset.hpView === view));
        }
    });
    document.querySelectorAll('[data-hp-panel]').forEach((panel) => {
        panel.hidden = panel.dataset.hpPanel !== view;
    });
}

function hpBarRows(items, value, label, { percentage = false, baseline = null, limit = 12 } = {}) {
    const rows = items.slice(0, limit);
    if (!rows.length) return '<p class="hp-empty">No values are available.</p>';
    const values = rows.map(value);
    const minimum = baseline === null ? Math.min(...values) : baseline;
    const maximum = Math.max(...values);
    const span = Math.max(1e-9, maximum - minimum);
    return rows.map((item) => {
        const raw = value(item);
        const width = percentage ? Math.max(1.5, raw * 100) : Math.max(2, ((raw - minimum) / span) * 100);
        const formatted = percentage ? hpPercent(raw) : hpFormat(raw, raw < 100 ? 1 : 0);
        return `<div class="hp-bar" title="${hpEscape(label(item))}: ${formatted}">
            <span class="hp-bar-label">${hpEscape(label(item))}</span>
            <div class="hp-bar-track"><div class="hp-bar-fill" style="width:${Math.min(100, width)}%"></div></div>
            <span class="hp-bar-value">${formatted}</span>
        </div>`;
    }).join('');
}

function hpRenderDashboard() {
    const league = hpLeague();
    const metric = hpMetric();
    const simulation = hpSimulation();
    const coverage = league.coverage;
    const current = Boolean(league.activeModel);
    hp('hp-overview-heading').textContent = `${league.name} ${current ? 'forecast' : 'research archive'}`;
    hp('hp-team-count').textContent = hpFormat(league.teams.length);
    hp('hp-team-count-note').textContent = `${league.season} projected field`;
    hp('hp-backtest-games').textContent = hpFormat(metric.games);
    hp('hp-accuracy').textContent = hpPercent(metric.accuracy);
    hp('hp-accuracy-ci').textContent = metric.accuracy_ci_low === undefined
        ? 'Interval unavailable for this sample'
        : `95% interval ${hpPercent(metric.accuracy_ci_low)}–${hpPercent(metric.accuracy_ci_high)}`;
    hp('hp-eval-period').textContent = league.evaluation?.primaryLabel || `Historical aggregate through ${hpDate(league.sourceLastGame)}`;
    hp('hp-roster-coverage').textContent = current ? 'Team results' : hpPercent(coverage.player_boxscore_share);
    hp('hp-coverage-label').textContent = current ? 'Current model inputs' : 'Archived roster coverage';
    hp('hp-coverage-note').textContent = current ? 'Player and goalie quality not estimated' : 'Historical games with player box scores';
    hp('hp-regular-winner').textContent = simulation.regularSeasonWinner;
    hp('hp-regular-winner-odds').textContent = `${hpPercent(simulation.regularSeasonWinnerProbability)} chance to finish first`;
    hp('hp-playoff-winner').textContent = simulation.playoffWinner;
    hp('hp-playoff-winner-odds').textContent = `${hpPercent(simulation.playoffWinnerProbability)} championship probability`;
    hp('hp-schedule-basis').textContent = league.scheduleBasis;
    hp('hp-simulation-basis').textContent = `${hpFormat(simulation.runs)} runs · ${simulation.playoffTeams}-team playoff · best of ${simulation.bestOf}`;

    hp('hp-data-tier').innerHTML = `
        <span class="${current ? 'is-current' : 'is-limited'}">${current ? 'Official results benchmark' : 'Archived research'}</span>
        <span class="is-limited">Games through ${hpEscape(league.sourceLastGame)}</span>`;

    const teamRatings = [...league.teams].sort((a, b) => b[`${hpState.model}_elo`] - a[`${hpState.model}_elo`]);
    const ratingValues = teamRatings.map((team) => team[`${hpState.model}_elo`]);
    hp('hp-rating-range').textContent = `${hpFormat(Math.min(...ratingValues))}–${hpFormat(Math.max(...ratingValues))}`;
    hp('hp-rating-bars').innerHTML = hpBarRows(teamRatings, (team) => team[`${hpState.model}_elo`], (team) => team.name, { baseline: Math.min(...ratingValues) - 10, limit: 10 });
    const playoffTeams = [...simulation.teams].sort((a, b) => b.playoffWinProbability - a.playoffWinProbability);
    hp('hp-title-bars').innerHTML = hpBarRows(playoffTeams, (team) => team.playoffWinProbability, (team) => team.name, { percentage: true, limit: 6 });

    const simulationByName = Object.fromEntries(simulation.teams.map((team) => [team.name, team]));
    hp('hp-overview-table').innerHTML = teamRatings.slice(0, 12).map((team, index) => {
        const forecast = simulationByName[team.name];
        return `<tr><td class="hp-rank">${index + 1}</td><td class="hp-team-cell">${hpEscape(team.name)}</td><td>${hpFormat(team[`${hpState.model}_elo`], 1)}</td><td>${hpFormat(forecast.averagePoints, 1)}</td><td>${hpPercent(forecast.regularSeasonWinProbability)}</td><td class="${forecast.playoffWinProbability >= .1 ? 'hp-prob-high' : ''}">${hpPercent(forecast.playoffWinProbability)}</td></tr>`;
    }).join('');
    hp('hp-upcoming-card').hidden = !current;
    if (current) {
        const upcoming = (league.upcoming || []).filter((game) => new Date(game.startTimeUTC) > new Date()).slice(0, 40);
        hp('hp-upcoming-period').textContent = `${upcoming.length} next games · snapshot ${hpDate(league.sourceLastGame)}`;
        hp('hp-upcoming-table').innerHTML = upcoming.map((g) => {
            const start = new Intl.DateTimeFormat('en-US', {timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit'}).format(new Date(g.startTimeUTC));
            const home = g.homeProbability >= .5;
            return `<tr><td>${hpEscape(start)} ET</td><td class="hp-team-cell">${hpEscape(g.awayName)} at ${hpEscape(g.homeName)}</td><td>${hpPercent(g.homeProbability)}</td><td>${hpEscape(home ? g.homeName : g.awayName)}</td><td>${hpPercent(Math.max(g.homeProbability, 1 - g.homeProbability))}</td></tr>`;
        }).join('') || '<tr><td colspan="5">No future games remain in this snapshot. Refresh the source before publishing new predictions.</td></tr>';
    }
}

function hpFillTeamSelect(leagueKey, select, preferred, fallbackIndex = 0) {
    const teams = [...hpState.data.leagues[leagueKey].teams].sort((a, b) => a.name.localeCompare(b.name));
    select.innerHTML = teams.map((team) => `<option value="${hpEscape(team.name)}">${hpEscape(team.name)}</option>`).join('');
    select.value = teams.some((team) => team.name === preferred) ? preferred : (teams[fallbackIndex]?.name || teams[0]?.name || '');
}

function hpFindTeam(leagueKey, name) {
    return hpState.data.leagues[leagueKey].teams.find((team) => team.name === name);
}

function hpExpected(ratingA, ratingB, adjustment = 0) {
    return 1 / (1 + 10 ** ((ratingB - ratingA - adjustment) / 400));
}

function hpTeamCard(team, leagueKey, probability) {
    const league = hpState.data.leagues[leagueKey];
    const rosterLabel = team.roster_source || (league.coverage.player_boxscore_share ? 'Latest game roster' : 'Team fallback rating');
    return `<article class="hp-team-profile">
        <header><div><p class="hp-kicker">${hpEscape(league.name)}</p><h3>${hpEscape(team.name)}</h3></div><span>${hpEscape(rosterLabel)}</span></header>
        <dl><div><dt>${hpEscape(hpModelName(hpState.model))}</dt><dd>${hpFormat(team[`${hpState.model}_elo`], 1)}</dd></div><div><dt>Win probability</dt><dd>${hpPercent(probability)}</dd></div><div><dt>Roster players</dt><dd>${hpFormat(team.roster_players || 0)}</dd></div></dl>
    </article>`;
}

function hpRenderMatchup() {
    const leagueA = hp('hp-league-a').value;
    const leagueB = hp('hp-league-b').value;
    const teamA = hpFindTeam(leagueA, hp('hp-team-a').value);
    const teamB = hpFindTeam(leagueB, hp('hp-team-b').value);
    if (!teamA || !teamB) return;
    if (leagueA !== leagueB || (leagueA === leagueB && teamA.name === teamB.name)) {
        hp('hp-name-a').textContent = teamA.name;
        hp('hp-name-b').textContent = teamB.name;
        ['a', 'b'].forEach((side) => {
            hp(`hp-prob-${side}`).style.width = '50%';
            hp(`hp-prob-${side}`).querySelector('span').textContent = 'Unavailable';
        });
        hp('hp-matchup-pick').textContent = leagueA !== leagueB ? 'Cross-league comparison unavailable' : 'Choose two different clubs';
        hp('hp-matchup-probability').textContent = '';
        hp('hp-matchup-detail').textContent = 'A shared numeric Elo scale does not establish a validated probability between competitions. The current NHL benchmark is also separate from archived player Elo.';
        hp('hp-cross-league-note').textContent = 'Use two different clubs from the same competition.';
        hp('hp-matchup-cards').innerHTML = '';
        return;
    }
    const ratingA = Number(teamA[`${hpState.model}_elo`]);
    const ratingB = Number(teamB[`${hpState.model}_elo`]);
    const venue = hp('hp-venue').value;
    const adjustment = venue === 'a' ? hpState.data.model.home_advantage : venue === 'b' ? -hpState.data.model.home_advantage : 0;
    const probabilityA = hpExpected(ratingA, ratingB, adjustment);
    const probabilityB = 1 - probabilityA;
    const winnerA = probabilityA >= .5;
    hp('hp-name-a').textContent = teamA.name;
    hp('hp-name-b').textContent = teamB.name;
    hp('hp-prob-a').style.width = `${probabilityA * 100}%`;
    hp('hp-prob-b').style.width = `${probabilityB * 100}%`;
    hp('hp-prob-a').querySelector('span').textContent = hpPercent(probabilityA);
    hp('hp-prob-b').querySelector('span').textContent = hpPercent(probabilityB);
    hp('hp-matchup-pick').textContent = winnerA ? teamA.name : teamB.name;
    hp('hp-matchup-probability').textContent = `${hpPercent(Math.max(probabilityA, probabilityB))} projected winner`;
    const venueText = venue === 'neutral' ? 'neutral ice' : `${venue === 'a' ? teamA.name : teamB.name} home ice (+${hpFormat(hpState.data.model.home_advantage)} Elo)`;
    hp('hp-matchup-detail').textContent = `${hpModelName(hpState.model, hpState.data.leagues[leagueA])} · ${teamA.name} ${hpFormat(ratingA, 1)} vs. ${teamB.name} ${hpFormat(ratingB, 1)} · ${venueText}`;
    const crossLeague = leagueA !== leagueB;
    hp('hp-cross-league-note').textContent = crossLeague
        ? `${hpState.model === 'combined' ? 'Combined Elo uses the shared cross-league scale.' : 'League-only ratings are isolated; use this cross-league result cautiously or switch to Combined Elo.'}`
        : `Both clubs are rated inside ${hpState.data.leagues[leagueA].name}. Inputs through ${hpDate(hpState.data.leagues[leagueA].sourceLastGame)}. ${hpState.data.leagues[leagueA].activeModel ? 'Player/goalie news is not included.' : 'Archived exploratory estimate; not a current forecast.'}`;
    hp('hp-matchup-cards').innerHTML = hpTeamCard(teamA, leagueA, probabilityA) + hpTeamCard(teamB, leagueB, probabilityB);
}

function hpRenderSimulation() {
    const league = hpLeague();
    const simulation = hpSimulation();
    const custom = hpState.customSimulation && hpState.customSimulation.league === hpState.league && hpState.customSimulation.model === hpState.model;
    hp('hp-simulation-heading').textContent = `${league.season} ${league.name} ${league.activeModel ? 'Monte Carlo Forecast' : 'Archived Scenario'}`;
    hp('hp-simulation-status').textContent = custom
        ? `Showing your ${hpFormat(simulation.runs)}-run browser simulation.`
        : `Published ${hpFormat(simulation.runs)}-run ${hpModelName(hpState.model)}. ${simulation.seed ? `Fixed seed ${simulation.seed}.` : 'Historical simplified scenario.'} No approximate browser rerun is substituted.`;
    hp('hp-runs').innerHTML = `<option>${hpFormat(simulation.runs)}</option>`;
    hp('hp-sim-regular').textContent = simulation.regularSeasonWinner;
    hp('hp-sim-regular-prob').textContent = `${hpPercent(simulation.regularSeasonWinnerProbability)} first-place probability`;
    hp('hp-sim-playoff').textContent = simulation.playoffWinner;
    hp('hp-sim-playoff-prob').textContent = `${hpPercent(simulation.playoffWinnerProbability)} championship probability`;
    hp('hp-sim-format').textContent = `${hpFormat(simulation.gamesPerTeam, simulation.gamesPerTeam % 1 ? 1 : 0)} games / team`;
    hp('hp-sim-schedule').textContent = `${simulation.playoffTeams} playoff teams · best of ${simulation.bestOf}`;
    hp('hp-sim-table-label').textContent = `${hpFormat(simulation.runs)} runs`;
    const byPoints = [...simulation.teams].sort((a, b) => b.averagePoints - a.averagePoints);
    const byPlayoffs = [...simulation.teams].sort((a, b) => b.playoffWinProbability - a.playoffWinProbability);
    hp('hp-points-bars').innerHTML = hpBarRows(byPoints, (team) => team.averagePoints, (team) => team.name, { baseline: Math.min(...byPoints.map((team) => team.averagePoints)) - 2, limit: Math.min(16, byPoints.length) });
    hp('hp-playoff-bars').innerHTML = hpBarRows(byPlayoffs, (team) => team.playoffWinProbability, (team) => team.name, { percentage: true, limit: Math.min(16, byPlayoffs.length) });
    hp('hp-simulation-table').innerHTML = byPoints.map((team, index) => `<tr><td class="hp-rank">${index + 1}</td><td class="hp-team-cell">${hpEscape(team.name)}</td><td>${hpFormat(team.elo, 1)}</td><td>${hpFormat(team.averageWins, 1)}</td><td>${hpFormat(team.averagePoints, 1)}</td><td>${hpPercent(team.playoffProbability)}</td><td>${hpPercent(team.regularSeasonWinProbability)}</td><td class="${team.playoffWinProbability >= .1 ? 'hp-prob-high' : ''}">${hpPercent(team.playoffWinProbability)}</td></tr>`).join('');
    hp('hp-simulation-method').innerHTML = simulation.assumptions
        ? `<strong>Forecast assumptions:</strong><ul>${simulation.assumptions.map((note) => `<li>${hpEscape(note)}</li>`).join('')}</ul><p>${hpFormat(simulation.completedGames)} completed games are fixed; only ${hpFormat(simulation.games)} remaining games are simulated. Prior-season extra-time frequency: ${hpPercent(simulation.overtimeRate)}. A 50% estimate has about ±${hpFormat(100 * 1.96 * Math.sqrt(.25 / simulation.runs), 1)} percentage points of Monte Carlo sampling error; model uncertainty is additional.</p>`
        : `<strong>Archived simplified scenario:</strong> ${hpEscape(league.archiveNote || '')} The original generator used a balanced full-season schedule, generic qualification and neutral playoff series. These results are retained for research provenance and must not be presented as current league title odds.`;
}

function hpRenderRosters() {
    const league = hpLeague();
    const teamSelect = hp('hp-roster-team');
    const previous = teamSelect.value;
    const rosterTeamNames = league.activeModel
        ? [...new Set((league.archivedPlayerModel?.players || []).map((player) => player.team))]
        : league.teams.map((team) => team.name);
    teamSelect.innerHTML = '<option value="all">All teams</option>' + rosterTeamNames.sort((a, b) => a.localeCompare(b))
        .map((name) => `<option value="${hpEscape(name)}">${hpEscape(name)}</option>`).join('');
    teamSelect.value = [...teamSelect.options].some((option) => option.value === previous) ? previous : 'all';
    hp('hp-roster-source').textContent = league.activeModel
        ? `Archived player Elo through ${hpDate(league.archivedPlayerModel?.sourceLastGame)}. Not used by the current team benchmark.`
        : `Latest model rosters · games through ${hpDate(league.sourceLastGame)}`;
    const ratingKey = `${hpState.model}_elo`;
    const teams = [...league.teams].sort((a, b) => b[ratingKey] - a[ratingKey]);
    hp('hp-roster-team-bars').innerHTML = hpBarRows(teams, (team) => team[ratingKey], (team) => team.name, { baseline: Math.min(...teams.map((team) => team[ratingKey])) - 5, limit: teams.length });
    hpFilterPlayers();
}

function hpFilterPlayers() {
    const league = hpLeague();
    const selectedTeam = hp('hp-roster-team').value;
    const search = hp('hp-player-search').value.trim().toLocaleLowerCase();
    const position = hp('hp-position').value;
    const ratingKey = `${hpState.model}_elo`;
    const playerSource = league.activeModel ? (league.archivedPlayerModel?.players || []) : league.players;
    const players = playerSource.filter((player) => (
        (selectedTeam === 'all' || player.team === selectedTeam)
        && (position === 'all' || player.position === position)
        && (!search || `${player.name} ${player.team}`.toLocaleLowerCase().includes(search))
    )).sort((a, b) => Number(b[ratingKey]) - Number(a[ratingKey]) || a.name.localeCompare(b.name));
    hp('hp-player-count').textContent = `${hpFormat(players.length)} players`;
    hp('hp-player-table-title').textContent = league.activeModel ? 'Archived Player Ratings' : selectedTeam === 'all' ? 'Archived Rated Players' : `${selectedTeam} Archived Roster`;
    hp('hp-player-table').innerHTML = players.length ? players.slice(0, 300).map((player) => `<tr><td class="hp-team-cell">${hpEscape(player.name)}</td><td>${hpEscape(player.team)}</td><td><span class="hp-position">${hpEscape(player.position)}</span></td><td>${player.last_game ? hpFormat(player[ratingKey], 1) : 'Unrated'}</td><td>${hpDate(player.last_game)}</td></tr>`).join('') : `<tr><td colspan="5" class="hp-empty">${league.coverage.player_boxscore_share ? 'No players match these filters.' : 'No player estimates are available for this selection.'}</td></tr>`;
}

function hpRecommendationName(value) {
    return value === 'combined' ? 'Combined Elo' : value === 'league' ? 'League-only Elo' : 'No meaningful edge';
}

function hpRenderModel() {
    const league = hpLeague();
    const current = Boolean(league.activeModel);
    const primary = current ? league.evaluation.holdout : league.metrics.combined;
    const comparison = current ? league.evaluation.homeBaseline : league.metrics.league;
    hp('hp-combined-label').textContent = current ? league.evaluation.primaryLabel : 'Archived combined accuracy';
    hp('hp-league-label').textContent = current ? 'Prior-games home baseline, same season' : 'Archived league-only accuracy';
    hp('hp-recommendation-label').textContent = current ? 'Current-season chronological check' : 'Archived model comparison';
    hp('hp-combined-accuracy').textContent = hpPercent(primary.accuracy);
    hp('hp-combined-loss').textContent = `${hpFormat(primary.games)} games · ${primary.log_loss.toFixed(4)} log loss · ${primary.brier.toFixed(4)} Brier`;
    hp('hp-league-accuracy').textContent = hpPercent(comparison.accuracy);
    hp('hp-league-loss').textContent = `${hpFormat(comparison.games)} games · ${comparison.log_loss.toFixed(4)} log loss · ${comparison.brier.toFixed(4)} Brier`;
    hp('hp-recommended-model').textContent = current ? hpPercent(league.evaluation.currentSeason.accuracy) : hpRecommendationName(league.metrics.recommended);
    hp('hp-recommendation-detail').textContent = current
        ? `${hpFormat(league.evaluation.currentSeason.games)} games · ${league.evaluation.currentSeason.log_loss.toFixed(4)} log loss`
        : `${Math.abs(league.metrics.accuracy_delta_combined * 100).toFixed(2)} percentage-point historical accuracy gap`;
    hp('hp-method-explainer').innerHTML = current
        ? `<article><span>Current NHL model</span><strong>Team-results benchmark</strong><p>Fixed K=${league.parameters.k}, home adjustment=${league.parameters.home_advantage}, seasonal regression=${hpPercent(league.parameters.season_regression)}. Player Elo and bookmaker odds are not inputs.</p></article><article><span>Evaluation</span><strong>Chronological probabilities</strong><p>Every game is predicted before updating that date's ratings. Parameters are fixed. The complete-season and current-season results are shown separately.</p></article><article><span>Prediction record</span><strong>Timestamped publication</strong><p>Future predictions are saved with source time, model version and game ID. The retrospective backtest is separate from this prospective record.</p></article>`
        : '<article><span>Combined Elo</span><strong>Archived transfer experiment</strong><p>Historical shared ratings. Cross-league prediction quality has not been validated.</p></article><article><span>League-only Elo</span><strong>Archived baseline</strong><p>Ratings remain isolated by competition. The displayed aggregate is not an untouched future test.</p></article><article><span>Status</span><strong>Research archive</strong><p>Source dates are preserved. These results are not current season forecasts.</p></article>';
    hp('hp-evaluation-details').hidden = !current;
    if (current) {
        const e = league.evaluation;
        const study = league.archivedPlayerModel?.separatePlayerStudy;
        const archive = study ? `<h3>Earlier player-model experiment</h3><p>The separate ${hpEscape(study.dataEnd)} player study reported ${hpPercent(study.reportedHoldout.accuracy)} accuracy, ${study.reportedHoldout.log_loss.toFixed(4)} log loss and ${study.reportedHoldout.brier.toFixed(4)} Brier on ${hpFormat(study.reportedHoldout.games)} games. Its validation log loss was ${study.validation.average_log_loss.toFixed(4)}. ${hpFormat(study.holdoutCandidateCount)} finalists were evaluated on the stated holdout. It should not be described as an untouched final test; the original selection code is unavailable, so its exact role in choosing the final model cannot be verified. The ${study.completedTrials}-trial search and its player ratings remain historical; the current benchmark does not claim to refresh them.</p>` : '';
        hp('hp-evaluation-details').innerHTML = `<header><div><p class="hp-kicker">Evaluation scope</p><h3>Probability Quality and Season Checks</h3></div></header><p><strong>${hpEscape(e.performanceNote)}</strong></p><p>${hpEscape(e.protocol)} These are retrospective checks, not a pristine blind test or a prospectively measured record.</p><p>Log loss and Brier are better when lower. A constant 50% probability scores ${e.coinFlip.log_loss.toFixed(4)} log loss and 0.2500 Brier. The home baseline estimates home-win frequency using only games from earlier dates.</p><div class="hp-table-wrap"><table><thead><tr><th>Season</th><th>Games</th><th>Accuracy</th><th>95% interval</th><th>Log loss</th><th>Brier</th></tr></thead><tbody>${e.seasonMetrics.map((m) => `<tr><td>${Math.floor(m.season / 10000)}–${String(m.season % 100).padStart(2, '0')}</td><td>${hpFormat(m.games)}</td><td>${hpPercent(m.accuracy)}</td><td>${hpPercent(m.accuracy_ci_low)} to ${hpPercent(m.accuracy_ci_high)}</td><td>${m.log_loss.toFixed(4)}</td><td>${m.brier.toFixed(4)}</td></tr>`).join('')}</tbody></table></div><h3>Complete-season calibration</h3><p>Predicted home-win probability versus observed home wins. Sparse bins are uncertain; these are bin-level Wilson intervals, not confidence intervals for an individual game.</p><div class="hp-table-wrap"><table><thead><tr><th>Home-probability bin</th><th>Games</th><th>Mean forecast</th><th>Observed home wins</th><th>95% interval</th></tr></thead><tbody>${e.calibration.map((b) => `<tr><td>${hpEscape(b.bucket)}</td><td>${hpFormat(b.games)}</td><td>${hpPercent(b.averageProbability)}</td><td>${hpPercent(b.hitRate)}</td><td>${hpPercent(b.ciLow)} to ${hpPercent(b.ciHigh)}</td></tr>`).join('')}</tbody></table></div>${archive}<h3>Known limits</h3><ul>${league.limitations.map((note) => `<li>${hpEscape(note)}</li>`).join('')}</ul>`;
    }
    hp('hp-model-table').innerHTML = hpState.data.leagueOrder.map((key) => {
        const item = hpState.data.leagues[key];
        const active = Boolean(item.activeModel);
        return `<tr class="hp-model-row ${key === hpState.league ? 'is-active' : ''}" data-league-key="${hpEscape(key)}"><td class="hp-team-cell">${hpEscape(item.name)}</td><td>${hpFormat(item.metrics.combined.games)}</td><td>${hpPercent(item.metrics.combined.accuracy)}</td><td>${hpPercent(active ? item.evaluation.homeBaseline.accuracy : item.metrics.league.accuracy)}</td><td>${active ? 'Current team benchmark' : 'Research archive'}</td><td>${active ? 'Team results only' : hpPercent(item.coverage.player_boxscore_share)}</td><td>${hpDate(item.sourceLastGame)}</td></tr>`;
    }).join('');
}

function hpRenderLeague() {
    const league = hpLeague();
    const current = Boolean(league.activeModel);
    hp('hp-model-controls').hidden = current;
    hp('hp-generated').textContent = hpDate(league.sourceLastGame);
    hp('hp-history-games').textContent = hpFormat(league.coverage.games);
    hp('hp-season').textContent = league.season;
    const daysOld = Math.floor((Date.now() - new Date(`${league.sourceLastGame}T12:00:00Z`).getTime()) / 86400000);
    hp('hp-status-title').textContent = !current ? 'Archived research.' : daysOld > 2 ? 'Data refresh needed.' : 'Experimental team-results benchmark.';
    hp('hp-freshness-note').textContent = !current
        ? `Source games end ${hpDate(league.sourceLastGame)}. Ratings and simplified scenarios remain historical. Select NHL for the separately evaluated current benchmark.`
        : `Results through ${hpDate(league.sourceLastGame)}; source captured ${new Date(league.sourceFetchedAt).toLocaleString('en-US', {timeZone: 'America/New_York'})} ET. ${daysOld > 2 ? 'This snapshot is stale for new game coverage. ' : ''}${league.evaluation.performanceNote} Player quality, injuries and confirmed starting goalies are not inputs.`;
    hp('hp-model-badge').textContent = hpModelName(hpState.model);
    hp('hp-model-help').textContent = current ? 'Fixed team Elo; archived player model remains separate.' : 'Historical research. Cross-league probabilities are disabled.';
    hpRenderDashboard();
    hpRenderMatchup();
    hpRenderSimulation();
    hpRenderRosters();
    hpRenderModel();
    document.title = `${league.name} Hockey Predictor | Richard Lavey`;
}

function hpBindEvents() {
    document.querySelectorAll('[data-hp-view]').forEach((button) => button.addEventListener('click', () => hpShowView(button.dataset.hpView)));
    hp('hp-league').addEventListener('change', (event) => hpSetLeague(event.target.value));
    document.querySelectorAll('input[name="hp-model"]').forEach((input) => input.addEventListener('change', (event) => {
        hpState.model = event.target.value;
        hpState.customSimulation = null;
        hpRenderLeague();
    }));
    hp('hp-league-a').addEventListener('change', () => {
        hpFillTeamSelect(hp('hp-league-a').value, hp('hp-team-a'), '');
        hpRenderMatchup();
    });
    hp('hp-league-b').addEventListener('change', () => {
        hpFillTeamSelect(hp('hp-league-b').value, hp('hp-team-b'), '', 1);
        hpRenderMatchup();
    });
    ['hp-team-a', 'hp-team-b', 'hp-venue'].forEach((id) => hp(id).addEventListener('change', hpRenderMatchup));
    hp('hp-swap').addEventListener('click', () => {
        const leagueA = hp('hp-league-a').value;
        const teamA = hp('hp-team-a').value;
        hp('hp-league-a').value = hp('hp-league-b').value;
        hpFillTeamSelect(hp('hp-league-a').value, hp('hp-team-a'), hp('hp-team-b').value);
        hp('hp-league-b').value = leagueA;
        hpFillTeamSelect(hp('hp-league-b').value, hp('hp-team-b'), teamA);
        hpRenderMatchup();
    });
    ['hp-roster-team', 'hp-position'].forEach((id) => hp(id).addEventListener('change', hpFilterPlayers));
    hp('hp-player-search').addEventListener('input', hpFilterPlayers);
    hp('hp-model-table').addEventListener('click', (event) => {
        const row = event.target.closest('[data-league-key]');
        if (row) hpSetLeague(row.dataset.leagueKey, 'model');
    });
}

async function hpInitialize() {
    try {
        const response = await fetch('data/hockey-predictor.json', { cache: 'no-cache' });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        hpState.data = await response.json();
        hp('hp-generated').textContent = hpDate(hpState.data.meta.asOf);
        hp('hp-season').textContent = hpState.data.meta.season;
        hp('hp-history-games').textContent = hpFormat(hpState.data.meta.historicalGames);
        hp('hp-league').innerHTML = hpLeagueOptions('NHL');
        hp('hp-league-a').innerHTML = hpLeagueOptions('NHL');
        hp('hp-league-b').innerHTML = hpLeagueOptions('NHL');
        hpFillTeamSelect('NHL', hp('hp-team-a'), 'Carolina Hurricanes');
        hpFillTeamSelect('NHL', hp('hp-team-b'), 'Florida Panthers', 1);
        hp('hp-source-links').innerHTML = hpState.data.sources.map((source) => `<a href="${hpEscape(source.url)}" target="_blank" rel="noopener noreferrer">${hpEscape(source.label)} <span class="sr-only">(opens in a new tab)</span><span aria-hidden="true">↗</span></a>`).join('');
        hpBindEvents();
        hpRenderLeague();
        hp('hp-loading').hidden = true;
        hpShowView('dashboard');
    } catch (error) {
        console.error(error);
        hp('hp-loading').textContent = 'The Hockey Predictor data could not be loaded. Try refreshing the page.';
    }
}

document.addEventListener('DOMContentLoaded', hpInitialize);
