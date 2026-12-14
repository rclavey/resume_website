/* UI additions to hockeyPredictor.js. All hypothetical changes live in this tab. */
'use strict';

const hpSides = ['a', 'b'];
const hpSigned = (number, digits = 1) => {
    const rounded = Number(number.toFixed(digits));
    return (rounded > 0 ? '+' : '') + hpFormat(rounded || 0, digits);
};

async function hpJSON(file) {
    const response = await fetch('data/' + file + '.json', {cache: 'no-cache'});
    if (!response.ok) throw Error('Could not load ' + file + '.');
    return response.json();
}

function hpNavigate(view) {
    history.replaceState(null, '', '#' + view);
    hpRoute();
}

function hpRoute() {
    const hash = location.hash.slice(1);
    const active = ['dashboard', 'simulation', 'model', 'matchup', 'rosters'].includes(hash) ? hash
        : hash === 'history' ? 'matchup' : 'dashboard';
    hpShowView(active);
    if (!hash || hash === 'main-content') return;
    const target = hash === 'upcoming' ? hp('hp-upcoming-card') : hash === 'history' ? hp('history')
        : document.querySelector('[data-hp-panel="' + active + '"]');
    if (!target.hidden) target.scrollIntoView({block: 'start'});
}

function hpUpcoming(reset) {
    const club = hp('hp-upcoming-team'), month = hp('hp-upcoming-month');
    const games = hpLeague().upcoming.filter(g =>
        Date.parse(g.startTimeUTC) > Date.now() && g.state !== 'LIVE' && g.state !== 'CRIT'
    ).sort((a, b) => Date.parse(a.startTimeUTC) - Date.parse(b.startTimeUTC));
    if (reset) {
        club.innerHTML = '<option value="">All clubs</option>' + [...hpLeague().teams].sort((a, b) => a.name.localeCompare(b.name))
            .map(t => `<option value="${hpEscape(t.abbrev)}">${hpEscape(t.name)}</option>`).join('');
        const months = [...new Set(games.map(g => g.date.slice(0, 7)))];
        month.innerHTML = '<option value="next">Next 10 games</option>' + months.map(m =>
            `<option value="${hpEscape(m)}">${new Date(m + '-01T12:00:00').toLocaleDateString('en-US', {month:'long',year:'numeric'})}</option>`
        ).join('') + '<option value="">All remaining games</option>';
    }
    const filtered = games.filter(g => !club.value || g.home === club.value || g.away === club.value);
    const rows = month.value === 'next' ? filtered.slice(0, 10) : filtered.filter(g => g.date.startsWith(month.value));
    hp('hp-upcoming-period').textContent = `${rows.length} of ${filtered.length} games · results through ${hpDate(hpLeague().sourceLastGame)}`;
    const stamp = new Intl.DateTimeFormat('en-US', {timeZone:'America/New_York',month:'short',day:'numeric',year:'numeric',hour:'numeric',minute:'2-digit'});
    hp('hp-upcoming-table').innerHTML = rows.map(g => {
        const home = g.homeProbability >= .5;
        const name = hpEscape(g.awayName + (g.neutral ? ' vs. ' : ' at ') + g.homeName);
        return `<tr><td>${stamp.format(new Date(g.startTimeUTC))} ET</td><td class="hp-team-cell">${name}</td>
            <td>${hpPercent(g.homeProbability)}</td><td>${hpEscape(home ? g.homeName : g.awayName)}</td>
            <td>${hpPercent(Math.max(g.homeProbability, 1 - g.homeProbability))}</td>
            <td><button class="hp-text-button" type="button" aria-label="Test ${name}" data-game="${Number(g.id)}">Test lineup →</button></td></tr>`;
    }).join('') || '<tr><td colspan="6">No future games in this selection.</td></tr>';
}

function hpSelectedTeams() {
    return hpSides.map(side => hpFindTeam(hpState.league, hp('hp-team-' + side).value));
}

