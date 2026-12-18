/*
 * Run from the site checkout with Node and Playwright. The default server binds
 * to loopback only. HOCKEY_BASE_URL can point at the deployed site root.
 * On this Mac use "$HOME/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node" tests/test_hockey_ui.js
 */
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const bundled = path.join(os.homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules');
const {chromium} = require(require.resolve('playwright', {paths: [__dirname, bundled]}));
const root = path.resolve(__dirname, '..');
// Compare deployed data to the intended local release, even after the slate has finished.
const expected = JSON.parse(fs.readFileSync(path.join(root,'data/hockey-predictor.json'),'utf8')).leagues.NHL;
const forecast = expected.simulations.combined;
const day = expected.forecastDate;
const counts = {'2026-12-17':[550,794], '2026-12-18':[558,786]};
const [completed,remaining] = counts[day] || [forecast.completedGames,forecast.games];
const firstStart = Math.min(...expected.upcoming.map(g=>Date.parse(g.startTimeUTC)));
const captured = new Date(Math.min(Date.parse(day+'T19:00:00Z'),firstStart-60000)).toISOString();
const percent = p => (100*p).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})+'%';
const mime = {html:'text/html', css:'text/css', js:'text/javascript', json:'application/json',
    gz:'application/gzip', png:'image/png', svg:'image/svg+xml', webp:'image/webp', woff2:'font/woff2'};

async function localSite() {
    const server = http.createServer((req,res) => {
        const name = new URL(req.url, 'http://localhost').pathname.slice(1);
        const type = mime[name.split('.').at(-1)];
        if (req.method !== 'GET' || !type ||
            !/^(?:hockey_predictor\.html|header\.html|(?:css|js|images|data)\/[\w.-]+)$/.test(name)) {
            return res.writeHead(404).end();
        }
        fs.readFile(path.join(root, name), (err, body) => {
            if (err) return res.writeHead(404).end();
            res.writeHead(200, {'Content-Type':type, 'Cache-Control':'no-store'}).end(body);
        });
    });
    await new Promise((resolve,reject) => server.once('error',reject).listen(0,'127.0.0.1',resolve));
    return {url:'http://127.0.0.1:'+server.address().port+'/', close:() => server.close()};
}

