/* UI additions to hockeyPredictor.js. All hypothetical changes live in this tab. */
'use strict';

const hpSides = ['a', 'b'];
const hpSigned = (number, digits = 1) => {
    const rounded = Number(number.toFixed(digits));
    return (rounded > 0 ? '+' : '') + hpFormat(rounded || 0, digits);
};

async function hpJSON(file) {
    const response = await fetch('data/' + file + '.json' + (file === 'nhl-source-snapshot' || file === 'nhl-backtest-predictions' ? '?v=20261218' : ''), {cache: 'no-cache'});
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
    hp('hp-horizon').textContent = season ? 'Lineup changes for all remaining games and playoffs' : 'Change either lineup for this game';
    hp('hp-board').hidden = !active;
    hp('ll-running').hidden = season || !active || hp('hp-team-a').value === hp('hp-team-b').value;
    document.querySelectorAll('.hp-injury').forEach(el => { el.hidden = !active; });
}

async function hpLoadRosters() {
    if (!hpLeague().activeModel || hpState.rosters || hpState.loadingRosters) return;
    hpState.loadingRosters = true;
    try {
        const [rosters, reserves] = await Promise.all([hpJSON('nhl-roster-history'),hpJSON('nhl-reserves').catch(()=>({teams:{}}))]);
        const {meta} = rosters;
        hpState.board = hpCreateLineupModel(rosters, reserves);
        hpState.rosters = rosters;
        hpState.reserves = reserves;
        hp('hp-impact-method').textContent = `Individual Elo through ${hpDate(meta.lastDate)}. Each substitution adds the incoming player’s Elo minus the outgoing player’s Elo, weighted by position (${hpPercent(meta.weights.forward)} forwards, ${hpPercent(meta.weights.defense)} defense and ${hpPercent(meta.weights.goalie)} starting goalie) and divided by the number of slots in that group. Only the starter changes goalie strength. A neutral substitute starts at 1,000. Both sides of a trade count in season simulations.`;
        if (hpLeague().activeModel) {
            hpSides.forEach(side => hpFillPlayers(side, true));
            hpRenderMatchup();
            hpRenderRosters();
        }
    } catch (error) {
        hpState.rosterError = true;
        hp('ll-summary').textContent = 'Projected lines unavailable. You can still use Extra Elo.';
        hpSides.forEach(side => { hp('hp-line-' + side).textContent = 'Lineups unavailable. Enter a manual Elo change.'; });
    } finally {
        hpState.loadingRosters = false;
        if (hpState.view === 'matchup') hpHistory();
    }
}

function hpFillPlayers(side, preserve = false) {
    if (!preserve) hp('hp-shift-' + side).value = 0;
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
    note.innerHTML = `<a href="${hpEscape(src.url)}" target="_blank" rel="noopener noreferrer">Lines · ${hpDate(src.date)}</a>`;
}

function hpShifts() {
    if (!hpLeague().activeModel) return {};
    const result = hpEditedShifts();
    for (const key of Object.keys(result)) result[key] = Math.max(-200, Math.min(200, result[key]));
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
            shifts, runs, seed: hpPublishedSimulation().seed});
    } catch (e) {
        failed(e.message);
    }
}

function hpRenderDifferences(result) {
    const fields = [['averagePoints', 'Points'], ['playoffProbability', 'Playoffs'], ['cupFinalProbability', 'Reach Final'], ['playoffWinProbability', 'Win Cup']];
    const clubs = hpLeague().teams;
    hp('hp-changes').innerHTML = clubs.filter(team => result.shifts[team.abbrev]).map(team => {
        const row = result.teams.find(t => t.abbrev === team.abbrev);
        const stats = fields.map(([key, title]) => {
            const pct = key !== 'averagePoints';
            const format = value => pct ? hpPercent(value) : hpFormat(value, 1);
            const difference = (row[key] - row.baseline[key]) * (pct ? 100 : 1);
            const margin = row.uncertainty[key] * (pct ? 100 : 1);
            return `<div><dt>${title}</dt><dd>${format(row.baseline[key])} → ${format(row[key])}</dd>
                <small class="hp-delta ${difference < 0 ? 'hp-minus' : ''}">${hpSigned(difference)} ± ${hpFormat(margin, 1)} ${pct ? 'pp' : 'pts'}</small></div>`;
        }).join('');
        return `<h3>${hpEscape(team.name)} · ${hpSigned(result.shifts[team.abbrev], 2)} Elo</h3><dl>${stats}</dl>`;
    }).join('') + '<p>Baseline → changed lineup. Changes show approximate 95% margins for simulation noise using paired differences. “pp” means percentage points. A zero margin can reflect rare events. Player and model uncertainty are additional.</p>';
}

