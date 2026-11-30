/* Verify the actual published inference path against held-out Python fixtures. */
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
require('../js/ufcModel.js');
const directory = process.argv[2] || path.join(__dirname, '../data');
const bundle = JSON.parse(fs.readFileSync(path.join(directory, 'ufc-model.json')));
const fixtures = JSON.parse(fs.readFileSync(path.join(directory, 'ufc-parity-fixtures.json')));
const map = new Map(Object.entries(bundle.fighters).map(([name,p]) => [name,{name,currentRating:p.e}]));
const engine = new UfcModelEngine(bundle,map);
for (const fixture of fixtures) {
    const scores = engine.scoresForFeatures(fixture.x);
    const reverse = engine.scoresForFeatures(fixture.x.map(x => -x));
    for (const [key,value] of Object.entries(fixture.probabilities)) {
        assert.ok(Math.abs(scores[key]-value)<1e-10, `${key} differs from held-out Python probability`);
        assert.ok(Math.abs(scores[key]+reverse[key]-1)<1e-12, `${key} violates swap invariance`);
    }
}
const eligible = Object.entries(bundle.fighters).filter(([,p]) => p.c>=3 && !p.missingRecentTelemetry && !p.identityUnresolved && !p.unresolvedResults).map(([name])=>name);
assert.ok(eligible.length>=2);
const [a,b] = eligible;
const forward = engine.scoreMatchup(a,b,'UFC','2099-01-01');
const reverse = engine.scoreMatchup(b,a,'UFC','2099-01-01');
for (const key of UFC_SCORE_KEYS) assert.ok(Math.abs(forward.probabilities[key]+reverse.probabilities[key]-1)<1e-12);
assert.equal(engine.scoreMatchup(a,a),null);
map.set('Unseen athlete',{name:'Unseen athlete',currentRating:1000});
const unseen = engine.scoreMatchup(a,'Unseen athlete','UFC','2099-01-01');
assert.equal(unseen.probabilities.best_available_score,null);
const profile = engine.fighter(a);
const oldMissing = profile.missingRecentTelemetry;
profile.missingRecentTelemetry = true;
const missing = engine.scoreMatchup(a,b,'UFC','2099-01-01');
assert.equal(missing.probabilities.ensemble_score,null);
assert.ok(Number.isFinite(missing.probabilities.elo_score));
profile.missingRecentTelemetry = oldMissing;
const historic = engine.scoreMatchup(a,b,'UFC','2000-01-01');
assert.equal(historic.probabilities.best_available_score,null);
assert.equal(engine.scoreMatchup(a,b,'UFC',bundle.meta.resultsAsOf).probabilities.best_available_score,null);
profile.identityUnresolved = true;
assert.equal(engine.scoreMatchup(a,b,'UFC','2099-01-01').probabilities.best_available_score,null);
profile.identityUnresolved = false;
assert.equal(engine.scoreMatchup(a,b,'ONE','2099-01-01').probabilities.best_available_score,null);
assert.equal(engine.scoresForFeatures([NaN]),null);
console.log(`${fixtures.length} held-out fixtures match Python; swaps, unknowns, missing telemetry and historical guards pass.`);