async function exercise(page, url) {
    const errors = [], workers = [];
    page.setDefaultTimeout(15000);
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', line => { if (line.type()==='error') errors.push(line.text()); });
    page.on('response', r => { if (r.status()>=400) errors.push(r.status()+' '+r.url()); });
    page.on('worker', worker => workers.push(worker.url()));
    await page.clock.setFixedTime(new Date(captured));
    const loaded = page.waitForResponse(r => new URL(r.url()).pathname.endsWith('/data/hockey-predictor.json'));
    await page.goto(url+'#matchup');
    const payload = await (await loaded).json();
    const league = payload.leagues.NHL;
    assert.equal(league.forecastDate,day);
    assert.equal(league.activeModel,expected.activeModel);
    assert.match(league.activeModel,/^nhl-blend-\d{8}$/);
    if(day==='2026-12-17') assert.equal(league.activeModel,'nhl-blend-20261217');
    assert.equal(league.sourceLastGame,expected.sourceLastGame);
    assert.equal(league.sourceLastGame,new Date(Date.parse(day+'T00:00:00Z')-86400000).toISOString().slice(0,10));
    assert.equal(league.simulations.combined.runs,750000);
    assert.equal(league.simulations.combined.completedGames,completed);
    assert.equal(league.simulations.combined.games,remaining);
    assert.equal(completed+remaining,1344);
    assert.equal(league.upcoming.length,remaining);
    const fixtureValues = rows => rows.map(g=>[g.id,g.home,g.away,g.startTimeUTC,g.homeProbability]);
    assert.deepEqual(fixtureValues(league.upcoming),fixtureValues(expected.upcoming));
    const el = selector => page.locator(selector);
    const text = selector => el(selector).innerText();
    const choose = (selector, value) => el(selector).selectOption({value});
    const click = selector => el(selector).click();
    const chance = side => el('#hp-prob-'+side).evaluate(node => parseFloat(node.style.width)/100);
    const approx = (x,y) => assert.ok(Math.abs(x-y)<1e-6, x+' differs from '+y);
    const tab = async view => {
        const control = page.getByRole('tab').and(el('[data-hp-view="'+view+'"]'));
        await control.click();
        assert.equal(await control.getAttribute('aria-selected'),'true');
        await el('[data-hp-panel="'+view+'"]').waitFor({state:'visible'});
    };
    const healthy = async selector => assert.doesNotMatch(await text(selector),/NaN|undefined|Infinity/);
    async function checkLeaders(dashboard) {
        for (const [tag,key,field] of [['regular','regularSeasonWinner','regularSeasonWinProbability'],
                                       ['playoff','playoffWinner','playoffWinProbability']]) {
            const id = dashboard ? '#hp-'+tag+'-winner' : '#hp-sim-'+tag;
            const p = forecast[key+'Probability'];
            assert.equal(p,Math.max(...forecast.teams.map(team=>team[field])));
            assert.equal(forecast.teams.find(team=>team.name===forecast[key])[field],p);
            assert.equal(await text(id),forecast[key]);
            const displayed = await text(id+(dashboard?'-odds':'-prob'));
            assert.equal(displayed.split(/\s+/)[0],percent(p),id+' should use two decimal places');
        }
    }

    await el('#hp-loading').waitFor({state:'hidden'});
    const mcdavid = page.getByRole('button',{name:/EDM, .*McDavid.*Edit player/i});
    await mcdavid.waitFor();
    assert.equal(await el('#hp-team-a').inputValue(),'Edmonton Oilers');
    assert.equal(await el('#hp-team-b').inputValue(),'Boston Bruins');
    assert.equal(await el('#ll-cards .ll-player').count(),40);
    const before = await chance('a');
    await mcdavid.click();
    await click('#ll-dialog [data-mode="trade"]');
    assert.equal(await el('#ll-partner').inputValue(),'BOS');
    await click('#ll-exchange');
    assert.equal(await el('#ll-cards .ll-changed').count(),2);
    assert.match(await text('#ll-summary'),/EDM/);
    assert.match(await text('#ll-summary'),/BOS/);
    await click('#ll-undo');
    approx(await chance('a'),before);
    await mcdavid.click();
    await page.getByRole('dialog').waitFor();
    await click('#ll-out');
    const changed = await chance('a');
    assert.ok(changed<before);
    assert.match(await text('#ll-summary'),/McDavid/);
    await click('#ll-undo');
    approx(await chance('a'),before);
    await mcdavid.click();
    await click('#ll-out');
    await page.getByRole('button',{name:'Swap matchup teams'}).click();
    assert.equal(await el('#hp-team-b').inputValue(),'Edmonton Oilers');
    approx(await chance('b'),changed);
    await click('#hp-carry');
    await el('#hp-season-controls #hp-board').waitFor();
    const baseline = await text('#hp-simulation-table');
    await choose('#hp-runs','2000');
    await click('#hp-run-simulation');
    await page.waitForFunction(() => !document.querySelector('#hp-changes').hidden ||
        /unavailable/i.test(document.querySelector('#hp-simulation-status').textContent),null,{timeout:45000});
    assert.ok(workers.some(url=>url.includes('hockeyScenario.js')));
    assert.match(await text('#hp-simulation-status'),/2,000 paired seasons/);
    assert.match(await text('#hp-changes'),/Edmonton Oilers/);
    await healthy('#hp-changes');
    assert.equal(await el('#hp-simulation-table tr').count(),32);
    assert.notEqual(await text('#hp-simulation-table'),baseline);
    await click('#hp-reset');
    assert.ok(await el('#hp-changes').isHidden());
    assert.ok(await el('#hp-run-simulation').isDisabled());
    assert.equal(await text('#hp-simulation-table'),baseline);
    await checkLeaders(false);
    console.log('Trade, lineup removal, undo, swap, 2,000 paired worker seasons and reset passed.');

    await tab('matchup');
    approx(await chance('b'),before);
    await el('#hp-chart svg').waitFor();
    assert.match(await text('#hp-readout'),/Edmonton Oilers/);
    assert.match(await text('#hp-readout'),/rated/);
    await choose('#hp-period','2024');
    await el('#hp-cursor').press('Home');
    assert.match(await text('#hp-reading'),/2024/);
    assert.match(await el('#hp-cursor').getAttribute('aria-valuetext'),/Edmonton Oilers/);
    await choose('#hp-measure','team');
    await el('#hp-history-note').filter({hasText:/Team Elo/i}).waitFor();
    await choose('#hp-measure','long');
    await el('#hp-history-note').filter({hasText:/franchise/i}).waitFor();
    await click('#hp-show-all');
    await el('#hp-chart svg').waitFor();
    assert.doesNotMatch(await el('#hp-chart').innerHTML(),/NaN|undefined|Infinity/);
    await choose('#hp-period','2024');
    await choose('#hp-team-a','Edmonton Oilers');
    assert.ok(await el('#history').isHidden());
    await choose('#hp-team-a','Boston Bruins');
    assert.ok(await el('#history').isVisible());
    await tab('rosters');
    assert.equal(await text('#hp-player-count'),'640 players');
    await el('#hp-player-search').fill('McDavid');
    assert.equal(await text('#hp-player-count'),'1 player');
    assert.match(await text('#hp-player-table'),/Edmonton Oilers/);
    await el('#hp-player-search').fill('');
    await tab('model');
    await el('#hp-cup-check tbody tr').first().waitFor();
    assert.match(await text('#hp-cup-check'),/16 playoff teams|of 16/);
    console.log('Roster search, historical chart, keyboard inspection and Cup replay passed.');

    await tab('matchup');
    for (const key of payload.leagueOrder) {
        await choose('#hp-league',key);
        await healthy('#hp-matchup-cards');
        assert.equal(await el('#hp-board').isVisible(),key==='NHL',key);
        if (key!=='NHL') assert.match(await text('#hp-status-title'),/archiv|histor/i,key);
    }
    await choose('#hp-league','NHL');
    await tab('dashboard');
    await checkLeaders(true);
    const snapshot = {
        model: league.activeModel, games: await text('#hp-backtest-games'),
        accuracy: await text('#hp-accuracy'), cup: await text('#hp-playoff-winner-odds'),
        regular: await text('#hp-regular-winner-odds'), date: day
    };
    console.log('League selectors passed for',payload.leagueOrder.length,'organizations.',snapshot);
    await choose('#hp-upcoming-month','');
    const games = league.upcoming.filter(g=>Date.parse(g.startTimeUTC)>Date.parse(captured) &&
        !['LIVE','CRIT'].includes(g.state));
    assert.equal(games.length,remaining,'The full dated schedule should be available before the first start.');
    assert.equal(await el('#hp-upcoming-table [data-game]').count(),games.length);
    const first = games.find(g=>g.home==='EDM'&&!g.neutral) || games[0];
    await click('#hp-upcoming-table [data-game="'+first.id+'"]');
    await el('[data-hp-panel="matchup"]').waitFor();
    approx(await chance('b'),first.homeProbability);
    assert.equal(await el('#hp-team-a').inputValue(),first.awayName);
    assert.equal(await el('#hp-team-b').inputValue(),first.homeName);
    await el('#hp-shift-a').fill('-10');
    // Commit the numeric edit before selecting a player on the re-rendered board.
    await el('#hp-shift-a').press('Tab');
    assert.ok(await chance('b')>first.homeProbability);
    if(first.home==='EDM'){
        const shifted = await chance('b');
        await mcdavid.click();
        await click('#ll-out');
        assert.equal(await el('#hp-shift-a').inputValue(),'-10');
        assert.ok(await chance('b')<shifted);
    }
    await click('#hp-reset');
    approx(await chance('b'),first.homeProbability);
    await click('#hp-swap');
    approx(await chance('a'),first.homeProbability);
    await tab('dashboard');

    // Use DOM click events for the complete table. No internal application methods,
    // mocked elements, simulated worker replies or substituted data.
    const mismatches = await page.evaluate(fixtures=>{
        const get=id=>document.getElementById(id);
        const home=()=>parseFloat(get('hp-prob-b').style.width)/100;
        const errors=[];
        const board=document.querySelector('[role=tab][data-hp-view=dashboard]');
        for(const g of fixtures){
            const link=get('hp-upcoming-table').querySelector('[data-game="'+g.id+'"]');
            if(!link) throw Error('Missing game '+g.id);
            link.click();
            if (get('hp-team-a').value!==g.awayName || get('hp-team-b').value!==g.homeName ||
                get('hp-venue').value!==(g.neutral?'neutral':'b') ||
                !(Math.abs(home()-g.homeProbability)<1e-6)) errors.push([g.id,home(),g.homeProbability]);
            board.click();
        }
        return errors;
    },games);
    assert.deepEqual(mismatches.slice(0,5),[],mismatches.length+' fixture links have inconsistent odds or teams');
    console.log('Fixture parity passed for',games.length,'games.');
    assert.deepEqual(errors,[]);
    assert.equal(snapshot.games,'1,312');
    assert.equal(snapshot.accuracy,'54.42%');
}

async function main(){
    const override = process.env.HOCKEY_BASE_URL;
    const local = override ? null : await localSite();
    let browser;
    try {
        const base=(override || local.url).replace(/\/?$/,'/');
        const target=new URL('hockey_predictor.html',base);
        browser=await chromium.launch({channel:'chrome',headless:true});
        const page=await browser.newPage({viewport:{width:1440,height:950},timezoneId:'America/New_York',
            locale:'en-US',reducedMotion:'reduce',serviceWorkers:'block'});
        await exercise(page,target.href);
        console.log('Hockey browser checks passed for',target.href);
    } finally {
        await browser?.close();
        local?.close();
    }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
