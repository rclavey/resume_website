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
    return league.activeModel ? league.evaluation.holdout : league.metrics[model];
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
    hpStopRun();
    hpLeaveFixture();
    if (view === 'upcoming' && key !== 'NHL') {
        view = 'dashboard';
        history.replaceState(null, '', '#dashboard');
    }
    hpState.league = key;
    hpState.customSimulation = null;
    hp('hp-league').value = key;
    hpRenderLeague();
    hpShowView(view);
}

function hpShowView(view) {
    hpState.view = view;
    if (view === 'upcoming' || view === 'dashboard') hpState.picks.refresh();
    document.querySelectorAll('[data-hp-view]').forEach((button) => {
        if (button.getAttribute('role') === 'tab') {
            button.setAttribute('aria-selected', String(button.dataset.hpView === view));
            if (button.dataset.hpView === view && button.parentElement?.scrollWidth > button.parentElement?.clientWidth) {
                const strip = button.parentElement;
                const relative = button.getBoundingClientRect().left - strip.getBoundingClientRect().left;
                strip.scrollLeft += relative + (button.offsetWidth - strip.clientWidth) / 2;
            }
        }
    });
    document.querySelectorAll('[data-hp-panel]').forEach((panel) => {
        panel.hidden = panel.dataset.hpPanel !== view;
    });
    hpArrangeLab();
    if (view === 'matchup') hpHistory();
    if (view === 'model') hpCupCheck();
    if ((view === 'matchup' || view === 'simulation') && hpState.board && hpLeague().activeModel) hpDrawBoards();
    if (view === 'matchup' || view === 'simulation' || view === 'rosters') hpLoadRosters();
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
        const width = percentage ? raw * 100 : Math.max(2, ((raw - minimum) / span) * 100);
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
    const simulation = hpPublishedSimulation();
    const coverage = league.coverage;
    const current = Boolean(league.activeModel);
    hp('hp-overview-heading').textContent = `${league.name} ${current ? 'forecast' : 'research archive'}`;
    hp('hp-team-count').textContent = hpFormat(league.teams.length);
    hp('hp-team-count-note').textContent = `${league.season} projected field`;
    hp('hp-backtest-games').textContent = hpFormat(metric.games);
    hp('hp-accuracy').textContent = hpPercent(metric.accuracy, 2);
    hp('hp-accuracy-ci').textContent = metric.accuracy_ci_low === undefined
        ? 'Interval unavailable for this sample'
        : `95% interval ${hpPercent(metric.accuracy_ci_low, 2)}–${hpPercent(metric.accuracy_ci_high, 2)}`;
    hp('hp-eval-period').textContent = league.evaluation?.primaryLabel || `Historical aggregate through ${hpDate(league.sourceLastGame)}`;
    hp('hp-roster-coverage').textContent = current ? 'Glicko' : hpPercent(coverage.player_boxscore_share);
    hp('hp-coverage-label').textContent = current ? 'Current model inputs' : 'Archived roster coverage';
    hp('hp-coverage-note').textContent = current ? 'Projected players and five team ratings' : 'Historical games with player box scores';
    hp('hp-regular-label').textContent = current ? 'Presidents’ Trophy favorite' : 'Regular-season favorite';
    hp('hp-playoff-label').textContent = current ? 'Stanley Cup favorite' : 'Championship favorite';
    hp('hp-regular-winner').textContent = simulation.regularSeasonWinner;
    hp('hp-regular-winner-odds').textContent = `${hpPercent(simulation.regularSeasonWinnerProbability, 2)} chance to finish first`;
    hp('hp-playoff-winner').textContent = simulation.playoffWinner;
    hp('hp-playoff-winner-odds').textContent = `${hpPercent(simulation.playoffWinnerProbability, 2)} championship probability`;
    hp('hp-schedule-basis').textContent = league.scheduleBasis;
    hp('hp-simulation-basis').textContent = `${hpFormat(simulation.runs)} runs · ${simulation.playoffTeams}-team playoff · best of ${simulation.bestOf}`;

    hp('hp-data-tier').innerHTML = `
        <span class="${current && !nhlEdition(league).stale ? 'is-current' : 'is-limited'}">${current ? nhlEdition(league).label + ' · ' + hpDate(league.forecastDate) : 'Archived research'}</span>
        <span class="is-limited">Games through ${hpDate(league.sourceLastGame)}</span>`;

    const teamRatings = [...league.teams].sort((a, b) => b[`${hpState.model}_elo`] - a[`${hpState.model}_elo`]);
    const ratingValues = teamRatings.map((team) => team[`${hpState.model}_elo`]);
    hp('hp-rating-range').textContent = `${hpFormat(Math.min(...ratingValues))}–${hpFormat(Math.max(...ratingValues))}`;
    hp('hp-rating-bars').innerHTML = hpBarRows(teamRatings, (team) => team[`${hpState.model}_elo`], (team) => team.name, { baseline: Math.min(...ratingValues) - 10, limit: 10 });
    const playoffTeams = [...simulation.teams].sort((a, b) => b.playoffWinProbability - a.playoffWinProbability);
    hp('hp-title-bars').innerHTML = hpBarRows(playoffTeams, (team) => team.playoffWinProbability, (team) => team.name, { percentage: true, limit: 6 });

    const simulationByName = Object.fromEntries(simulation.teams.map((team) => [team.name, team]));
    hp('hp-overview-table').innerHTML = teamRatings.slice(0, 12).map((team, index) => {
        const forecast = simulationByName[team.name];
        return `<tr><td class="hp-rank">${index + 1}</td><td class="hp-team-cell">${hpEscape(team.name)}</td><td>${hpFormat(team[`${hpState.model}_elo`], 1)}</td><td>${hpFormat(forecast.averagePoints, 1)}</td><td>${hpPercent(forecast.regularSeasonWinProbability, 2)}</td><td class="${forecast.playoffWinProbability >= .1 ? 'hp-prob-high' : ''}">${hpPercent(forecast.playoffWinProbability, 2)}</td></tr>`;
    }).join('');
    const update = league.resultsUpdate;
    const extra = hp('hp-archive-update');
    extra.hidden = !update;
    if (update) {
        extra.textContent = `December results update · ${hpFormat(update.added)} additions. The archive now has ${hpFormat(update.finalGames)} games through ${hpDate(update.through)}. The combined replay picked ${hpFormat(update.combined.correct)} of ${hpFormat(update.evaluated)} decisive games (${hpPercent(update.combined.accuracy, 2)}). It can use actual game-day players and minutes.${hpState.league === 'CHL' ? ' The additions cover Swedish clubs only.' : ''} The ratings, lineup and simulated season below retain their earlier cutoff.`;
    }
    hp('hp-picks-preview').hidden = !current;
}

