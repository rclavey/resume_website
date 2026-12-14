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
    hp('hp-measure').addEventListener('change', hpHistory);
    hp('hp-period').addEventListener('change', hpHistory);
    hp('hp-line')?.addEventListener('change', hpHistory);
    hp('hp-compress')?.addEventListener('change', hpHistory);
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
    const years = [...new Set(rows.flat().map(g => hpSeasonYear(g[0])))].sort((a, b) => b - a);
    const select = hp('hp-period');
    const selected = select.value === 'all' || years.includes(Number(select.value)) ? select.value : 'recent';
    select.innerHTML = '<option value="recent">Last 3 seasons</option><option value="all">All seasons</option>' + years.map(y =>
        `<option value="${y}">${y}–${(y + 1) % 100}</option>`).join('');
    select.value = selected;
    const periods = selected === 'all' ? years : selected === 'recent' ? years.slice(0, 3) : [Number(selected)];
    const groups = rows.map(games => games.filter(g => periods.includes(hpSeasonYear(g[0]))));
    const through = groups.flat().map(g => g[0]).sort().at(-1);
    if (groups.some(g => !g.length)) {
        plot.hidden = true;
        note.textContent = 'A selected team has no games in this period. Choose another season or all seasons.';
        return;
    }
    note.textContent = lineup
        ? `Through ${hpDate(through)}. Each game uses the pregame ratings of that night’s skaters and most-used goalie. Today’s lineup changes leave history intact.`
        : `Through ${hpDate(through)}. Team Elo immediately before each regular-season game. Each result enters the next date's ratings. Player estimates are excluded.`;
    if (hp('hp-line')?.value === 'trend') {
        note.textContent += ' Lines average up to ten games, starting fresh after each long break. Move along the chart for individual game ratings.';
    }
    plot.hidden = false;
    hpDrawHistory(teams, groups, data);
}

const hpHistoryGap = 60 * 86400000;

// Use only the selected game's value and earlier games in that stretch.
// Reset at long breaks so a new season starts with its own players.
function hpHistoryPoints(games, windowSize) {
    let start = 0, sum = 0, previousTime;
    return games.map(([day, rating, count, opponent], i) => {
        const time = Date.parse(day);
        const gap = !i || time - previousTime > hpHistoryGap;
        if (gap) {
            start = i;
            sum = 0;
        }
        previousTime = time;
        sum += rating;
        if (i - start >= windowSize) sum -= games[start++][1];
        return { day, time, gap, rating, count, opponent, games: i - start + 1, value: sum / (i - start + 1) };
    });
}

// Monotone cubic Hermite interpolation. A harmonic mean keeps slopes on
// each side within the neighboring intervals. Turns get a flat tangent.
// Never interpolate over offseason gaps or extrapolate records.
function hpHistoryPath(points) {
    const slopes = points.map((p, i) => {
        const q = points[i + 1];
        return !q || q.gap || q.x === p.x ? null : (q.y - p.y) / (q.x - p.x);
    });
    const tangents = slopes.map((b, i) => {
        const a = slopes[i - 1];
        if (a == null || b == null) return a ?? b ?? 0;
        return a * b > 0 ? 2 * a * b / (a + b) : 0;
    });
    const pair = (x, y) => x.toFixed(2) + ',' + y.toFixed(2);
    return points.map((q, i) => {
        if (q.gap || !i) return 'M' + pair(q.x, q.y);
        const p = points[i - 1], h = (q.x - p.x) / 3;
        return 'C' + pair(p.x + h, p.y + h * tangents[i - 1]) + ' ' +
            pair(q.x - h, q.y - h * tangents[i]) + ' ' + pair(q.x, q.y);
    }).join('');
}

const hpSeasonYear = day => Number(day.slice(0, 4)) - Number(Number(day.slice(5, 7)) < 8);
const hpArchiveBreaks = new WeakMap();

