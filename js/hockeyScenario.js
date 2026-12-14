/* NHL paired scenario engine. No DOM or publishing side effects. */
'use strict';

function randomStream(seed) {
    // Mulberry32. Restart at the same seed for both sides of the comparison.
    return () => {
        let x = seed = (seed + 0x6D2B79F5) | 0;
        x = Math.imul(x ^ (x >>> 15), x | 1);
        x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
        return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
    };
}

function winProbability(a, b, advantage, scale) {
    return 1 / (1 + 10 ** ((b - a - advantage) / scale));
}

function seriesProbability(host, visitor, params) {
    // In a best of seven, four or more wins in all seven hypothetical games
    // exactly equals winning the series. The host plays 4 home and 3 away.
    const home = winProbability(host, visitor, params.home_advantage, params.elo_scale);
    const road = winProbability(host, visitor, -params.home_advantage, params.elo_scale);
    const mass = [1, 0, 0, 0, 0];
    for (const p of [home, home, road, road, home, road, home]) {
        mass[4] += mass[3] * p;
        for (let i = 3; i > 0; i--) mass[i] += (mass[i - 1] - mass[i]) * p;
        mass[0] *= 1 - p;
    }
    return mass[4];
}

function headToHead(group, meetings) {
    const points = new Map(group.map(team => [team, [0, 0]]));
    group.forEach((a, i) => {
        for (const b of group.slice(i + 1)) {
            const games = meetings[a][b];
            const balance = games.reduce((n, g) => n + (g.home === a ? 1 : -1), 0);
            // Drop the first game in the city hosting the extra game.
            const odd = balance ? games.find(g => g.home === (balance > 0 ? a : b)) : null;
            for (const g of games) {
                if (g === odd) continue;
                for (const team of [a, b]) {
                    const record = points.get(team);
                    record[0] += g.winner === team ? 2 : Number(g.extra);
                    record[1] += 2;
                }
            }
        }
    });
    return new Map([...points].map(([team, [earned, possible]]) => [team, possible ? earned / possible : 0]));
}

function rank(table, meetings) {
    const order = table.map((_, i) => i);
    function compare(i, j) {
        const a = table[i], b = table[j];
        return b.points - a.points || a.gp - b.gp || b.rw - a.rw || b.row - a.row || b.wins - a.wins;
    }
    order.sort(compare);
    for (let i = 0; i < order.length;) {
        let end = i + 1;
        while (end < order.length && compare(order[i], order[end]) === 0) end++;
        if (end > i + 1) {
            const tied = order.slice(i, end);
            const h2h = headToHead(tied, meetings);
            tied.sort((a, b) => h2h.get(b) - h2h.get(a)
                || (table[b].gf - table[b].ga) - (table[a].gf - table[a].ga)
                || table[b].gf - table[a].gf || a - b); // alphabetical IDs
            order.splice(i, tied.length, ...tied);
        }
        i = end;
    }
    return order;
}

function seedConference(conference, table, order) {
    const divisions = new Map(), wild = [];
    for (const i of order) {
        const team = table[i];
        if (team.conference !== conference) continue;
        if (!divisions.has(team.division)) divisions.set(team.division, []);
        const top = divisions.get(team.division);
        if (top.length < 3) top.push(i);
        else wild.push(i);
    }
    if (divisions.size !== 2 || wild.length < 2) throw Error('Incomplete conference standings.');
    return [...divisions.values()].map((top, index) => [...top, wild[1 - index]]);
}

function prepare(source, league) {
    const {schedule, teams} = source;
    const names = Object.keys(teams).sort();
    const ids = new Map(names.map((n, i) => [n, i]));
    const model = league.simulations.combined;
    if (source.fetchedAt !== league.sourceFetchedAt || names.length !== 32 ||
        schedule.length !== model.games + model.completedGames || !league.outcomePools?.every(p => p.length) ||
        league.outcomePools.length !== 3) throw Error('Forecast and schedule versions differ. Reload this page.');
    const base = names.map(n => {
        const team = league.teams.find(t => t.abbrev === n);
        if (!team || !Number.isFinite(team.combined_elo) ||
            ['gp', 'wins', 'points', 'rw', 'row', 'gf', 'ga', 'conference', 'division'].some(k => team[k] !== teams[n][k])) {
            throw Error('Standings are out of sync. Reload this page.');
        }
        return {...teams[n], elo: team.combined_elo};
    });
    const remaining = [];
    const meetings = names.map(() => names.map(() => []));
    const counts = names.map(() => 0);
    const seen = new Set();
    for (const g of [...schedule].sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id)) {
        const home = ids.get(g.home), away = ids.get(g.away);
        for (const team of [home, away]) {
            // If a team plays twice on one date, its pre-date Elo must be frozen.
            // Reject such schedules instead of leaking a result between games.
            const key = team + '/' + g.date;
            if (team === undefined || seen.has(key)) throw Error('Invalid team or duplicate game date in schedule.');
            seen.add(key);
            counts[team]++;
        }
        const game = {home, away, neutral: g.neutral};
        if (g.completed) {
            game.winner = g.homeScore > g.awayScore ? home : away;
            game.extra = g.outcome !== 'REG';
        } else remaining.push(game);
        meetings[home][away].push(game);
        meetings[away][home].push(game);
    }
    if (remaining.length !== model.games || counts.some(n => n !== model.gamesPerTeam)) throw Error('Incomplete schedule.');
    return {names, base, meetings, remaining, params: league.parameters, pools: league.outcomePools};
}