function hpFillTeamSelect(leagueKey, select, preferred, fallbackIndex = 0) {
    const teams = [...hpState.data.leagues[leagueKey].teams].sort((a, b) => a.name.localeCompare(b.name));
    select.innerHTML = teams.map((team) => `<option value="${hpEscape(team.name)}">${hpEscape(team.name)}</option>`).join('');
    select.value = teams.some((team) => team.name === preferred) ? preferred : (teams[fallbackIndex]?.name || teams[0]?.name || '');
}

function hpFindTeam(leagueKey, name) {
    return hpState.data.leagues[leagueKey].teams.find((team) => team.name === name);
}

function hpExpected(ratingA, ratingB, adjustment = 0, scale = 400) {
    return 1 / (1 + 10 ** ((ratingB - ratingA - adjustment) / scale));
}

function hpTeamCard(team, shift, probability) {
    const base = team[hpState.model + '_elo'];
    const rating = hpState.rosters?.currentRatings?.[team.abbrev];
    const lineup = hpLeague().glicko ? hpFormat(hpLeague().glicko.teams[team.abbrev].roster.length)+' players'
        : Number.isFinite(rating) ? hpFormat(rating,1) : 'Unavailable';
    return `<article class="hp-team-profile">
        <header><h3>${hpEscape(team.name)}</h3><span>${hpPercent(probability, 2)} win chance</span></header>
        <dl><div><dt>${hpLeague().glicko?'Season Elo':'Team Elo'}</dt><dd>${hpFormat(base, 1)}</dd></div>
        <div><dt>${hpLeague().glicko?'Edited season Elo':'Scenario Elo'}</dt><dd>${hpFormat(base + shift, 1)}</dd></div>
        ${hpLeague().activeModel ? `<div><dt>Projected pool</dt><dd>${lineup}</dd></div>` : `<div><dt>Rated players</dt><dd>${hpFormat(team.roster_players || 0)}</dd></div>`}</dl>
    </article>`;
}