function hpChooseTeams(first = 'Edmonton Oilers', second = 'Boston Bruins') {
    hpFillTeamSelect(hpState.league, hp('hp-team-a'), first);
    hpFillTeamSelect(hpState.league, hp('hp-team-b'), second, 1);
    hpSides.forEach(side => hpFillPlayers(side));
}

function hpArrangeLab() {
    const active = Boolean(hpLeague().activeModel);
    const season = hpState.view === 'simulation';
    hp(season && active ? 'hp-season-controls' : 'hp-matchup-controls').append(hp('hp-scenario'));
    hp('hp-tools').hidden = hp('hp-injury-method').hidden = !active;
    hp('hp-run-control').hidden = !active;
    hp('hp-horizon').textContent = season ? 'Out for the season, including playoffs' : 'What if a player misses this game?';
    document.querySelectorAll('.hp-injury').forEach(el => { el.hidden = !active; });
}

async function hpLoadRosters() {
    if (!hpLeague().activeModel || hpState.rosters || hpState.loadingRosters) return;
    hpState.loadingRosters = true;
    try {
        hpState.rosters = await hpJSON('nhl-roster-history');
        const {meta, currentPlayers} = hpState.rosters;
        hp('hp-mcdavid').disabled = !currentPlayers.EDM.some(p => p.name === 'Connor McDavid' && Number.isFinite(p.impact));
        hp('hp-impact-method').textContent = `Individual Elo ends ${hpDate(meta.lastDate)}. ${meta.currentMethod} A replacement has 1,000 Elo. Subtract the missing player's excess over 1,000 times their position weight (${hpPercent(meta.weights.forward)} forward, ${hpPercent(meta.weights.defense)} defense, ${hpPercent(meta.weights.goalie)} goalie), divided by the number of skaters in that position group or one for a starting goalie. Removing a below-average player can raise Elo. Goalies are treated as starters only in a what-if. Edit any estimate to test another assumption.`;
        if (hpLeague().activeModel) {
            hpSides.forEach(side => hpFillPlayers(side, true));
            hpRenderMatchup();
            hpRenderRosters();
        }
    } catch (error) {
        hpState.rosterError = true;
        hpSides.forEach(side => { hp('hp-line-' + side).textContent = 'Lineups unavailable. Enter a manual Elo change.'; });
    } finally {
        hpState.loadingRosters = false;
        if (hpState.view === 'matchup') hpHistory();
    }
}

function hpFillPlayers(side, preserve = false) {
    const team = hpFindTeam(hpState.league, hp('hp-team-' + side).value);
    const select = hp('hp-out-' + side);
    const players = hpState.rosters?.currentPlayers[team?.abbrev] || [];
    if (!preserve) hp('hp-shift-' + side).value = 0;
    select.innerHTML = '<option value="">No change</option>' + players.map((p, index) => {
        const pos = p.position[0].toUpperCase();
        const effect = p.impact == null ? 'manual' : hpSigned(-p.impact, 2);
        return `<option value="${index}">${hpEscape(p.name)} · ${pos} · ${effect}</option>`;
    }).join('');
    select.disabled = !players.length;
    hpLine(side);
}

function hpLine(side) {
    const team = hpFindTeam(hpState.league, hp('hp-team-' + side).value);
    const src = hpState.rosters?.currentSources[team?.abbrev];
    const note = hp('hp-line-' + side);
    if (!src) {
        note.textContent = hpState.rosterError ? 'Lineups unavailable. Enter a manual Elo change.' : 'Loading projected lineup…';
        return;
    }
    const player = hpState.rosters.currentPlayers[team.abbrev][hp('hp-out-' + side).value];
    const change = Number(hp('hp-shift-' + side).value);
    const text = player && player.impact == null ? 'Unrated. Enter your own change.' :
        player && change === -player.impact ? 'Estimated replacement.' :
            (player || change) ? 'Manual change.' : '';
    note.innerHTML = `<a href="${hpEscape(src.url)}" target="_blank" rel="noopener noreferrer">Lines · ${hpDate(src.date)}</a> ${text}`;
}