function hpBindLab() {
    hpBindBoard();
    window.addEventListener('hashchange', hpRoute);
    hp('hp-upcoming-team').addEventListener('change', () => hpUpcoming(false));
    hp('hp-upcoming-month').addEventListener('change', () => hpUpcoming(false));
    hp('hp-upcoming-table').addEventListener('click', e => {
        const button = e.target.closest('[data-game]');
        if (!button) return;
        const game = hpLeague().upcoming.find(g => g.id === Number(button.dataset.game));
        hpChooseTeams(game.awayName, game.homeName);
        hpState.fixture = game;
        hp('hp-venue').value = game.neutral ? 'neutral' : 'b';
        hpInvalidate();
        hpNavigate('matchup');
    });
    hpSides.forEach(side => {
        hp('hp-team-' + side).addEventListener('change', () => {
            hpState.fixture = null;
            hpFillPlayers(side);
            hpInvalidate(true);
        });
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
        const saved = hpSides.map(side => ['team', 'shift'].map(key => hp('hp-' + key + '-' + side).value));
        hpChooseTeams(saved[1][0], saved[0][0]);
        hpSides.forEach((side, i) => {
            hp('hp-shift-' + side).value = saved[1-i][1];
            hpLine(side);
        });
        const venue = hp('hp-venue');
        venue.value = {a:'b', b:'a', neutral:'neutral'}[venue.value];
        hpInvalidate(true);
    });
    hp('hp-venue').addEventListener('change', () => { hpState.fixture = null; hpRenderMatchup(); });
    hp('hp-runs').addEventListener('change', () => hpInvalidate());
    hp('hp-run-simulation').addEventListener('click', hpRunScenario);
    hp('hp-reset').addEventListener('click', () => {
        hpState.board?.clear();
        hpSides.forEach(side => hpFillPlayers(side));
        hpInvalidate();
    });
    hp('hp-measure').addEventListener('change', hpHistory);
    hp('hp-period').addEventListener('change', hpHistory);
    hp('hp-show-all').addEventListener('click', () => {
        hp('hp-period').value = 'all';
        hp('hp-period').focus();
        hpHistory();
    });
    hp('hp-line')?.addEventListener('change', hpHistory);
    hp('hp-compress')?.addEventListener('change', hpHistory);
    hp('hp-chart-jump').addEventListener('click', e => { e.preventDefault(); hpNavigate('history'); });
    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(() => {
        if (hpState.view === 'matchup' && !hp('hp-plot').hidden && hp('hp-chart').clientWidth !== hpState.plotWidth) hpHistory();
    }).observe(hp('hp-chart'));
}

// The historical replays have their own warm-up and cutoffs. Never replace
// current injury inputs with replay data, or splice together rating series.
async function hpResultsHistory() {
    const ledger = await hpJSON('nhl-backtest-predictions');
    const records = {};
    for (const g of ledger) {
        (records[g.home] ||= []).push([g.date, g.home_rating_before, null, g.away]);
        (records[g.away] ||= []).push([g.date, g.away_rating_before, null, g.home]);
    }
    return records;
}