function hpRenderMatchup() {
    const league = hpLeague();
    const [a, b] = hpSelectedTeams();
    if (!a || !b) return;
    const valid = a.name !== b.name;
    const active = Boolean(league.activeModel);
    const shifts = hpShifts();
    hpDrawBoards();
    const adjusted = Object.values(shifts).some(Boolean) || (active && !!hpState.board?.canUndo());
    hp('hp-name-a').textContent = a.name;
    hp('hp-name-b').textContent = b.name;
    hp('hp-chart-jump').hidden = hp('history').hidden = !active || !valid;
    hp('hp-carry').hidden = !adjusted || !valid;
    hp('hp-comparison').hidden = !adjusted || !valid;
    hp('hp-run-simulation').disabled = Boolean(hpState.running) || !adjusted || !valid;
    hp('hp-run-note').textContent = !valid ? 'Choose two different clubs.' : !adjusted
        ? 'Choose a player to edit or enter an extra Elo change. The published projection appears below.'
        : 'The simulator estimates each edit across all 31 opponents on home and away ice. Completed games stay fixed.';
    if (!valid) {
        hp('ll-running').hidden = true;
        for (const side of ['a', 'b']) {
            hp('hp-prob-' + side).style.width = '50%';
            hp('hp-prob-' + side).querySelector('span').textContent = 'N/A';
        }
        hp('hp-matchup-pick').textContent = 'Choose two different clubs';
        for (const id of ['hp-matchup-probability', 'hp-matchup-detail', 'hp-cross-league-note', 'hp-matchup-cards']) hp(id).textContent = '';
        return;
    }
    const key = hpState.model + '_elo';
    const changeA = shifts[a.abbrev] || 0, changeB = shifts[b.abbrev] || 0;
    const venue = hp('hp-venue').value;
    const params = league.parameters || hpState.data.model;
    const ice = params.home_advantage;
    const adjustment = venue === 'a' ? ice : venue === 'b' ? -ice : 0;
    // A scheduled game has rest and matchup context that a generic Elo fit cannot retain.
    const game = active && hpState.fixture;
    const atHome = game && game.home === a.abbrev;
    const scheduled = game && game.home === (atHome ? a : b).abbrev &&
        game.away === (atHome ? b : a).abbrev && venue === (game.neutral ? 'neutral' : atHome ? 'a' : 'b');
    let before,p;
    if (active) {
        const projected=hpGlicko.matchup(league.glicko,a.abbrev,b.abbrev,venue,scheduled?game:null,hpGlickoEdits().changes);
        before=projected.before;
        const manual=Number(hp('hp-shift-a').value)-Number(hp('hp-shift-b').value);
        p=manual ? 1/(1+(1-projected.p)/projected.p*10**(-manual/params.elo_scale)) : projected.p;
    } else {
        p=before=hpExpected(a[key],b[key],adjustment,params.elo_scale);
    }
    hpBoardOdds(a,b,p,before);
    hp('hp-prob-a').style.width = `${p * 100}%`;
    hp('hp-prob-b').style.width = `${(1 - p) * 100}%`;
    hp('hp-prob-a').querySelector('span').textContent = hpPercent(p, 2);
    hp('hp-prob-b').querySelector('span').textContent = hpPercent(1 - p, 2);
    hp('hp-matchup-pick').textContent = p === .5 ? 'Even matchup' : p > .5 ? a.name : b.name;
    hp('hp-matchup-probability').textContent = `${hpPercent(Math.max(p, 1 - p), 2)} ${adjusted ? 'with changes' : 'win chance'}`;
    hp('hp-comparison').textContent = `${a.abbrev} ${hpPercent(before, 2)} → ${hpPercent(p, 2)} (${hpSigned((p - before) * 100)} points)  ·  ${b.abbrev} ${hpPercent(1 - before, 2)} → ${hpPercent(1 - p, 2)} (${hpSigned((before - p) * 100)} points)`;
    const venueText = venue === 'neutral' ? 'Neutral ice' : `${venue === 'a' ? a.name : b.name} home ice`;
    const context = scheduled ? `${hpDate(game.date)} fixture` : active ? 'Equal-rest Glicko projection' : hpModelName(hpState.model);
    hp('hp-matchup-detail').textContent = `${venueText} · ${context} · results through ${hpDate(league.sourceLastGame)}`;
    hp('hp-cross-league-note').textContent = active
        ? (scheduled ? 'Glicko uses this fixture’s scheduled rest and projected goalie workload.' :
          venue==='neutral' ? 'Neutral ice averages the two home designations in log odds.' : 'Glicko uses equal rest and the selected home team.') +
          ' Lineup edits recalculate the player forecast and team inputs. The season ratings below summarize all matchups.'
        : 'Archived research with historical lineups and ratings.';
    hp('hp-matchup-cards').innerHTML = hpTeamCard(a, changeA, p) + hpTeamCard(b, changeB, 1 - p);
}