function hpApplyPlayer(side) {
    const team = hpFindTeam(hpState.league, hp('hp-team-' + side).value);
    const player = hpState.rosters.currentPlayers[team.abbrev][hp('hp-out-' + side).value];
    hp('hp-shift-' + side).value = -(player?.impact || 0);
    hpLine(side);
    hpInvalidate();
}

function hpShifts() {
    if (!hpLeague().activeModel) return {};
    const result = {};
    for (const side of hpSides) {
        const team = hpFindTeam(hpState.league, hp('hp-team-' + side).value);
        const number = Number(hp('hp-shift-' + side).value);
        if (number && Number.isFinite(number)) result[team.abbrev] = Math.max(-200, Math.min(200, number));
    }
    return result;
}

function hpStopRun() {
    hpState.worker?.terminate();
    hpState.worker = null;
    hpState.running = false;
    hp('hp-run-simulation').textContent = 'Run season';
}

function hpInvalidate(updateChart = false) {
    const refresh = hpState.running || hpState.customSimulation;
    hpStopRun();
    hpState.customSimulation = null;
    if (refresh) hpRenderSimulation();
    hpRenderMatchup();
    if (updateChart && hpState.view === 'matchup') hpHistory();
}

async function hpRunScenario() {
    if (hp('hp-run-simulation').disabled || !hpLeague().activeModel) return;
    const shifts = hpShifts(), runs = Number(hp('hp-runs').value);
    const league = hpLeague();
    const status = hp('hp-simulation-status');
    hpInvalidate();
    const id = Symbol('run');
    hpState.running = id;
    hp('hp-run-simulation').disabled = true;
    hp('hp-run-simulation').textContent = 'Running…';
    status.textContent = 'Checking the remaining schedule…';
    function failed(message) {
        if (hpState.running !== id) return;
        hpStopRun();
        hpRenderMatchup();
        status.textContent = 'Scenario unavailable. ' + message + ' The published forecast remains below.';
    }
    try {
        hpState.source ||= await hpJSON('nhl-source-snapshot');
        if (hpState.running !== id) return;
        const worker = hpState.worker = new Worker('js/hockeyScenario.js?v=20261214');
        worker.onerror = () => failed('The simulation worker could not run.');
        worker.onmessage = ({data}) => {
            if (hpState.running !== id) return;
            if (data.error) return failed(data.error);
            if (data.progress != null) {
                status.textContent = `Playing ${hpFormat(runs)} paired seasons · ${hpPercent(data.progress, 0)} complete`;
                return;
            }
            hpState.customSimulation = {league: hpState.league, model: hpState.model,
                result: {...hpPublishedSimulation(), ...data.result, shifts}};
            hpStopRun();
            hpRenderMatchup();
            hpRenderSimulation();
        };
        const {fetchedAt, teams, schedule} = hpState.source;
        const {parameters, sourceFetchedAt, outcomePools} = league;
        worker.postMessage({source: {fetchedAt, teams, schedule},
            league: {teams: league.teams, parameters, sourceFetchedAt, outcomePools, simulations: {combined: hpPublishedSimulation()}},
            shifts, runs, seed: 20261214});
    } catch (e) {
        failed(e.message);
    }
}