// Use the league's full regular-season calendar for both lines. A team
// starting late or missing games must never create its own offseason.
function hpSeasonBreaks(archive) {
    if (!hpArchiveBreaks.has(archive)) {
        const seasons = new Map();
        for (const games of Object.values(archive)) {
            for (const [day] of games) {
                const year = hpSeasonYear(day);
                const dates = seasons.get(year);
                if (!dates) seasons.set(year, { first: day, last: day });
                else if (day < dates.first) dates.first = day;
                else if (day > dates.last) dates.last = day;
            }
        }
        const calendar = [...seasons.values()].sort((a, b) => a.first.localeCompare(b.first));
        hpArchiveBreaks.set(archive, calendar.slice(1).map((next, i) => ({
            start: Date.parse(calendar[i].last), end: Date.parse(next.first)
        })));
    }
    return hpArchiveBreaks.get(archive);
}

// Only the horizontal distance changes. The date slider and both readouts
// always refer to the same original game dates, even inside a shortened axis.
function hpDateScale(stamps, archive, left, right, compress) {
    const from = stamps[0], to = stamps.at(-1);
    const breaks = hpSeasonBreaks(archive).filter(g => g.start >= from && g.end <= to);
    const compressed = compress && breaks.length > 0;
    const active = to - from - breaks.reduce((total, g) => total + g.end - g.start, 0);
    const width = right - left;
    // Leave a slim divider per break. Limit their combined share on small screens.
    const divider = compressed ? Math.min(12, width * .16 / breaks.length) : 0;
    const duration = active * divider / (width - divider * breaks.length);
    const gaps = breaks.map(({start, end}) => ({
        start, end, removed: compressed ? Math.max(0, end - start - duration) : 0
    }));
    const span = to - from - gaps.reduce((total, g) => total + g.removed, 0);
    function x(time) {
        let elapsed = time - from;
        for (const g of gaps) {
            if (time <= g.start) break;
            elapsed -= g.removed * Math.min(1, (time - g.start) / (g.end - g.start));
        }
        return left + width * (span ? elapsed / span : .5);
    }
    const pixels = stamps.map(x);
    function nearest(pixel) {
        const i = pixels.findIndex(v => v >= pixel);
        if (i < 0) return pixels.length - 1;
        return i > 0 && pixel - pixels[i - 1] < pixels[i] - pixel ? i - 1 : i;
    }
    return { x, gaps, compressed, nearest };
}