function hpRenderSimulation() {
    const league = hpLeague();
    const simulation = hpSimulation();
    const custom = hpState.customSimulation && hpState.customSimulation.league === hpState.league && hpState.customSimulation.model === hpState.model;
    hp('hp-simulation-heading').textContent = `${league.season} ${league.activeModel ? 'Stanley Cup race' : league.name + ' archive'}`;
    hp('hp-simulation-status').textContent = custom
        ? `Scenario · ${hpFormat(simulation.runs)} paired seasons · seed ${simulation.seed}. Changes compare two browser runs with the same draws. The dashboard keeps the published forecast.`
        : `Published ${hpFormat(simulation.runs)}-run ${hpModelName(hpState.model)}. ${simulation.seed ? 'First seed ' + simulation.seed + '.' : 'Historical simplified scenario.'}`;
    hp('hp-changes').hidden = !custom;
    if (custom) hpRenderDifferences(simulation);
    hp('hp-sim-regular-label').textContent = league.activeModel ? 'Presidents’ Trophy favorite' : 'Projected regular-season winner';
    hp('hp-sim-playoff-label').textContent = league.activeModel ? 'Stanley Cup favorite' : 'Projected playoff champion';
    hp('hp-sim-regular').textContent = simulation.regularSeasonWinner;
    hp('hp-sim-regular-prob').textContent = `${hpPercent(simulation.regularSeasonWinnerProbability, 2)} first-place probability`;
    hp('hp-sim-playoff').textContent = simulation.playoffWinner;
    hp('hp-sim-playoff-prob').textContent = `${hpPercent(simulation.playoffWinnerProbability, 2)} championship probability`;
    hp('hp-sim-format').textContent = `${hpFormat(simulation.gamesPerTeam, simulation.gamesPerTeam % 1 ? 1 : 0)} games / team`;
    hp('hp-sim-schedule').textContent = `${simulation.playoffTeams} playoff teams · best of ${simulation.bestOf}`;
    hp('hp-sim-table-label').textContent = `${hpFormat(simulation.runs)} runs`;
    const byPoints = [...simulation.teams].sort((a, b) => b.averagePoints - a.averagePoints);
    const byPlayoffs = [...simulation.teams].sort((a, b) => b.playoffWinProbability - a.playoffWinProbability);
    hp('hp-points-bars').innerHTML = hpBarRows(byPoints, (team) => team.averagePoints, (team) => team.name, { baseline: Math.min(...byPoints.map((team) => team.averagePoints)) - 2, limit: Math.min(16, byPoints.length) });
    hp('hp-playoff-bars').innerHTML = hpBarRows(byPlayoffs, (team) => team.playoffWinProbability, (team) => team.name, { percentage: true, limit: Math.min(16, byPlayoffs.length) });
    function delta(team, field, factor = 100) {
        if (!custom) return '';
        const diff = (team[field] - team.baseline[field]) * factor;
        return `<small class="hp-delta ${diff < 0 ? 'hp-minus' : ''}">${hpSigned(diff)}${factor === 100 ? ' pp' : ''}</small>`;
    }
    hp('hp-simulation-table').innerHTML = byPoints.map((team, index) => `<tr><td class="hp-rank">${index + 1}</td><td class="hp-team-cell">${hpEscape(team.name)}</td><td>${hpFormat(team.elo, 1)}</td><td>${hpFormat(team.averageWins, 1)}</td><td>${hpFormat(team.averagePoints, 1)}${delta(team, 'averagePoints', 1)}</td><td>${hpPercent(team.playoffProbability)}${delta(team, 'playoffProbability')}</td><td>${hpPercent(team.regularSeasonWinProbability, 2)}${delta(team, 'regularSeasonWinProbability')}</td><td>${Number.isFinite(team.cupFinalProbability) ? hpPercent(team.cupFinalProbability) : 'N/A'}${delta(team, 'cupFinalProbability')}</td><td class="${team.playoffWinProbability >= .1 ? 'hp-prob-high' : ''}">${hpPercent(team.playoffWinProbability, 2)}${delta(team, 'playoffWinProbability')}</td></tr>`).join('');
    hp('hp-simulation-method').innerHTML = simulation.assumptions
        ? `<strong>${custom ? 'Published assumptions before your manual changes' : 'Forecast assumptions'}</strong><ul>${simulation.assumptions.map((note) => `<li>${hpEscape(note)}</li>`).join('')}</ul><p>${hpFormat(simulation.completedGames)} completed games are fixed; only ${hpFormat(simulation.games)} remaining games are simulated. Prior-season extra-time frequency: ${hpPercent(simulation.overtimeRate)}. A 50% estimate has about ±${hpFormat(100 * 1.96 * Math.sqrt(.25 / simulation.runs), 1)} percentage points of Monte Carlo sampling error; model uncertainty is additional.</p>`
        : `<strong>Archived simplified scenario:</strong> ${hpEscape(league.archiveNote || '')} The original generator used a balanced full-season schedule, generic qualification and neutral playoff series. These results are retained for research provenance and must not be presented as current league title odds.`;
}