function hpRenderDifferences(result) {
    const fields = [['averagePoints', 'Points'], ['playoffProbability', 'Playoffs'], ['cupFinalProbability', 'Reach Final'], ['playoffWinProbability', 'Win Cup']];
    const clubs = hpSelectedTeams();
    hp('hp-changes').innerHTML = clubs.filter(team => result.shifts[team.abbrev]).map(team => {
        const side = hpSides[clubs.indexOf(team)];
        const player = hpState.rosters?.currentPlayers[team.abbrev]?.[hp('hp-out-' + side).value];
        const row = result.teams.find(t => t.abbrev === team.abbrev);
        const stats = fields.map(([key, title]) => {
            const pct = key !== 'averagePoints';
            const format = value => pct ? hpPercent(value) : hpFormat(value, 1);
            const difference = (row[key] - row.baseline[key]) * (pct ? 100 : 1);
            const margin = row.uncertainty[key] * (pct ? 100 : 1);
            return `<div><dt>${title}</dt><dd>${format(row.baseline[key])} → ${format(row[key])}</dd>
                <small class="hp-delta ${difference < 0 ? 'hp-minus' : ''}">${hpSigned(difference)} ± ${hpFormat(margin, 1)} ${pct ? 'pp' : 'pts'}</small></div>`;
        }).join('');
        return `<h3>${hpEscape(team.name)} · ${player ? hpEscape(player.name) + ' out · ' : ''}${hpSigned(result.shifts[team.abbrev], 2)} Elo</h3><dl>${stats}</dl>`;
    }).join('') + '<p>Baseline → changed lineup. Changes show approximate 95% margins for simulation noise using paired differences. “pp” means percentage points. A zero margin can reflect rare events. Player and model uncertainty are additional.</p>';
}

function hpBindLab() {
    window.addEventListener('hashchange', hpRoute);
    hp('hp-upcoming-team').addEventListener('change', () => hpUpcoming(false));
    hp('hp-upcoming-month').addEventListener('change', () => hpUpcoming(false));
    hp('hp-upcoming-table').addEventListener('click', e => {
        const button = e.target.closest('[data-game]');
        if (!button) return;
        const game = hpLeague().upcoming.find(g => g.id === Number(button.dataset.game));
        hpChooseTeams(game.awayName, game.homeName);
        hp('hp-venue').value = game.neutral ? 'neutral' : 'b';
        hpInvalidate();
        hpNavigate('matchup');
    });
    hpSides.forEach(side => {
        hp('hp-team-' + side).addEventListener('change', () => {
            hpFillPlayers(side);
            hpInvalidate(true);
        });
        hp('hp-out-' + side).addEventListener('change', () => hpApplyPlayer(side));
        const field = hp('hp-shift-' + side);
        field.addEventListener('input', () => {
            if (Math.abs(field.value) > 200) field.value = Math.sign(field.value) * 200;
            hpLine(side);
            hpInvalidate();
        });
        field.addEventListener('change', () => {
            field.value = Number(Number(field.value).toFixed(2));
            hpLine(side);
            hpInvalidate();
        });
    });
    hp('hp-swap').addEventListener('click', () => {
        const saved = hpSides.map(side => ['team', 'out', 'shift'].map(key => hp('hp-' + key + '-' + side).value));
        hpChooseTeams(saved[1][0], saved[0][0]);
        hpSides.forEach((side, i) => {
            hp('hp-out-' + side).value = saved[1-i][1];
            hp('hp-shift-' + side).value = saved[1-i][2];
            hpLine(side);
        });
        const venue = hp('hp-venue');
        venue.value = {a:'b', b:'a', neutral:'neutral'}[venue.value];
        hpInvalidate(true);
    });
    hp('hp-venue').addEventListener('change', hpRenderMatchup);
    hp('hp-runs').addEventListener('change', () => hpInvalidate());
    hp('hp-run-simulation').addEventListener('click', hpRunScenario);
    hp('hp-reset').addEventListener('click', () => {
        hpSides.forEach(side => hpFillPlayers(side));
        hpInvalidate();
    });
    hp('hp-mcdavid').addEventListener('click', () => {
        // Keep Edmonton on its scheduled side, including venue and opponent changes.
        const [a, b] = hpSelectedTeams();
        const side = b.abbrev === 'EDM' && a.abbrev !== 'EDM' ? 'b' : 'a';
        if (a.abbrev === 'EDM' && b.abbrev === 'EDM') {
            hp('hp-team-b').value = 'Boston Bruins';
            hpFillPlayers('b');
        } else if (a.abbrev !== 'EDM' && b.abbrev !== 'EDM') {
            hp('hp-team-a').value = 'Edmonton Oilers';
            hpFillPlayers('a');
        }
        hp('hp-out-' + side).value = hpState.rosters.currentPlayers.EDM.findIndex(p => p.name === 'Connor McDavid');
        hpApplyPlayer(side);
        if (hpState.view === 'matchup') hpHistory();
    });
    hp('hp-measure').addEventListener('change', () => { hp('hp-period').value = 'all'; hpHistory(); });
    hp('hp-period').addEventListener('change', hpHistory);
    hp('hp-chart-jump').addEventListener('click', e => { e.preventDefault(); hpNavigate('history'); });
    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(() => {
        if (hpState.view === 'matchup' && !hp('hp-plot').hidden && hp('hp-chart').clientWidth !== hpState.plotWidth) hpHistory();
    }).observe(hp('hp-chart'));
}