function hpDrawHistory(teams, groups, archive) {
    const chart = hp('hp-chart'), slider = hp('hp-cursor');
    const average = hp('hp-line')?.value === 'trend';
    const series = groups.map(games => hpHistoryPoints(games, average ? 10 : 1));
    const all = series.flat();
    const dates = [...new Set(all.map(p => p.day))].sort();
    const stamps = dates.map(day => Date.parse(day));
    const values = all.map(p => p.value);
    const low = Math.min(...values), high = Math.max(...values);
    const step = [5, 10, 20, 25, 40, 50, 75, 100, 125, 150, 200].find(n =>
        Math.ceil(high / n) - Math.floor(low / n) <= 5) || 250;
    const min = Math.floor(low / step) * step;
    const max = Math.max(min + step * 2, Math.ceil(high / step) * step);
    const width = hpState.plotWidth = chart.clientWidth || 800;
    const height = width < 500 ? 246 : 300;
    const left = 52, right = Math.max(left + 1, width - 15), top = 16, bottom = height - 38;
    const from = stamps[0], span = stamps.at(-1) - from;
    const { x, gaps, compressed, nearest } = hpDateScale(stamps, archive, left, right, hp('hp-compress')?.checked);
    const controls = hp('hp-offseason-controls');
    if (controls) controls.hidden = !gaps.length;
    const y = n => top + (bottom - top) * (max - n) / (max - min);
    const grid = gaps.map(g => `<rect class="hp-offseason" x="${x(g.start)}" y="${top}" width="${x(g.end) - x(g.start)}" height="${bottom - top}"/>`);
    for (let tick = min; tick <= max; tick += step) {
        grid.push(`<path d="M${left},${y(tick)} H${right}" class="hp-rule"/><text x="${left-10}" y="${y(tick)+5}" text-anchor="end">${hpFormat(tick)}</text>`);
    }
    const shortRange = span < 93 * 86400000;
    const label = new Intl.DateTimeFormat('en-US', {
        timeZone: 'UTC', month: 'short', ...(shortRange ? {day:'numeric'} : {year:'2-digit'})
    });
    const capacity = Math.floor((right - left) / 105) + 1;
    // Leave at least a calendar month between month labels.
    const ticks = !span ? 1 : Math.max(2, Math.min(9, capacity,
        shortRange ? dates.length : Math.floor(span / (31 * 86400000)) + 1));
    for (let i = 0; i < ticks; i++) {
        const ratio = ticks === 1 ? 0 : i / (ticks - 1);
        const t = compressed ? stamps[nearest(left + ratio * (right - left))] : from + ratio * span;
        const alignment = ticks === 1 ? 'middle' : i === 0 ? 'start' : i === ticks - 1 ? 'end' : 'middle';
        grid.push(`<text x="${x(t)}" y="${height-8}" text-anchor="${alignment}">${label.format(t)}</text>`);
    }

    function mark(p, i) {
        const style = `class="hp-marker hp-series-${i}"`;
        return i
            ? `<rect ${style} x="${p.x-4.4}" y="${p.y-4.4}" width="8.8" height="8.8" rx="1" transform="rotate(45 ${p.x} ${p.y})"/>`
            : `<circle ${style} cx="${p.x}" cy="${p.y}" r="5"/>`;
    }
    const paths = series.map((games, index) => {
        const singles = [];
        games.forEach((p, i) => {
            p.x = x(p.time);
            p.y = y(p.value);
            if (p.gap && (!games[i+1] || games[i+1].gap)) singles.push(mark(p, index));
        });
        return `<path class="hp-curve hp-series-${index}" d="${hpHistoryPath(games)}"/>${singles.join('')}`;
    }).join('');
    const style = average ? '10-game average' : 'individual games';
    const spacing = compressed ? ' Breaks between regular seasons are compressed.' : gaps.length ? ' Gray bands mark breaks between regular seasons.' : '';
    const title = hpEscape(teams.map(t => t.name).join(' vs. ') + ' Elo, ' + style + '.' + spacing + ' Use the date slider for values.');
    chart.innerHTML = `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${title}">${grid.join('')}${paths}<g id="hp-tracker"></g></svg>`;

    // Keep the selected date while changing the display or resizing.
    const key = [hp('hp-period').value, hp('hp-measure').value, ...teams.map(t => t.abbrev)].join('|');
    const previous = hpState.plotKey === key ? dates.indexOf(hpState.plotDay) : -1;
    hpState.plotKey = key;
    slider.max = dates.length - 1;
    slider.value = previous === -1 ? slider.max : previous;
    function inspect() {
        const index = Number(slider.value), day = dates[index], stamp = stamps[index];
        hpState.plotDay = day;
        const dots = [`<path d="M${x(stamp)},${top} V${bottom}" class="hp-guide" stroke-dasharray="3 4"/>`];
        const readings = series.map(games => {
            const p = games.findLast(g => g.time <= stamp);
            return p && stamp - p.time <= 30 * 86400000 ? p : null;
        });
        const spoken = [];
        hp('hp-readout').innerHTML = readings.map((p, i) => {
            const team = hpEscape(teams[i].name);
            const value = p ? hpFormat(p.value, 1) : 'No game';
            const date = p ? hpDate(p.day) + ' vs. ' + hpEscape(p.opponent) + (p.count ? ' · ' + p.count + ' rated' : '') : 'No recent observation';
            const detail = p && average ? `<span>${p.games}-game average · Game Elo ${hpFormat(p.rating, 1)}</span>` : '';
            if (p) dots.push(mark(p, i));
            spoken.push(`${teams[i].name} ${value}`);
            return `<div><strong>${team} · ${value}</strong>${detail}<span>${date}</span></div>`;
        }).join('');
        hp('hp-tracker').innerHTML = dots.join('');
        let gap = '';
        if (readings.every(Boolean)) {
            const diff = readings[0].value - readings[1].value;
            gap = Math.abs(diff) < .05 ? ' · Level' : ` · ${teams[diff > 0 ? 0 : 1].abbrev} leads by ${hpFormat(Math.abs(diff), 1)} Elo`;
        }
        const label = 'Latest games through ' + hpDate(day) + gap;
        hp('hp-reading').textContent = label;
        slider.setAttribute('aria-valuetext', [label, style, ...spoken].join('. '));
    }
    function point(event) {
        const tx = event.clientX - chart.getBoundingClientRect().left;
        const index = nearest(tx);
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