function hpRenderRosters() {
    const league = hpLeague();
    const teamSelect = hp('hp-roster-team');
    const previous = teamSelect.value;
    const rosterTeamNames = league.teams.map(team => team.name);
    teamSelect.innerHTML = '<option value="all">All teams</option>' + rosterTeamNames.sort((a, b) => a.localeCompare(b))
        .map((name) => `<option value="${hpEscape(name)}">${hpEscape(name)}</option>`).join('');
    teamSelect.value = [...teamSelect.options].some((option) => option.value === previous) ? previous : 'all';
    hp('hp-roster-source').textContent = league.activeModel
        ? hpState.rosters?.currentPlayers
            ? `Projected pool · centered Glicko ratings through ${hpDate(hpState.rosters.meta.lastDate)}. Review players and projected shares in Matchup Lab.`
            : `Archived player Elo through ${hpDate(league.archivedPlayerModel?.sourceLastGame)}.`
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
    const projected = league.activeModel && hpState.rosters?.currentPlayers;
    const playerSource = projected ? league.teams.flatMap(t => (projected[t.abbrev] || []).map(p => ({
        ...p, team: t.name, [ratingKey]: p.rating,
        last_game: Number.isFinite(p.days) && league.glicko
            ? new Date(Date.parse(league.glicko.through)+(1-p.days)*86400000).toISOString().slice(0,10)
            : hpState.rosters.currentSources[t.abbrev].date
    }))) : league.activeModel ? (league.archivedPlayerModel?.players || []) : league.players;
    document.querySelector('.hp-roster-table th:nth-child(4)').textContent = projected ? 'Glicko' : 'Elo';
    document.querySelector('.hp-roster-table th:last-child').textContent = 'Last game';
    const players = playerSource.filter((player) => (
        (selectedTeam === 'all' || player.team === selectedTeam)
        && (position === 'all' || player.position === position)
        && (!search || `${player.name} ${player.team}`.toLocaleLowerCase().includes(search))
    )).sort((a, b) => Number(b[ratingKey]) - Number(a[ratingKey]) || a.name.localeCompare(b.name));
    hp('hp-player-count').textContent = `${hpFormat(players.length)} ${players.length === 1 ? "player" : "players"}`;
    hp('hp-player-table-title').textContent = projected ? 'Projected Lineups' : league.activeModel ? 'Archived Player Ratings' : selectedTeam === 'all' ? 'Archived Rated Players' : `${selectedTeam} Archived Roster`;
    hp('hp-player-table').innerHTML = players.length ? players.map((player) => `<tr><td class="hp-team-cell">${hpEscape(player.name)}</td><td>${hpEscape(player.team)}</td><td><span class="hp-position">${hpEscape(player.position)}</span></td><td>${player.last_game && Number.isFinite(player[ratingKey]) ? hpFormat(player[ratingKey], 1) : 'Unrated'}</td><td>${hpDate(player.last_game)}</td></tr>`).join('') : `<tr><td colspan="5" class="hp-empty">${projected || league.coverage.player_boxscore_share ? 'No players match these filters.' : 'No player estimates are available for this selection.'}</td></tr>`;
}