function playSeason(context, shifts, random) {
    const {base, names, meetings, remaining, params, pools} = context;
    const table = base.map((team, i) => ({
        ...team, elo: team.elo + (shifts[names[i]] ?? 0), round: 0, first: 0
    }));
    for (const g of remaining) {
        const home = table[g.home], away = table[g.away];
        const p = winProbability(home.elo, away.elo, g.neutral ? 0 : params.home_advantage, params.elo_scale);
        const homeWon = random() < p;
        const winnerChance = homeWon ? p : 1 - p;
        const pool = pools[winnerChance < .45 ? 0 : winnerChance < .55 ? 1 : 2];
        const [high, low, finish] = pool[Math.floor(random() * pool.length)];
        const winner = homeWon ? home : away, loser = homeWon ? away : home;
        g.winner = homeWon ? g.home : g.away;
        g.extra = finish !== 'REG';
        winner.gp++; loser.gp++;
        winner.wins++; winner.points += 2;
        winner.rw += Number(!g.extra);
        winner.row += Number(finish !== 'SO');
        loser.points += Number(g.extra);
        winner.gf += high; loser.ga += high;
        winner.ga += low; loser.gf += low;
        const delta = params.k * (Number(homeWon) - p);
        home.elo += delta;
        away.elo -= delta;
    }
    const order = rank(table, meetings);
    table[order[0]].first = 1;
    function series(a, b, byRecord = false) {
        if (byRecord && order.indexOf(b) < order.indexOf(a)) [a, b] = [b, a];
        const winner = random() < seriesProbability(table[a].elo, table[b].elo, params) ? a : b;
        table[winner].round++;
        return winner;
    }
    const finalists = ['Eastern', 'Western'].map(conference => {
        const divisionWinners = seedConference(conference, table, order).map(seeds => {
            for (const id of seeds) table[id].round = 1;
            const a = series(seeds[0], seeds[3]);
            const b = series(seeds[1], seeds[2]);
            return a === seeds[0] ? series(a, b) : series(b, a);
        });
        return series(...divisionWinners, true);
    });
    series(...finalists, true);
    return table;
}

const measures = {
    averagePoints: t => t.points,
    averageWins: t => t.wins,
    regularSeasonWinProbability: t => t.first,
    playoffProbability: t => Number(t.round >= 1),
    roundTwoProbability: t => Number(t.round >= 2),
    conferenceFinalProbability: t => Number(t.round >= 3),
    cupFinalProbability: t => Number(t.round >= 4),
    playoffWinProbability: t => Number(t.round === 5),
};

function simulatePair(source, league, shifts, runs, seed, progress = () => {}) {
    const context = prepare(source, league);
    if (!Number.isInteger(runs) || runs < 2 || runs > 20000 ||
        Object.entries(shifts).some(([k, n]) => !context.names.includes(k) || !Number.isFinite(n) || Math.abs(n) > 200)) {
        throw Error('Invalid scenario inputs.');
    }
    const before = randomStream(seed), after = randomStream(seed);
    const fields = Object.keys(measures);
    const totals = context.base.map(() => fields.map(() => [0, 0, 0]));
    for (let i = 0; i < runs; i++) {
        // Two random draws per remaining game and one per series. Identical
        // streams let us measure a paired change rather than two noisy estimates.
        const regular = playSeason(context, {}, before);
        const edited = playSeason(context, shifts, after);
        totals.forEach((row, j) => row.forEach((values, k) => {
            const value = measures[fields[k]];
            const a = value(regular[j]), b = value(edited[j]);
            values[0] += a;
            values[1] += b;
            values[2] += (b - a) ** 2;
        }));
        if ((i + 1) % 250 === 0) progress((i + 1) / runs);
    }
    const teams = context.base.map(({abbrev, name, elo}, j) => {
        const row = {abbrev, name, elo: elo + (shifts[abbrev] ?? 0), baseline: {}, uncertainty: {}};
        fields.forEach((field, k) => {
            const [a, b, squares] = totals[j][k];
            row.baseline[field] = a / runs;
            row[field] = b / runs;
            row.uncertainty[field] = 1.96 * Math.sqrt(Math.max(0, squares - (b - a) ** 2 / runs) / (runs * (runs - 1)));
        });
        return row;
    });
    const top = field => teams.reduce((a, b) => a[field] >= b[field] ? a : b);
    const regular = top('regularSeasonWinProbability'), champion = top('playoffWinProbability');
    return {teams, runs, seed, regularSeasonWinner: regular.name, regularSeasonWinnerProbability: regular.regularSeasonWinProbability,
        playoffWinner: champion.name, playoffWinnerProbability: champion.playoffWinProbability};
}

if (typeof module !== 'undefined') {
    module.exports = {simulatePair, seriesProbability, headToHead, seedConference, rank, prepare, playSeason, randomStream};
} else {
    self.onmessage = ({data}) => {
        try {
            const result = simulatePair(data.source, data.league, data.shifts, data.runs, data.seed,
                progress => self.postMessage({progress}));
            self.postMessage({result});
        } catch (error) {
            self.postMessage({error: error.message});
        }
    };
}