async function hpHistory() {
    if (hpState.view !== 'matchup' || hp('history').hidden) return;
    const note = hp('hp-history-note'), plot = hp('hp-plot');
    const measureControl = hp('hp-measure'), select = hp('hp-period');
    const measure = measureControl.value;
    // The coverage dates are also visible below the selector on narrow phones.
    const longOption = measureControl.querySelector('option[value="long"]');
    const label = measureControl.clientWidth < 335 ? 'Historical team Elo' : 'Historical team Elo · 1917–present';
    if (longOption.textContent !== label) longOption.textContent = label;
    const lineup = measure === 'roster', historic = measure === 'long';
    const title = hp('hp-history-title'), range = hp('hp-history-range');
    const allSeasons = hp('hp-show-all');
    if (hpState.historyMeasure !== measure) {
        if (historic) {
            hpState.restoreRecent = select.value === 'recent';
            if (hpState.restoreRecent) select.value = 'all';
        } else if (hpState.historyMeasure === 'long' && hpState.restoreRecent && select.value === 'all') {
            select.value = 'recent';
        }
        hpState.historyMeasure = measure;
    }
    const key = lineup ? 'lifetimeRosters' : historic ? 'longHistory' : 'teamHistory';
    const fallback = lineup && hpState.lifetimeUnavailable;
    const source = fallback ? hpState.rosters : hpState[key];
    if (!source) {
        title.textContent = 'Elo through time';
        range.textContent = 'Game by game';
        plot.hidden = true;
        select.disabled = true;
        allSeasons.hidden = true;
        if (fallback) {
            note.textContent = hpState.rosterError ? 'Lineup archives unavailable. Try team results Elo.' : 'Loading recent lineups…';
            return;
        }
        note.textContent = lineup ? 'Loading historical lineups…' : historic ? 'Loading NHL franchise history…' : 'Loading team results…';
        const loading = hpState.loadingArchives ||= {};
        if (loading[key]) return;
        loading[key] = true;
        try {
            const archive = await (lineup ? hpLifetimeRosters() : historic ? hpLongHistory() : hpResultsHistory());
            if (!archive || (lineup && !archive.teams)) throw Error('Missing archive');
            hpState[key] = archive;
        } catch {
            if (lineup) hpState.lifetimeUnavailable = true;
            else {
                if (hp('hp-measure').value === measure) note.textContent = 'Team history unavailable. Switch measures to try again.';
                return;
            }
        } finally {
            loading[key] = false;
        }
        // A slow response may arrive after a switch to a different measure.
        if (hp('hp-measure').value === measure) return hpHistory();
        return;
    }
    const teams = hpSelectedTeams(), data = lineup ? source.teams : source;
    const rows = teams.map(t => data[t.abbrev] || []);
    const years = [...new Set(rows.flat().map(g => hpSeasonYear(g[0])))].sort((a, b) => b - a);
    const decades = [...new Set(years.map(y => y - y % 10))];
    const decadeOptions = years.length <= 12 ? '' : '<optgroup label="Starting decade">' +
        decades.map(y => `<option value="decade-${y}">${y}s</option>`).join('') + '</optgroup>';
    const options = '<option value="recent">Last 3 seasons</option><option value="all">All seasons</option>' + decadeOptions +
        '<optgroup label="Single season">' + years.map(y => `<option value="${y}">${hpSeasonLabel(y)}</option>`).join('') + '</optgroup>';
    // Avoid resetting the focused select while changing line styles or resizing.
    if (hpState.periodOptions !== options) {
        const current = select.value;
        select.innerHTML = hpState.periodOptions = options;
        select.value = Array.from(select.options).some(o => o.value === current) ? current : historic ? 'all' : 'recent';
    }
    select.disabled = !years.length;
    const selected = select.value;
    if (historic && selected !== 'all') hpState.restoreRecent = false;
    allSeasons.hidden = selected === 'all' || years.length <= 3;
    const periods = selected === 'all' ? years : selected === 'recent' ? years.slice(0, 3)
        : selected.startsWith('decade-') ? years.filter(y => y - y % 10 === Number(selected.slice(7))) : [Number(selected)];
    const visible = new Set(periods);
    const groups = rows.map(games => games.filter(g => visible.has(hpSeasonYear(g[0]))));
    const through = groups.map(g => g.at(-1)?.[0]).filter(Boolean).sort().at(-1);
    if (!through) {
        plot.hidden = true;
        range.textContent = 'Game by game';
        title.textContent = 'Elo through time';
        note.textContent = 'No games for these teams in this archive. Try a different measure or matchup.';
        return;
    }
    // A franchise may have joined decades later. Keep the older club's games.
    title.textContent = periods.length === 1 ? `${hpSeasonLabel(periods[0])} Elo` : 'Elo through time';
    range.textContent = periods.length === 1 ? 'Regular season' : `${hpSeasonLabel(periods.at(-1))} to ${hpSeasonLabel(periods[0])}`;
    let description = 'Original Team Elo before each regular-season game. The four-model blend has a separate set of ratings.';
    if (historic) {
        description = 'Pregame Elo follows each franchise through relocations and name changes. This replay starts earlier than Team results Elo.';
    } else if (lineup) {
        description = fallback
            ? 'The full lineup archive is unavailable. Showing recent lineups only.'
            : 'Each game uses that night’s lineup and pregame Elo. The longer player history can shift ratings compared with today’s matchup.';
        if (!fallback && source.meta?.missingGames && (selected === 'all' || periods.at(-1) <= 2007)) {
            description += ` The archive omits ${hpFormat(source.meta.missingGames)} early Anaheim games and ${hpFormat(source.meta.incompleteTeamGames)} other incomplete lineups.`;
        }
    }
    note.textContent = `Through ${hpDate(through)}. ${description}`;
    if (hp('hp-line')?.value === 'trend') note.textContent += ' Each line averages up to 10 games and resets after long breaks.';
    plot.hidden = false;
    hpDrawHistory(teams, groups, data);
}