function hpRecommendationName(value) {
    return value === 'combined' ? 'Combined Elo' : value === 'league' ? 'League-only Elo' : 'No meaningful edge';
}

function hpRenderModel() {
    const league = hpLeague();
    const current = Boolean(league.activeModel);
    const primary = current ? league.evaluation.holdout : league.metrics.combined;
    const comparison = current ? league.evaluation.eloBenchmark : league.metrics.league;
    hp('hp-combined-label').textContent = current ? league.evaluation.primaryLabel : 'Archived combined accuracy';
    hp('hp-league-label').textContent = current ? 'Original Elo, same 1,312 games' : 'Archived league-only accuracy';
    hp('hp-recommendation-label').textContent = current ? '2026–27 replay through ' + hpDate(league.evaluation.currentSeason.last_date) : 'Archived model comparison';
    hp('hp-combined-accuracy').textContent = hpPercent(primary.accuracy, 2);
    hp('hp-combined-loss').textContent = `${hpFormat(primary.games)} games · ${primary.log_loss.toFixed(4)} log loss · ${primary.brier.toFixed(4)} Brier`;
    hp('hp-league-accuracy').textContent = hpPercent(comparison.accuracy, 2);
    hp('hp-league-loss').textContent = `${hpFormat(comparison.games)} games · ${comparison.log_loss.toFixed(4)} log loss · ${comparison.brier.toFixed(4)} Brier`;
    hp('hp-recommended-model').textContent = current ? hpPercent(league.evaluation.currentSeason.accuracy, 2) : hpRecommendationName(league.metrics.recommended);
    hp('hp-recommendation-detail').textContent = current
        ? `${hpFormat(league.evaluation.currentSeason.games)} games · 95% interval ${hpPercent(league.evaluation.currentSeason.accuracy_ci_low,2)} to ${hpPercent(league.evaluation.currentSeason.accuracy_ci_high,2)}`
        : `${Math.abs(league.metrics.accuracy_delta_combined * 100).toFixed(2)} percentage-point historical accuracy gap`;
    hp('hp-method-explainer').innerHTML = current
        ? `<article><span>Game picks</span><strong>Player and Team Glicko</strong><p>Projected players have ratings and a measure of uncertainty. A daily logistic regression combines the player forecast with five team event ratings per side, rest and expected goalie usage. <a href="nhl_models.html">Try the calculation</a>.</p></article>
        <article><span>Season forecast</span><strong>From matchups to standings</strong><p>Season ratings summarize 992 equal-rest Glicko matchups. Simulated results update strength by date. Ratings stay fixed in the playoffs. Scheduled game picks use the full model and include rest.</p></article>
        <article><span>Historical replay</span><strong>${hpFormat(league.evaluation.historical.correct)} of ${hpFormat(league.evaluation.historical.games)} correct</strong><p>Through ${hpDate(league.evaluation.historical.last_date)}, the replay reached ${hpPercent(league.evaluation.historical.accuracy,2)}. The 95% Wilson interval is ${hpPercent(league.evaluation.historical.accuracy_ci_low,2)} to ${hpPercent(league.evaluation.historical.accuracy_ci_high,2)}. Several models were compared on these games.</p></article>`
        : '<article><span>Combined Elo</span><strong>Archived transfer experiment</strong><p>Historical shared ratings. Cross-league prediction quality has not been validated.</p></article><article><span>League-only Elo</span><strong>Archived baseline</strong><p>Ratings remain isolated by competition. The displayed aggregate is not an untouched future test.</p></article><article><span>Status</span><strong>Research archive</strong><p>Source dates are preserved. These results are not current season forecasts.</p></article>';
    hp('hp-evaluation-details').hidden = !current;
    if (current) {
        const e = league.evaluation;
        const study = league.archivedPlayerModel?.separatePlayerStudy;
        const archive = study ? `<h3>Earlier player-model experiment</h3><p>The separate ${hpEscape(study.dataEnd)} player study reported ${hpPercent(study.reportedHoldout.accuracy)} accuracy, ${study.reportedHoldout.log_loss.toFixed(4)} log loss and ${study.reportedHoldout.brier.toFixed(4)} Brier on ${hpFormat(study.reportedHoldout.games)} games. Its validation log loss was ${study.validation.average_log_loss.toFixed(4)}. ${hpFormat(study.holdoutCandidateCount)} finalists were evaluated on the stated holdout. The original code used those test results to select a finalist. It also used game-day participants and goalie minutes that were only known after play. Treat the ${study.completedTrials}-trial search as historical research. Player and Team Glicko estimates availability from earlier games.</p>` : '';
        hp('hp-evaluation-details').innerHTML = `<header><div><p class="hp-kicker">Evaluation scope</p><h3>Probability Quality and Season Checks</h3></div></header><p><strong>${hpEscape(e.performanceNote)}</strong></p><p>${hpEscape(e.protocol)} These historical replays use revised archives. Their accuracy can differ from forecasts recorded before play.</p><p>Log loss and Brier are better when lower. A constant 50% probability scores ${e.coinFlip.log_loss.toFixed(4)} log loss and 0.2500 Brier. The original Elo comparison uses a 32-point home advantage and a step size of 18.</p>
        <p>In 2025–26, Glicko picked ${hpFormat(primary.correct)} winners against ${hpFormat(comparison.correct)} for team Elo. Its 95% Wilson interval was ${hpPercent(primary.accuracy_ci_low,2)} to ${hpPercent(primary.accuracy_ci_high,2)}. The current season is a separate replay with ${hpFormat(e.currentSeason.games)} games. <a href="nhl_models.html">Compare approaches and review the calculations</a>.</p><div class="hp-table-wrap"><table><thead><tr><th>Season</th><th>Games</th><th>Accuracy</th><th>95% interval</th><th>Log loss</th><th>Brier</th></tr></thead><tbody>${e.seasonMetrics.map((m) => `<tr><td>${Math.floor(m.season / 10000)}–${String(m.season % 100).padStart(2, '0')}</td><td>${hpFormat(m.games)}</td><td>${hpPercent(m.accuracy, 2)}</td><td>${hpPercent(m.accuracy_ci_low, 2)} to ${hpPercent(m.accuracy_ci_high, 2)}</td><td>${m.log_loss.toFixed(4)}</td><td>${m.brier.toFixed(4)}</td></tr>`).join('')}</tbody></table></div><h3>2025–26 calibration</h3><p>Predicted home-win probability versus observed home wins. Wilson intervals describe groups of past games. Smaller groups have wider uncertainty.</p><div class="hp-table-wrap"><table><thead><tr><th>Home-probability bin</th><th>Games</th><th>Mean forecast</th><th>Observed home wins</th><th>95% interval</th></tr></thead><tbody>${e.calibration.map((b) => `<tr><td>${hpEscape(b.bucket)}</td><td>${hpFormat(b.games)}</td><td>${hpPercent(b.averageProbability)}</td><td>${hpPercent(b.hitRate)}</td><td>${hpPercent(b.ciLow)} to ${hpPercent(b.ciHigh)}</td></tr>`).join('')}</tbody></table></div>${archive}<h3>Known limits</h3><ul>${league.limitations.map((note) => `<li>${hpEscape(note)}</li>`).join('')}</ul>`;
    }
    hp('hp-model-table').innerHTML = hpState.data.leagueOrder.map((key) => {
        const item = hpState.data.leagues[key];
        const active = Boolean(item.activeModel);
        const stats = item.resultsUpdate || item.metrics;
        const status = active ? hpEscape(item.modelName) : item.resultsUpdate ? 'Updated replay' : 'Research archive';
        const scope = active ? '2025–26 replay' : key === 'CHL' ? 'Includes Swedish fixtures' : 'Historical results';
        const lastGame = active ? item.evaluation.holdout.last_date : stats.through || item.sourceLastGame;
        return `<tr class="hp-model-row ${key === hpState.league ? 'is-active' : ''}" data-league-key="${hpEscape(key)}"><td class="hp-team-cell">${hpEscape(item.name)}</td><td>${hpFormat(stats.combined.games)}</td><td>${hpPercent(stats.combined.accuracy, 2)}</td><td>${hpPercent(active ? item.evaluation.eloBenchmark.accuracy : stats.league.accuracy, 2)}</td><td>${status}</td><td>${scope}</td><td>${hpDate(lastGame)}</td></tr>`;
    }).join('');
}