// Never assign today's roster to a prior date. The two curves are kept on
// separate scales and have separate data cutoffs.
async function hpHistory() {
    if (hpState.view !== 'matchup' || hp('history').hidden) return;
    const note = hp('hp-history-note'), plot = hp('hp-plot');
    const lineup = hp('hp-measure').value === 'roster';
    const teams = hpSelectedTeams();
    if (lineup && !hpState.rosters) {
        plot.hidden = true;
        note.textContent = hpState.rosterError ? 'Lineup archive unavailable. Try team results Elo.' : 'Loading historical lineups…';
        return;
    }
    if (!lineup && !hpState.teamHistory) {
        if (hpState.loadingHistory) return;
        hpState.loadingHistory = true;
        plot.hidden = true;
        note.textContent = 'Loading team history…';
        try {
            const ledger = await hpJSON('nhl-backtest-predictions');
            const records = {};
            for (const g of ledger) {
                (records[g.home] ||= []).push([g.date, g.home_rating_before, null, g.away]);
                (records[g.away] ||= []).push([g.date, g.away_rating_before, null, g.home]);
            }
            hpState.teamHistory = records;
            hpHistory();
        } catch {
            if (hp('hp-measure').value === 'team') note.textContent = 'Team history unavailable. Try reloading the page.';
        } finally {
            hpState.loadingHistory = false;
        }
        return;
    }
    const data = lineup ? hpState.rosters.teams : hpState.teamHistory;
    const rows = teams.map(t => data[t.abbrev] || []);
    const season = date => Number(date.slice(0, 4)) - Number(Number(date.slice(5, 7)) < 8);
    const years = [...new Set(rows.flat().map(g => season(g[0])))].sort((a, b) => b - a);
    const select = hp('hp-period');
    const selected = years.includes(Number(select.value)) ? select.value : 'all';
    select.innerHTML = '<option value="all">All seasons</option>' + years.map(y =>
        `<option value="${y}">${y}–${(y + 1) % 100}</option>`).join('');
    select.value = selected;
    const groups = rows.map(games => games.filter(g => selected === 'all' || season(g[0]) === Number(selected)));
    const through = rows.flat().map(g => g[0]).sort().at(-1);
    if (groups.some(g => !g.length)) {
        plot.hidden = true;
        note.textContent = 'A selected team has no games in this period. Choose another season or all seasons.';
        return;
    }
    note.textContent = lineup
        ? `Through ${hpDate(through)}. Each point uses the skaters who played that night and the goalie with the most minutes, all rated before the result. Position weights combine their ratings. This describes past lineups. No player changes are applied to history.`
        : `Through ${hpDate(through)}. Team Elo immediately before each regular-season game. Each result enters the next date's ratings. Player estimates are excluded.`;
    plot.hidden = false;
    hpDrawHistory(teams, groups);
}

