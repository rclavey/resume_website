/* Offline checks for the December 18 UFC snapshot. Run with node tests/test_ufc_research.js. */
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {createHash} = require('node:crypto');
const {SHA, clean, indexData, estimate, wilson} = require('../js/ufcResearch');
const bytes = fs.readFileSync(require.resolve('../data/ufc-research.json'));
assert.equal(createHash('sha256').update(bytes).digest('hex'), SHA);
const book = indexData(JSON.parse(bytes));
const {data, names} = book, {groups, thresholds, market, paired} = data.results;
const close = (v,w) => assert.ok(Math.abs(v-w)<1e-12, v+' vs '+w);
const id = name => names.get(clean(name));
assert.equal(id(' YaiR  Rodríguez '),id('Yair Rodriguez'));
assert.equal(names.size,2570);
for (const name of ['Jean Silva','Roman Kopylov','Stewart Nicoll','Bruno Silva','Nobody']) {
    assert.equal(id(name),undefined);
    assert.equal(estimate(book,id(name),0),null);
}
assert.ok(Number.isInteger(id('Bruno Silva (born 1989)')));
assert.ok(Number.isInteger(id('Bruno Silva (born 1990)')));
assert.notEqual(id('Bruno Silva (born 1989)'),id('Bruno Silva (born 1990)'));
for (const bad of [0,-1,Infinity,1.5,'55',null,data.people.length]) assert.equal(estimate(book,0,bad),null);
const sample = r => [r.correct,r.n];
assert.deepEqual(sample(groups.covered.primary),[568,834]);
assert.deepEqual(sample(groups.covered.previous),[486,834]);
assert.deepEqual(sample(groups.covered.elo),[454,834]);
assert.deepEqual(sample(groups.resolved.primary),[712,1043]);
assert.deepEqual(sample(groups.all.primary),[717,1051]);
assert.deepEqual(sample(market.primary),[551,802]);
assert.deepEqual(sample(market.open),[538,802]);
assert.deepEqual(thresholds.map(t=>[t.cutoff,...sample(t)]),[[.55,485,679],[.6,384,514],[.65,295,380],[.7,213,267]]);
for (const [a,b,c] of [['2025','2026','covered'],['detailed','fallback','covered'],['covered','no_history','resolved']]) {
    for (const k of ['n','correct']) assert.equal(groups[a].primary[k]+groups[b].primary[k],groups[c].primary[k]);
}
for (const [p,a,b] of [[market.paired,market.primary,market.open],[paired,groups.covered.primary,groups.covered.previous]]) {
    assert.equal(p.gained-p.lost,a.correct-b.correct);
    close(p.change,(a.correct-b.correct)/a.n);
    assert.ok(p.paired_lo < p.change && p.change < p.paired_hi);
}
assert.ok(wilson(577,834)[0]<.66 && wilson(578,834)[0]>=.66);
close(wilson(568,834)[0],.6486556295359492);
close(wilson(568,834)[1],.7117944255676508);
assert.equal(wilson(0,2)[0],0);
assert.equal(wilson(2,2)[1],1);
let previous=0, changed=0, planned=0, retained=0;
for (const card of data.cards) for (const f of card.fights) {
    const [a,b]=f.pair;
    const x=estimate(book,a,b), y=estimate(book,b,a);
    assert.ok(x.planned && y.planned);
    assert.equal(x.date,card.day);
    for (const k of ['p','career','ufc','low','high','changes','previous']) assert.equal(x[k],f[k]);
    for (const k of ['p','career','ufc']) close(x[k]+y[k],1);
    close(x.low+y.high,1); close(x.high+y.low,1);
    if (x.previous===null) assert.equal(y.previous,null);
    else {
        close(x.previous+y.previous,1);
        previous++;
        if ((x.p>=.5)!==(x.previous>=.5)) changed++;
    }
    planned++;
    if (Math.max(x.p,1-x.p)>=.55) retained++;
}
assert.deepEqual([planned,previous,changed,retained],[66,40,11,58]);
// The weekly MMA job writes a different schema. Every previous forecast
// referenced in the study must still agree with the original UFC dashboard.
const original = fs.readFileSync(require.resolve('../data/ufc-dashboard-20261214.json'));
const digest = 'sha256-' + createHash('sha256').update(original).digest('base64');
const dashboard = fs.readFileSync(require.resolve('../js/ufcDashboard.js'), 'utf8');
assert.ok(dashboard.includes(digest));
const old = JSON.parse(original).cards.flatMap(c=>c.predicted);
assert.equal(old.length, previous);
const matched = new Set();
for (const r of old) {
    const x=estimate(book,id(r.fighterOne),id(r.fighterTwo));
    assert.equal(r.dataAsOf, '2026-12-12');
    assert.equal(r.modelSha256, '0ef707a924f09052726e92a9f7a3073af719502a7f7432d1203c2c4f389f374a');
    assert.ok(x?.planned && Number.isFinite(x.previous));
    close(x.previous,r.probabilityOne);
    matched.add([id(r.fighterOne),id(r.fighterTwo)].sort().join('/'));
}
assert.equal(matched.size, previous);
let total=0, recorded=0;
for (let a=0; a<data.people.length; ++a) for (let b=0; b<a; ++b) {
    const x=estimate(book,a,b), y=estimate(book,b,a);
    assert.equal(x.planned,y.planned);
    if (x.planned) ++recorded;
    else assert.equal(x.date,data.reference);
    assert.ok(x.p>0 && x.p<1);
    close(x.p+y.p,1); close(x.career+y.career,1); close(x.ufc+y.ufc,1);
    close(x.p,.75*x.career+.25*x.ufc);
    ++total;
}
assert.deepEqual([total,recorded],[3290895,66]);
for(const change of [
    d=>d.people[0][0]=d.people[1][0], d=>d.groups[0][0]=-1,
    d=>d.results.groups.covered.primary.lower=.66, d=>d.people[0][2][0][0]=0,
    d=>d.cards[0].fights.pop(), d=>d.cards[1].fights[0].p=.5, d=>d.issued='2028-01-02'
]){
    const copy=JSON.parse(bytes); change(copy);
    assert.throws(()=>indexData(copy));
}
console.log('Validated 3,290,895 matchups in both directions, 66 saved picks, 40 earlier estimates, intervals and invalid inputs.');

const {minimum, timing} = require('../js/ufcResearch');
for(let n=1; n<=2752; n++) {
    const threshold = Math.ceil(n*.66 + 1.959963984540054*Math.sqrt(n*.66*.34));
    const k = minimum(n, .66);
    assert.equal(k,threshold > n ? null : threshold);
    if (k===null) assert.ok(wilson(n,n)[0]<.66);
    else {
        assert.ok(wilson(k,n)[0]>=.66);
        assert.ok(wilson(k-1,n)[0]<.66);
    }
}
for(const n of [-1,0,5.2,Infinity,NaN,'834']) assert.throws(()=>minimum(n,.66));
for(const q of [0,1,Infinity,NaN,'0.66']) assert.throws(()=>minimum(834,q));
assert.equal(minimum(66,.66),52);
assert.equal(minimum(834,.66),578);
assert.equal(minimum(2752,.66),1866);
assert.equal(minimum(834,.60),529);
assert.deepEqual(timing.map(row=>row[1]),[568,568,561,562]);
assert.deepEqual(wilson(562,834).map(v=>(100*v).toFixed(2)),['64.13','70.48']);
console.log('Verified the 66% threshold for all sample sizes through 2,752 and the forecast timing table.');
