'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const engine = require('../js/hockeyScenario');
const read = name => JSON.parse(fs.readFileSync(path.join(__dirname, '../data', name + '.json')));
const source = read('nhl-source-snapshot'), league = read('hockey-predictor').leagues.NHL;
const roster = read('nhl-roster-history');
const p = league.parameters;
assert.ok(Math.abs(engine.seriesProbability(1000, 1000, {...p, home_advantage: 0}) - .5) < 1e-10);
assert.ok(engine.seriesProbability(1000, 1000, p) > .5);
assert.ok(engine.seriesProbability(1020, 1000, p) > engine.seriesProbability(1000, 1000, p));
const meetings = [[[], [
    {home: 0, winner: 0, extra: false},
    {home: 1, winner: 1, extra: true},
    {home: 0, winner: 0, extra: false},
]], [[], []]];
const tied = engine.headToHead([0, 1], meetings);
assert.equal(tied.get(0), .75);
assert.equal(tied.get(1), .5);
const context = engine.prepare(source, league);
const sample = engine.playSeason(context, {}, engine.randomStream(11));
const order = engine.rank(sample, context.meetings);
for (const side of ['Eastern', 'Western']) {
    const seeds = engine.seedConference(side, sample, order);
    assert.equal(new Set(seeds.flat()).size, 8);
    for (const [first, second, third] of seeds) {
        assert.equal(sample[first].division, sample[second].division);
        assert.equal(sample[first].division, sample[third].division);
    }
    assert.ok(order.indexOf(seeds[0][0]) < order.indexOf(seeds[1][0]));
    assert.ok(order.indexOf(seeds[0][3]) > order.indexOf(seeds[1][3]));
}
for (const [i, t] of sample.entries()) {
    assert.equal(t.gp, league.simulations.combined.gamesPerTeam);
    assert.ok(t.points >= context.base[i].points && t.wins >= context.base[i].wins);
}
assert.throws(() => engine.prepare({...source, fetchedAt: null}, league));
assert.throws(() => engine.prepare({...source, schedule: source.schedule.slice(1)}, league));
assert.throws(() => engine.simulatePair(source, league, {EDM: NaN}, 10, 11));
assert.throws(() => engine.simulatePair(source, league, {ZZZ: -50}, 10, 11));
const same = engine.simulatePair(source, league, {}, 100, 20261214);
assert.deepEqual(same, engine.simulatePair(source, league, {}, 100, 20261214));
for (const row of same.teams) {
    for (const key in row.baseline) {
        assert.equal(row[key], row.baseline[key]);
        assert.equal(row.uncertainty[key], 0);
    }
}
const mcDavid = roster.currentPlayers.EDM.find(p => p.name === 'Connor McDavid');
assert.ok(mcDavid.impact > 0);
const runs = process.argv.includes('--full') ? 20000 : 2000;
const result = engine.simulatePair(source, league, {EDM: -mcDavid.impact}, runs, 20261214);
for (const [key, count] of Object.entries({regularSeasonWinProbability:1, playoffProbability:16, roundTwoProbability:8,
    conferenceFinalProbability:4, cupFinalProbability:2, playoffWinProbability:1})) {
    assert.ok(Math.abs(result.teams.reduce((n, row) => n + row[key], 0) - count) < 1e-10);
    assert.ok(Math.abs(result.teams.reduce((n, row) => n + row.baseline[key], 0) - count) < 1e-10);
}
const oilers = result.teams.find(row => row.abbrev === 'EDM');
assert.ok(oilers.averagePoints < oilers.baseline.averagePoints);
assert.ok(oilers.playoffWinProbability < oilers.baseline.playoffWinProbability);
const reference = league.simulations.combined;
for (const row of result.teams) {
    const published = reference.teams.find(t => t.abbrev === row.abbrev);
    const tolerance = 5 * Math.sqrt(1 / runs + 1 / reference.runs);
    assert.ok(Math.abs(row.baseline.averagePoints - published.averagePoints) < tolerance * 20);
    for (const key of ['playoffProbability', 'playoffWinProbability', 'cupFinalProbability']) {
        assert.ok(Math.abs(row.baseline[key] - published[key]) < tolerance * .5, key + ' outside simulation tolerance');
    }
}
console.log(JSON.stringify({runs, mcDavid, oilers}, null, 2));
console.log('Paired NHL simulations, bracket, ties, fixed results, reproducibility, round conservation and published parity passed.');