function hpDrawHistory(teams, groups) {
    const chart = hp('hp-chart'), slider = hp('hp-cursor');
    const all = groups.flat();
    const dates = [...new Set(all.map(g => g[0]))].sort();
    const stamps = dates.map(day => Date.parse(day));
    const values = all.map(g => g[1]);
    const min = Math.floor(Math.min(...values) / 25) * 25;
    const step = Math.max(5, Math.ceil((Math.max(...values) - min) / 20) * 5);
    const max = min + step * 4;
    const width = hpState.plotWidth = chart.clientWidth || 800;
    const height = width < 500 ? 232 : 300;
    const left = 42, right = width - 14, top = 14, bottom = height - 28;
    const from = stamps[0], span = Math.max(1, stamps.at(-1) - from);
    const x = date => left + (right - left) * (Date.parse(date) - from) / span;
    const y = rating => top + (bottom - top) * (max - rating) / (max - min);
    const colors = ['#1362e8', '#c53549'];
    const grid = [];
    for (let i = 0; i <= 4; i++) {
        const tick = min + step * i;
        grid.push(`<path d="M${left},${y(tick)} H${right}" stroke="#d8e3f0"/><text x="${left-7}" y="${y(tick)+4}" text-anchor="end">${tick}</text>`);
    }
    const dateLabel = new Intl.DateTimeFormat('en-US', {month:'short',year:'2-digit',timeZone:'UTC'});
    const ticks = Math.max(2, Math.floor(width / 106));
    for (let i = 0; i < ticks; i++) {
        const t = i / (ticks-1);
        const alignment = i === 0 ? 'start' : i === ticks-1 ? 'end' : 'middle';
        grid.push(`<text x="${left + t * (right-left)}" y="${height-6}" text-anchor="${alignment}">${dateLabel.format(new Date(from+t*span))}</text>`);
    }
    const paths = groups.map((games, index) => {
        const d = games.map(([day, value], n) => {
            const gap = !n || Date.parse(day) - Date.parse(games[n-1][0]) > 60 * 86400000;
            return (gap ? 'M' : 'L') + x(day).toFixed(1) + ',' + y(value).toFixed(1);
        }).join('');
        return `<path d="${d}" stroke="${colors[index]}" fill="none" stroke-width="2" stroke-linejoin="round" ${index ? 'stroke-dasharray="6 2"' : ''}/>`;
    }).join('');
    const title = hpEscape(teams.map(t => t.name).join(' vs. ') + ' Elo. Use the date slider for values.');
    chart.innerHTML = `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${title}">${grid.join('')}${paths}<g id="hp-tracker"></g></svg>`;
    slider.max = dates.length - 1;
    slider.value = slider.max;
    function inspect() {
        const day = dates[Number(slider.value)];
        const dots = [`<path d="M${x(day)},${top} V${bottom}" stroke="#567089" stroke-dasharray="3 3"/>`];
        const readings = groups.map(games => {
            const game = games.findLast(g => g[0] <= day);
            return game && Date.parse(day) - Date.parse(game[0]) <= 30 * 86400000 ? game : null;
        });
        hp('hp-readout').innerHTML = readings.map((game, i) => {
            const team = hpEscape(teams[i].name);
            if (game) dots.push(`<circle cx="${x(game[0])}" cy="${y(game[1])}" r="4.5" fill="${colors[i]}" stroke="#fff" stroke-width="1.5"/>`);
            return `<div><strong>${team} · ${game ? hpFormat(game[1], 1) : 'No game'}</strong>
                <span>${game ? hpDate(game[0]) + ' vs. ' + hpEscape(game[3]) + (game[2] ? ' · ' + game[2] + ' rated' : '') : 'No recent observation'}</span></div>`;
        }).join('');
        hp('hp-tracker').innerHTML = dots.join('');
        let gap = '';
        if (readings.every(Boolean)) {
            const diff = readings[0][1] - readings[1][1];
            gap = Math.abs(diff) < .05 ? ' · Level' : ` · ${teams[diff > 0 ? 0 : 1].abbrev} leads by ${hpFormat(Math.abs(diff), 1)} Elo`;
        }
        const label = 'Latest games through ' + hpDate(day) + gap;
        hp('hp-reading').textContent = label;
        slider.setAttribute('aria-valuetext', label);
    }
    function point(event) {
        const tx = event.clientX - chart.getBoundingClientRect().left;
        const time = from + span * (tx - left) / (right - left);
        let index = stamps.findIndex(stamp => stamp >= time);
        if (index < 0) index = stamps.length - 1;
        if (index > 0 && time - stamps[index-1] < stamps[index] - time) index--;
        if (slider.value !== String(index)) {
            slider.value = index;
            inspect();
        }
    }
    chart.onpointermove = chart.onpointerdown = point;
    slider.oninput = inspect;
    inspect();
}