function hpRenderLeague() {
    const league = hpLeague();
    const current = Boolean(league.activeModel);
    hp('hp-model-controls').hidden = current;
    hp('hp-generated').textContent = hpDate(league.sourceLastGame);
    hp('hp-history-games').textContent = hpFormat(league.coverage.games);
    hp('hp-season').textContent = league.season;
    const edition = current && nhlEdition(league);
    hp('hp-status-title').textContent = current ? edition.label + ' · ' + hpDate(league.forecastDate) : 'Archived research';
    hp('hp-freshness-note').textContent = current
        ? `Results through ${hpDate(league.sourceLastGame)}. ${!league.upcoming.length ? 'All regular-season games are final.' : edition.stale ? 'This older snapshot excludes later results and lineup changes.' : 'The model updates each morning once game reports are available.'} Lineup edits are hypothetical.`
        : `Ratings and season scenarios through ${hpDate(league.sourceLastGame)}.${league.resultsUpdate ? ' Updated results appear separately on the dashboard and in Model Quality.' : ''}`;
    hp('hp-model-badge').textContent = hpModelName(hpState.model);
    hp('hp-model-help').textContent = current ? 'Player ratings follow the projected lineup. Five team ratings, rest and goalie usage complete the game forecast.' : 'Historical research. Cross-league probabilities are disabled.';
    hpRenderDashboard();
    hpChooseTeams();
    hpRenderMatchup();
    hpRenderSimulation();
    hpRenderRosters();
    hpRenderModel();
    document.title = `${league.name} Hockey Predictor | Lavey Lab`;
}