const hpHistoryGap = 60 * 86400000;

// Use only the selected game's value and earlier games in that stretch.
// Reset at long breaks so a new season starts with its own players.
function hpHistoryPoints(games, windowSize) {
    let start = 0, sum = 0, previousTime;
    return games.map(([day, rating, count, opponent, club], i) => {
        const time = Date.parse(day);
        const gap = !i || time - previousTime > hpHistoryGap;
        if (gap) {
            start = i;
            sum = 0;
        }
        previousTime = time;
        sum += rating;
        if (i - start >= windowSize) sum -= games[start++][1];
        return { day, time, gap, rating, count, opponent, club, games: i - start + 1, value: sum / (i - start + 1) };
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

const hpSeasonLabel = (year, abbreviated = false) =>
    (abbreviated ? String(year).slice(-2) : year) + '–' + String(year + 1).slice(-2);

// Align each season with its games, independent of the size of the gap
// between seasons. Never place a tick in the cancelled 2004–05 season.
function hpCalendarLabels(dates, x, baseline) {
    const first = dates[0], last = dates.at(-1);
    const seasons = hpSeasonYear(last) !== hpSeasonYear(first);
    const short = hpSeasonYear(last) - hpSeasonYear(first) < 100;
    const days = !seasons && last.slice(0, 7) === first.slice(0, 7);
    const dateFormat = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', ...(days ? { day: 'numeric' } : {}) });
    const intervals = [];
    for (const day of dates) {
        const key = seasons ? hpSeasonYear(day) : day.slice(0, days ? 10 : 7);
        const previous = intervals.at(-1);
        if (previous?.key === key) previous.end = day;
        else intervals.push({ key, start: day, end: day });
    }
    const ticks = intervals.map(({key, start, end}) => ({
        x: (x(Date.parse(start)) + x(Date.parse(end))) / 2,
        text: seasons ? hpSeasonLabel(key, short) : dateFormat.format(Date.parse(start))
    }));
    const spacing = seasons ? (short ? 61 : 82) : days ? 66 : 48;
    // Keep the endpoints and thin the middle evenly on narrow screens.
    const capacity = 1 + Math.floor((ticks.at(-1).x - ticks[0].x) / spacing);
    let labels = [ticks.at(-1)];
    for (let n = Math.min(capacity, ticks.length); n > 1; n--) {
        const picks = Array.from({ length: n }, (_, i) => ticks[Math.round(i * (ticks.length - 1) / (n - 1))]);
        if (picks.every((tick, i) => !i || tick.x - picks[i - 1].x >= spacing)) {
            labels = picks;
            break;
        }
    }
    return labels.map(tick => `<text class="hp-calendar" x="${tick.x}" y="${baseline}" text-anchor="middle">${tick.text}</text>`).join('');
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
    const spanYears = hpSeasonYear(dates.at(-1)) - hpSeasonYear(dates[0]);
    const pad = spanYears >= 100 ? 36 : 26;
    const left = 52, right = Math.max(left + 1, width - pad), top = 16, bottom = height - 38;
    const { x, gaps, compressed, nearest } = hpDateScale(stamps, archive, left, right, hp('hp-compress')?.checked);
    const controls = hp('hp-offseason-controls');
    if (controls) controls.hidden = !gaps.length;
    const y = n => top + (bottom - top) * (max - n) / (max - min);
    const grid = gaps.map(g => `<rect class="hp-offseason" x="${x(g.start)}" y="${top}" width="${x(g.end) - x(g.start)}" height="${bottom - top}"/>`);
    for (let tick = min; tick <= max; tick += step) {
        grid.push(`<path d="M${left},${y(tick)} H${right}" class="hp-rule"/><text x="${left-10}" y="${y(tick)+5}" text-anchor="end">${hpFormat(tick)}</text>`);
    }
    grid.push(hpCalendarLabels(dates, x, height - 8));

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
    const clubs = teams.filter((_, i) => groups[i].length).map(t => t.name).join(' vs. ');
    const period = hp('hp-history-range').textContent;
    const title = hpEscape(`${hp('hp-history-title').textContent}, ${period}. ${clubs}, ${style}.${spacing} Use the date slider for values.`);
    const density = (right - left) < spanYears * 24 ? 'hp-dense' : 'hp-standard';
    chart.innerHTML = `<svg class="${density}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${title}">${grid.join('')}${paths}<g id="hp-tracker"></g></svg>`;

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
            const { name, abbrev } = teams[i];
            const team = p?.club && p.club !== abbrev ? `${p.club} (now ${name})` : name;
            const first = archive[abbrev]?.[0]?.[0];
            const missing = first && day < first ? 'First game on file · ' + hpDate(first) : 'No recent observation';
            const value = p ? hpFormat(p.value, 1) : 'No game';
            const date = p ? hpDate(p.day) + ' vs. ' + hpEscape(p.opponent) + (p.count ? ' · ' + p.count + ' rated' : '') : missing;
            const detail = p && average ? `<span>${p.games}-game average · Game Elo ${hpFormat(p.rating, 1)}</span>` : '';
            if (p) dots.push(mark(p, i));
            spoken.push(`${team} ${value}`);
            return `<div><strong>${hpEscape(team)} · ${value}</strong>${detail}<span>${date}</span></div>`;
        }).join('');
        hp('hp-tracker').innerHTML = dots.join('');
        let gap = '';
        if (readings.every(Boolean)) {
            const diff = readings[0].value - readings[1].value;
            const leader = diff > 0 ? 0 : 1;
            gap = Math.abs(diff) < .05 ? ' · Level' : ` · ${readings[leader].club || teams[leader].abbrev} leads by ${hpFormat(Math.abs(diff), 1)} Elo`;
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
        const seasonReplay = early && early.seasons?.length ? `<header><div><p class="hp-kicker">About 40% into the season</p><h3>Earlier test of team Elo</h3></div></header>
            <p>With ${hpFormat(early.runsPerMethodPerYear)} rolling Elo simulations per year, the favorite won ${early.seasons.filter(r => r.rolling.hit).length} of ${early.seasons.length} Cups. A random pick from all 32 teams would average ${hpPercent(1 / 32, 2)} per year. These retrospective replays use the actual remaining dates and matchups. The small sample limits what we can conclude.</p>
            <div class="hp-table-wrap"><table aria-label="Midseason Stanley Cup replay"><thead><tr><th>Cup year</th><th>Games through</th><th>Favorite</th><th>Champion</th><th>Champion odds</th></tr></thead><tbody>
            ${early.seasons.map(r => `<tr><td>${r.year}</td><td>${hpDate(r.cutoff)}</td><td>${hpEscape(r.rolling.favorite)}</td><td>${hpEscape(r.champion)}</td><td>${hpPercent(r.rolling.championProbability)}</td></tr>`).join('')}</tbody></table></div>
            <p>The fixed version picked ${hpPercent(early.summary.fixed.hit, 0)} correctly and the rolling version picked ${hpPercent(early.summary.rolling.hit, 0)}. Across the full field, lower Cup Brier scores mean better probabilities. Fixed Elo scored ${early.summary.fixed.cupBrier.toFixed(3)} and rolling Elo scored ${early.summary.rolling.cupBrier.toFixed(3)}. These results show no clear improvement.</p>` : '';
        card.innerHTML = seasonReplay + `<header><div><p class="hp-kicker">Before round one</p><h3>How did bracket Elo do?</h3></div></header>
            <p>The top pick won ${d.hits} of ${d.contests} Cups. A random pick from 16 playoff teams has a ${hpPercent(d.uniformPerYear, 2)} chance per year, or ${hpFormat(d.uniformExpectedHits, 1)} wins expected here. The sample is small. Ratings freeze at the end of the regular season. We excluded the unusual 2020 and 2021 formats.</p>
            <div class="hp-table-wrap"><table aria-label="Historical Stanley Cup replay"><thead><tr><th>Year</th><th>Favorite</th><th>Pick odds</th><th>Champion</th><th>Champion odds</th><th>Champion rank</th></tr></thead><tbody>
            ${d.years.map(r => `<tr><td>${r.cupYear}</td><td>${hpEscape(r.favorite)}</td><td>${hpPercent(r.probabilities[r.favorite])}</td><td>${hpEscape(r.actual)}</td><td>${hpPercent(r.championProbability)}</td><td>${r.championRank} of 16</td></tr>`).join('')}</tbody></table></div>`;
    } catch {
        card.textContent = 'Historical Stanley Cup results are unavailable.';
    }
}