async function hpCupCheck() {
    const card = hp('hp-cup-check');
    card.hidden = !hpLeague().activeModel;
    if (card.hidden || card.childElementCount) return;
    try {
        const [d, early] = await Promise.all([hpJSON('nhl-cup-replay'), hpJSON('nhl-simulation-replay').catch(() => null)]);
        const seasonReplay = early && early.seasons?.length ? `<header><div><p class="hp-kicker">About 40% into the season</p><h3>How did the season simulation do?</h3></div></header>
            <p>With ${hpFormat(early.runsPerMethodPerYear)} rolling Elo simulations per year, the favorite won ${early.seasons.filter(r => r.rolling.hit).length} of ${early.seasons.length} Cups. A random pick from all 32 teams would average ${hpPercent(1 / 32, 2)} per year. These retrospective replays use the actual remaining dates and matchups. The small sample limits what we can conclude.</p>
            <div class="hp-table-wrap"><table aria-label="Midseason Stanley Cup replay"><thead><tr><th>Cup year</th><th>Games through</th><th>Favorite</th><th>Champion</th><th>Champion odds</th></tr></thead><tbody>
            ${early.seasons.map(r => `<tr><td>${r.year}</td><td>${hpDate(r.cutoff)}</td><td>${hpEscape(r.rolling.favorite)}</td><td>${hpEscape(r.champion)}</td><td>${hpPercent(r.rolling.championProbability)}</td></tr>`).join('')}</tbody></table></div>
            <p>The fixed version picked ${hpPercent(early.summary.fixed.hit, 0)} correctly and the rolling version picked ${hpPercent(early.summary.rolling.hit, 0)}. Across the full field, lower Cup Brier scores mean better probabilities. Fixed Elo scored ${early.summary.fixed.cupBrier.toFixed(3)} and rolling Elo scored ${early.summary.rolling.cupBrier.toFixed(3)}. These results show no clear improvement.</p>` : '';
        card.innerHTML = seasonReplay + `<header><div><p class="hp-kicker">Before round one</p><h3>Did the Cup favorite win?</h3></div></header>
            <p>The top pick won ${d.hits} of ${d.contests} Cups. A random pick from 16 playoff teams has a ${hpPercent(d.uniformPerYear, 2)} chance per year, or ${hpFormat(d.uniformExpectedHits, 1)} wins expected here. The sample is small. Ratings freeze at the end of the regular season. We excluded the unusual 2020 and 2021 formats.</p>
            <div class="hp-table-wrap"><table aria-label="Historical Stanley Cup replay"><thead><tr><th>Year</th><th>Favorite</th><th>Pick odds</th><th>Champion</th><th>Champion odds</th><th>Champion rank</th></tr></thead><tbody>
            ${d.years.map(r => `<tr><td>${r.cupYear}</td><td>${hpEscape(r.favorite)}</td><td>${hpPercent(r.probabilities[r.favorite])}</td><td>${hpEscape(r.actual)}</td><td>${hpPercent(r.championProbability)}</td><td>${r.championRank} of 16</td></tr>`).join('')}</tbody></table></div>`;
    } catch {
        card.textContent = 'Historical Stanley Cup results are unavailable.';
    }
}