function hpBindEvents() {
    document.querySelectorAll('[data-hp-view]').forEach((button) => button.addEventListener('click', () => hpNavigate(button.dataset.hpView)));
    hpBindLab();
    hp('hp-league').addEventListener('change', (event) => hpSetLeague(event.target.value));
    document.querySelectorAll('input[name="hp-model"]').forEach((input) => input.addEventListener('change', (event) => {
        hpState.model = event.target.value;
        hpState.customSimulation = null;
        hpRenderLeague();
    }));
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
        hp('hp-source-links').innerHTML = hpState.data.sources.map((source) => `<a href="${hpEscape(source.url)}" target="_blank" rel="noopener noreferrer">${hpEscape(source.url === 'data/nhl-forecast-ledger.json' ? 'Archived picks issued November 30, 2026 (unscored)' : source.label)} <span class="sr-only">(opens in a new tab)</span><span aria-hidden="true">↗</span></a>`).join('');
        hpBindEvents();
        hpRenderLeague();
        hp('hp-loading').hidden = true;
        hpRoute();
    } catch (error) {
        console.error(error);
        hp('hp-loading').textContent = 'The Hockey Predictor data could not be loaded. Try refreshing the page.';
    }
}

document.addEventListener('DOMContentLoaded', hpInitialize);
